import crypto from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { getServerDb } from '../lib/env';
import { sendJson } from '../lib/http';
import { invalidateAttendanceMutationCaches, invalidateNotificationUnreadCache } from '../lib/redis';
import type { ActiveSessionContext } from './sessions';

function sendRpcError(res: ServerResponse, status: number, message: string, code = 'P0001'): boolean {
  sendJson(res, status, { message, error: message, code });
  return true;
}

export async function handleGatewayRpc(
  rpcName: string,
  payload: Record<string, unknown>,
  session: ActiveSessionContext,
  res: ServerResponse
): Promise<boolean | null> {
  const db = getServerDb();

  // 1. submit_attendance_atomic
  if (rpcName === 'submit_attendance_atomic') {
    const pSubjectId = String(payload.p_subject_id ?? '');
    const pDivisionId = String(payload.p_division_id ?? '');
    const pAcademicYearId = String(payload.p_academic_year_id ?? '');
    const pSemesterId = String(payload.p_semester_id ?? '');
    const pSessionDate = String(payload.p_session_date ?? '');
    const pTimeSlotId = String(payload.p_time_slot_id ?? '');
    const pLectureType = String(payload.p_lecture_type ?? 'Theory');
    const pTopicCovered = payload.p_topic_covered ? String(payload.p_topic_covered).trim() : null;
    const pBatchId = payload.p_batch_id ? String(payload.p_batch_id) : null;
    const pRecords = Array.isArray(payload.p_records) ? (payload.p_records as Array<Record<string, unknown>>) : [];

    if (!pSubjectId || !pDivisionId || !pAcademicYearId || !pSemesterId || !pSessionDate || !pTimeSlotId) {
      return sendRpcError(res, 400, 'Missing required session details.');
    }
    if (pRecords.length === 0) {
      return sendRpcError(res, 400, 'Attendance records cannot be empty');
    }

    let teacherId: string | null = null;
    if (session.role === 'teacher') {
      const { data: tRow } = await db
        .from('teachers')
        .select('id, approval_status, is_active')
        .eq('profile_id', session.userId)
        .maybeSingle();

      if (!tRow || tRow.approval_status !== 'approved' || !tRow.is_active) {
        return sendRpcError(res, 403, 'Only approved active teachers can submit attendance');
      }
      teacherId = tRow.id;

      const { data: assign } = await db
        .from('teacher_subject_assignments')
        .select('id')
        .eq('teacher_id', teacherId)
        .eq('subject_id', pSubjectId)
        .eq('division_id', pDivisionId)
        .eq('academic_year_id', pAcademicYearId)
        .eq('semester_id', pSemesterId)
        .maybeSingle();

      if (!assign) {
        return sendRpcError(res, 403, 'You are not assigned to this subject and division');
      }
    } else if (session.role !== 'admin') {
      return sendRpcError(res, 403, 'Only approved active teachers can submit attendance');
    } else {
      const { data: tRow } = await db
        .from('teacher_subject_assignments')
        .select('teacher_id')
        .eq('subject_id', pSubjectId)
        .eq('division_id', pDivisionId)
        .limit(1)
        .maybeSingle();
      teacherId = tRow?.teacher_id ?? null;
      if (!teacherId) {
        return sendRpcError(res, 400, 'No teacher assignment found for target subject and division');
      }
    }

    const studentIds = pRecords.map((r) => String(r.student_id ?? '')).filter(Boolean);
    const { data: approvedLeaves } = await db
      .from('leave_applications')
      .select('student_id')
      .in('student_id', studentIds)
      .eq('status', 'approved')
      .lte('start_date', pSessionDate)
      .gte('end_date', pSessionDate);

    const approvedLeaveSet = new Set((approvedLeaves ?? []).map((l) => l.student_id));

    for (const r of pRecords) {
      const st = String(r.status ?? '');
      if (!['present', 'absent', 'late', 'approved_leave'].includes(st)) {
        return sendRpcError(res, 400, `Invalid attendance status: ${st}`);
      }
    }

    const { data: sessRow, error: sessErr } = await db
      .from('attendance_sessions')
      .insert({
        teacher_id: teacherId,
        subject_id: pSubjectId,
        division_id: pDivisionId,
        batch_id: pBatchId || null,
        academic_year_id: pAcademicYearId,
        semester_id: pSemesterId,
        session_date: pSessionDate,
        time_slot_id: pTimeSlotId,
        lecture_type: pLectureType,
        topic_covered: pTopicCovered || null,
        submission_status: 'submitted',
      })
      .select('id')
      .single();

    if (sessErr || !sessRow) {
      const code = sessErr?.code === '23505' ? '23505' : 'P0001';
      return sendRpcError(res, code === '23505' ? 409 : 400, sessErr?.message ?? 'Failed to create attendance session.', code);
    }

    const insertRows = pRecords.map((r) => {
      const sid = String(r.student_id);
      const hasApprovedLeave = approvedLeaveSet.has(sid);
      const rawStatus = String(r.status);
      const rawRemark = r.remarks ? String(r.remarks).trim() : null;
      return {
        session_id: sessRow.id,
        student_id: sid,
        status: hasApprovedLeave ? 'approved_leave' : rawStatus,
        remarks: hasApprovedLeave ? (rawRemark || 'Auto-marked from approved leave') : rawRemark,
      };
    });

    const { error: recErr } = await db.from('attendance_records').insert(insertRows);
    if (recErr) {
      // Atomic rollback of session header if record insertion fails
      await db.from('attendance_sessions').delete().eq('id', sessRow.id);
      return sendRpcError(res, recErr.code === '23505' ? 409 : 400, recErr.message, recErr.code ?? 'P0001');
    }

    const [subRes, stuRes] = await Promise.all([
      db.from('subjects').select('name').eq('id', pSubjectId).maybeSingle(),
      db.from('students').select('id, profile_id').in('id', studentIds),
      teacherId
        ? db
            .from('attendance_drafts')
            .delete()
            .eq('teacher_id', teacherId)
            .eq('subject_id', pSubjectId)
            .eq('division_id', pDivisionId)
            .eq('session_date', pSessionDate)
            .eq('time_slot_id', pTimeSlotId)
        : Promise.resolve(),
    ]);

    const subjectName = subRes.data?.name ?? 'Subject';
    const stuProfileMap = new Map((stuRes.data ?? []).map((s) => [s.id, s.profile_id]));
    const notifRows = insertRows
      .filter((r) => Boolean(stuProfileMap.get(r.student_id)))
      .map((r) => ({
        user_id: stuProfileMap.get(r.student_id)!,
        title: r.status === 'absent' ? `Marked Absent — ${subjectName}` : `Attendance Recorded — ${subjectName}`,
        message: `Your attendance on ${pSessionDate} was marked as ${r.status.replace('_', ' ').toUpperCase()}.`,
        category: r.status === 'absent' ? 'shortage' : 'attendance',
        link: '/student/history',
      }));

    await Promise.all([
      notifRows.length > 0 ? db.from('notifications').insert(notifRows) : Promise.resolve(),
      db.from('activity_logs').insert({
        actor_id: session.userId,
        actor_role: session.role,
        action: 'ATTENDANCE_SUBMITTED',
        entity_type: 'attendance_session',
        entity_id: sessRow.id,
        metadata: { subject_id: pSubjectId, division_id: pDivisionId, batch_id: pBatchId, session_date: pSessionDate },
      }),
      invalidateAttendanceMutationCaches({ studentIds, teacherId }),
      ...notifRows.map((n) => invalidateNotificationUnreadCache(n.user_id)),
    ]);

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(sessRow.id));
    return true;
  }

  // 2. update_session_attendance_within_window
  if (rpcName === 'update_session_attendance_within_window') {
    const pRecordId = String(payload.p_record_id ?? '');
    const pNewStatus = String(payload.p_new_status ?? '');
    const pReason = String(payload.p_reason ?? '').trim();

    if (pReason.length < 5) return sendRpcError(res, 400, 'Modification reason must be at least 5 characters');
    if (!['present', 'absent', 'late', 'approved_leave'].includes(pNewStatus)) {
      return sendRpcError(res, 400, 'Invalid status');
    }

    const { data: rec } = await db.from('attendance_records').select('*').eq('id', pRecordId).maybeSingle();
    if (!rec) return sendRpcError(res, 404, 'Record not found');

    const { data: sess } = await db.from('attendance_sessions').select('*').eq('id', rec.session_id).maybeSingle();
    if (!sess) return sendRpcError(res, 404, 'Session not found');

    let teacherId: string | null = null;
    if (session.role === 'teacher') {
      const { data: tRow } = await db.from('teachers').select('id').eq('profile_id', session.userId).maybeSingle();
      teacherId = tRow?.id ?? null;
      if (!teacherId || sess.teacher_id !== teacherId) {
        return sendRpcError(res, 403, 'You can only edit your own session records');
      }
      if (sess.submission_status === 'locked') {
        return sendRpcError(res, 403, 'Session is locked; submit a correction request instead');
      }
      const { data: setRow } = await db.from('institution_settings').select('attendance_edit_window_minutes').limit(1).maybeSingle();
      const windowMins = Number(setRow?.attendance_edit_window_minutes ?? 60);
      if (Date.now() > new Date(sess.submitted_at).getTime() + windowMins * 60_000) {
        return sendRpcError(res, 403, `Direct edit window (${windowMins} minutes) has expired; submit a correction request instead`);
      }
    } else if (session.role !== 'admin') {
      return sendRpcError(res, 403, 'Unauthorized');
    }

    if (rec.status === pNewStatus) {
      res.statusCode = 204;
      res.end();
      return true;
    }

    const nowIso = new Date().toISOString();
    await Promise.all([
      db.from('attendance_records').update({ status: pNewStatus, updated_at: nowIso }).eq('id', rec.id),
      db.from('attendance_sessions').update({ last_edited_at: nowIso, last_edited_by: session.userId }).eq('id', sess.id),
      db.from('attendance_corrections').insert({
        record_id: rec.id,
        session_id: sess.id,
        student_id: rec.student_id,
        teacher_id: sess.teacher_id,
        requested_by: session.userId,
        original_status: rec.status,
        updated_status: pNewStatus,
        reason: pReason,
        approval_status: 'approved',
        reviewed_by: session.userId,
        reviewed_at: nowIso,
        review_notes: 'Edited within allowed window',
      }),
      db.from('activity_logs').insert({
        actor_id: session.userId,
        actor_role: session.role,
        action: 'ATTENDANCE_EDITED_IN_WINDOW',
        entity_type: 'attendance_record',
        entity_id: rec.id,
        metadata: { old_status: rec.status, new_status: pNewStatus, reason: pReason },
      }),
      invalidateAttendanceMutationCaches({ studentIds: [rec.student_id], teacherId: sess.teacher_id }),
    ]);

    res.statusCode = 204;
    res.end();
    return true;
  }

  // 3. submit_teacher_correction
  if (rpcName === 'submit_teacher_correction') {
    const pRecordId = String(payload.p_record_id ?? '');
    const pUpdatedStatus = String(payload.p_updated_status ?? '');
    const pReason = String(payload.p_reason ?? '').trim();

    if (pReason.length < 5) return sendRpcError(res, 400, 'Correction reason must be at least 5 characters');
    if (!['present', 'absent', 'late', 'approved_leave'].includes(pUpdatedStatus)) {
      return sendRpcError(res, 400, 'Invalid status');
    }

    const { data: rec } = await db.from('attendance_records').select('*').eq('id', pRecordId).maybeSingle();
    if (!rec) return sendRpcError(res, 404, 'Attendance record not found');

    const { data: sess } = await db.from('attendance_sessions').select('*').eq('id', rec.session_id).maybeSingle();
    if (!sess) return sendRpcError(res, 404, 'Session not found');

    if (session.role === 'teacher') {
      const { data: tRow } = await db.from('teachers').select('id').eq('profile_id', session.userId).maybeSingle();
      if (!tRow || sess.teacher_id !== tRow.id) {
        return sendRpcError(res, 403, 'You can only request corrections for your own sessions');
      }
    } else if (session.role !== 'admin') {
      return sendRpcError(res, 403, 'Only approved teachers can modify or request corrections');
    }

    if (rec.status === pUpdatedStatus) {
      return sendRpcError(res, 400, 'Updated status must differ from original status');
    }

    const { data: setRow } = await db.from('institution_settings').select('require_correction_approval').limit(1).maybeSingle();
    const requireApproval = setRow?.require_correction_approval ?? true;
    const autoApproved = !requireApproval || session.role === 'admin';
    const nowIso = new Date().toISOString();

    const { data: corrRow, error: corrErr } = await db
      .from('attendance_corrections')
      .insert({
        record_id: rec.id,
        session_id: rec.session_id,
        student_id: rec.student_id,
        teacher_id: sess.teacher_id,
        requested_by: session.userId,
        original_status: rec.status,
        updated_status: pUpdatedStatus,
        reason: pReason,
        approval_status: autoApproved ? 'approved' : 'pending',
        reviewed_by: autoApproved ? session.userId : null,
        reviewed_at: autoApproved ? nowIso : null,
      })
      .select('id')
      .single();

    if (corrErr || !corrRow) {
      return sendRpcError(res, 400, corrErr?.message ?? 'Failed to submit correction.');
    }

    if (autoApproved) {
      const { data: stRow } = await db.from('students').select('profile_id').eq('id', rec.student_id).maybeSingle();
      await Promise.all([
        db.from('attendance_records').update({ status: pUpdatedStatus, updated_at: nowIso }).eq('id', rec.id),
        stRow?.profile_id
          ? db.from('notifications').insert({
              user_id: stRow.profile_id,
              title: 'Attendance Updated',
              message: `Attendance changed from ${rec.status.toUpperCase()} to ${pUpdatedStatus.toUpperCase()} (${pReason}).`,
              category: 'correction',
              link: '/student/history',
            })
          : Promise.resolve(),
        invalidateAttendanceMutationCaches({ studentIds: [rec.student_id], teacherId: sess.teacher_id }),
        stRow?.profile_id ? invalidateNotificationUnreadCache(stRow.profile_id) : Promise.resolve(),
      ]);
    } else {
      const { data: admins } = await db.from('profiles').select('id').eq('role', 'admin').eq('status', 'active');
      if (admins && admins.length > 0) {
        await db.from('notifications').insert(
          admins.map((a) => ({
            user_id: a.id,
            title: 'Attendance Correction Approval Required',
            message: `A teacher requested changing attendance from ${rec.status.toUpperCase()} to ${pUpdatedStatus.toUpperCase()}.`,
            category: 'correction',
            link: '/admin/corrections',
          }))
        );
      }
      await invalidateAttendanceMutationCaches({ studentIds: [], teacherId: sess.teacher_id });
    }

    await db.from('activity_logs').insert({
      actor_id: session.userId,
      actor_role: session.role,
      action: 'CORRECTION_SUBMITTED',
      entity_type: 'attendance_correction',
      entity_id: corrRow.id,
      metadata: { original: rec.status, updated: pUpdatedStatus, auto_approved: autoApproved },
    });

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(corrRow.id));
    return true;
  }

  // 4. review_attendance_correction
  if (rpcName === 'review_attendance_correction') {
    if (!['admin', 'teacher', 'hod'].includes(session.role)) {
      return sendRpcError(res, 403, 'Unauthorized to review correction requests');
    }

    const pCorrectionId = String(payload.p_correction_id ?? '');
    const pDecision = String(payload.p_decision ?? '');
    const pReviewNotes = payload.p_review_notes ? String(payload.p_review_notes).trim() : null;

    if (!['approved', 'rejected'].includes(pDecision)) {
      return sendRpcError(res, 400, 'Invalid decision');
    }

    const { data: corr } = await db.from('attendance_corrections').select('*').eq('id', pCorrectionId).maybeSingle();
    if (!corr) return sendRpcError(res, 404, 'Correction request not found');
    if (corr.approval_status !== 'pending') {
      return sendRpcError(res, 400, 'Correction request has already been reviewed');
    }

    if (session.role === 'teacher') {
      const { data: tRow } = await db.from('teachers').select('id').eq('profile_id', session.userId).maybeSingle();
      if (!tRow || corr.teacher_id !== tRow.id) {
        return sendRpcError(res, 403, 'Only administrators or the owning teacher can review this correction request');
      }
    }

    const nowIso = new Date().toISOString();
    await db
      .from('attendance_corrections')
      .update({
        approval_status: pDecision,
        reviewed_by: session.userId,
        reviewed_at: nowIso,
        review_notes: pReviewNotes || null,
      })
      .eq('id', pCorrectionId);

    if (pDecision === 'approved') {
      await db.from('attendance_records').update({ status: corr.updated_status, updated_at: nowIso }).eq('id', corr.record_id);
    }

    const { data: stRow } = await db.from('students').select('profile_id').eq('id', corr.student_id).maybeSingle();
    await Promise.all([
      stRow?.profile_id
        ? db.from('notifications').insert({
            user_id: stRow.profile_id,
            title: `Attendance Correction ${pDecision === 'approved' ? 'Approved' : 'Rejected'}`,
            message: `Your correction request (${String(corr.original_status).toUpperCase()} -> ${String(corr.updated_status).toUpperCase()}) was ${pDecision}.`,
            category: 'correction',
            link: '/student/corrections',
          })
        : Promise.resolve(),
      db.from('activity_logs').insert({
        actor_id: session.userId,
        actor_role: session.role,
        action: `CORRECTION_${pDecision.toUpperCase()}`,
        entity_type: 'attendance_correction',
        entity_id: pCorrectionId,
        metadata: { record_id: corr.record_id, new_status: corr.updated_status },
      }),
      invalidateAttendanceMutationCaches({ studentIds: [corr.student_id], teacherId: corr.teacher_id }),
      stRow?.profile_id ? invalidateNotificationUnreadCache(stRow.profile_id) : Promise.resolve(),
    ]);

    res.statusCode = 204;
    res.end();
    return true;
  }

  // 5. review_leave_application (supports two-stage Class Teacher -> HOD > 5 days + automatic approved_leave sync)
  if (rpcName === 'review_leave_application') {
    if (!['admin', 'hod', 'teacher'].includes(session.role)) {
      return sendRpcError(res, 403, 'Unauthorized to review leave requests');
    }

    const pLeaveId = String(payload.p_leave_id ?? '');
    const pDecision = String(payload.p_decision ?? '');
    const pRemarks = payload.p_remarks ? String(payload.p_remarks).trim() : null;

    if (!['under_review', 'approved', 'rejected'].includes(pDecision)) {
      return sendRpcError(res, 400, 'Invalid decision');
    }

    const { data: leave } = await db.from('leave_applications').select('*').eq('id', pLeaveId).maybeSingle();
    if (!leave) return sendRpcError(res, 404, 'Leave application not found');

    const startMs = new Date(`${leave.start_date}T00:00:00Z`).getTime();
    const endMs = new Date(`${leave.end_date}T00:00:00Z`).getTime();
    const durationDays = Math.max(1, Math.round((endMs - startMs) / 86_400_000) + 1);
    const requiresHod = durationDays > 5;
    const nowIso = new Date().toISOString();

    let finalStatus = pDecision;
    if (session.role === 'teacher' && pDecision === 'approved' && requiresHod && leave.status !== 'awaiting_hod') {
      finalStatus = 'awaiting_hod';
    }

    const patch: Record<string, unknown> = {
      status: finalStatus,
      reviewed_by: session.userId,
      reviewer_remarks: pRemarks || null,
      reviewed_at: nowIso,
    };
    if (session.role === 'teacher') {
      patch.teacher_reviewed_by = session.userId;
      patch.teacher_remarks = pRemarks || null;
      patch.teacher_reviewed_at = nowIso;
    } else if (session.role === 'hod' || session.role === 'admin') {
      patch.hod_reviewed_by = session.userId;
      patch.hod_remarks = pRemarks || null;
      patch.hod_reviewed_at = nowIso;
    }

    await db.from('leave_applications').update(patch).eq('id', pLeaveId);

    let updatedCount = 0;
    if (finalStatus === 'approved') {
      const { data: sessInRange } = await db
        .from('attendance_sessions')
        .select('id')
        .gte('session_date', leave.start_date)
        .lte('session_date', leave.end_date);

      const sessIds = (sessInRange ?? []).map((s) => s.id);
      if (sessIds.length > 0) {
        const { data: updatedRows } = await db
          .from('attendance_records')
          .update({ status: 'approved_leave', updated_at: nowIso })
          .eq('student_id', leave.student_id)
          .in('session_id', sessIds)
          .neq('status', 'approved_leave')
          .select('id');
        updatedCount = (updatedRows ?? []).length;
      }
    }

    const { data: stRow } = await db.from('students').select('profile_id').eq('id', leave.student_id).maybeSingle();
    await Promise.all([
      stRow?.profile_id
        ? db.from('notifications').insert({
            user_id: stRow.profile_id,
            title: `Leave Request ${finalStatus.replace('_', ' ').toUpperCase()}`,
            message:
              finalStatus === 'approved' && updatedCount > 0
                ? `Your leave (${leave.start_date} to ${leave.end_date}) was approved and ${updatedCount} recorded lecture(s) were automatically marked Approved Leave.`
                : `Your leave (${leave.start_date} to ${leave.end_date}) is now ${finalStatus.replace('_', ' ')}.`,
            category: 'system',
            link: '/student/leaves',
          })
        : Promise.resolve(),
      db.from('activity_logs').insert({
        actor_id: session.userId,
        actor_role: session.role,
        action: `LEAVE_${finalStatus.toUpperCase()}`,
        entity_type: 'leave_application',
        entity_id: pLeaveId,
        metadata: { student_id: leave.student_id, auto_updated_records: updatedCount },
      }),
      invalidateAttendanceMutationCaches({ studentIds: [leave.student_id], teacherId: null }),
      stRow?.profile_id ? invalidateNotificationUnreadCache(stRow.profile_id) : Promise.resolve(),
    ]);

    res.statusCode = 204;
    res.end();
    return true;
  }

  // 6. student_qr_checkin
  if (rpcName === 'student_qr_checkin') {
    if (session.role !== 'student') {
      return sendRpcError(res, 403, 'Only verified active students can check in via QR');
    }

    let rawCode = String(payload.p_token_or_pin ?? '').trim();
    if (rawCode.includes('token=')) {
      try {
        const parsedUrl = new URL(rawCode.startsWith('http') ? rawCode : `https://attendify.local/?${rawCode.split('?').pop()}`);
        rawCode = parsedUrl.searchParams.get('token') ?? rawCode;
      } catch {
        const match = rawCode.match(/[?&]?token=([^&#\s]+)/i);
        if (match?.[1]) rawCode = decodeURIComponent(match[1]);
      }
    }
    const cleanCode = rawCode.replace(/[^a-zA-Z0-9_-]/g, '').trim();
    if (!cleanCode) {
      return sendRpcError(res, 400, 'Enter a valid 6-digit PIN or QR token');
    }

    const { data: setRow } = await db
      .from('institution_settings')
      .select('enable_qr_attendance')
      .limit(1)
      .maybeSingle();
    if (setRow?.enable_qr_attendance === false) {
      return sendRpcError(res, 403, 'QR attendance check-in is disabled by your institution');
    }

    const { data: st } = await db
      .from('students')
      .select('id, division_id, batch_id')
      .eq('profile_id', session.userId)
      .eq('verification_status', 'verified')
      .eq('is_active', true)
      .maybeSingle();

    if (!st) return sendRpcError(res, 403, 'Only verified active students can check in via QR');

    const { data: qr } = await db
      .from('qr_attendance_tokens')
      .select('*, subject:subjects(code, name)')
      .or(`token_code.eq.${cleanCode},short_pin.eq.${cleanCode}`)
      .eq('is_active', true)
      .is('finalized_session_id', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!qr) return sendRpcError(res, 400, 'QR code or PIN is invalid or has expired');
    if (qr.division_id !== st.division_id) {
      return sendRpcError(res, 403, 'You are not enrolled in the target division for this lecture');
    }
    if (qr.batch_id && st.batch_id !== qr.batch_id) {
      return sendRpcError(res, 403, 'You are not assigned to the target practical batch for this lecture');
    }

    const { error: chkErr } = await db.from('qr_checkins').insert({ qr_token_id: qr.id, student_id: st.id });
    if (chkErr) {
      return sendRpcError(
        res,
        chkErr.code === '23505' ? 409 : 400,
        chkErr.code === '23505' ? 'You have already checked in for this lecture session' : chkErr.message
      );
    }

    const sub = (qr as unknown as { subject?: { code?: string; name?: string } | null }).subject;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        ok: true,
        qr_token_id: qr.id,
        subject_id: qr.subject_id,
        subject_code: sub?.code ?? null,
        subject_name: sub?.name ?? null,
        session_date: qr.session_date,
      })
    );
    return true;
  }

  // 7. record_fine_payment
  if (rpcName === 'record_fine_payment') {
    if (session.role !== 'admin') {
      return sendRpcError(res, 403, 'Only administrators can record fine payments');
    }
    const pAssessmentId = String(payload.p_assessment_id ?? '');
    const pAmount = Number(payload.p_amount ?? 0);
    const pMethod = String(payload.p_method ?? 'cash');
    const pNotes = payload.p_notes ? String(payload.p_notes).trim() : null;

    const { data: assess } = await db.from('fine_assessments').select('*').eq('id', pAssessmentId).maybeSingle();
    if (!assess) return sendRpcError(res, 404, 'Fine assessment not found');

    const due = Math.max(0, Number(assess.assessed_amount) - Number(assess.waived_amount) - Number(assess.paid_amount));
    if (!(pAmount > 0 && pAmount <= due)) {
      return sendRpcError(res, 400, `Payment amount must be between 0.01 and outstanding balance (${due})`);
    }

    const ymd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const receipt = `RCPT-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const { data: payRow, error: payErr } = await db
      .from('fine_payments')
      .insert({
        assessment_id: pAssessmentId,
        student_id: assess.student_id,
        amount: pAmount,
        payment_method: pMethod,
        receipt_number: receipt,
        recorded_by: session.userId,
        notes: pNotes || null,
      })
      .select('id')
      .single();

    if (payErr || !payRow) return sendRpcError(res, 400, payErr?.message ?? 'Failed to record payment');

    const newPaid = Number(assess.paid_amount) + pAmount;
    const newStatus = Number(assess.assessed_amount) - Number(assess.waived_amount) - newPaid <= 0 ? 'paid' : 'partially_paid';

    await db.from('fine_assessments').update({ paid_amount: newPaid, status: newStatus }).eq('id', pAssessmentId);

    const { data: stRow } = await db.from('students').select('profile_id').eq('id', assess.student_id).maybeSingle();
    await Promise.all([
      stRow?.profile_id
        ? db.from('notifications').insert({
            user_id: stRow.profile_id,
            title: 'Fine Payment Recorded',
            message: `Payment of INR ${pAmount} recorded (Receipt ${receipt}).`,
            category: 'system',
            link: '/student/fines',
          })
        : Promise.resolve(),
      invalidateAttendanceMutationCaches({ studentIds: [assess.student_id], teacherId: null }),
    ]);

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(payRow.id));
    return true;
  }

  return null;
}
