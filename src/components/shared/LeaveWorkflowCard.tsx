import { ArrowRight, CalendarDays, CheckCircle2, Clock, UserCheck, XCircle } from 'lucide-react';
import { formatDateDisplay } from '../../utils/attendance';
import { StatusBadge } from '../ui/StatusBadge';
import { DocumentLinkButton } from '../ui/FileUploadField';
import type { LeaveApplication } from '../../types/database';

export function computeInclusiveLeaveDays(startDate: string, endDate: string): number {
  if (!startDate || !endDate) return 1;
  const start = new Date(`${startDate}T00:00:00Z`).getTime();
  const end = new Date(`${endDate}T00:00:00Z`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return 1;
  return Math.floor((end - start) / 86400000) + 1;
}

export function LeaveWorkflowCardDetails({ leave }: { leave: LeaveApplication }) {
  const days = leave.duration_days ?? computeInclusiveLeaveDays(leave.start_date, leave.end_date);
  const needsHod = leave.requires_hod_approval ?? days > 5;
  const stage = leave.workflow_stage ?? (leave.status === 'awaiting_hod' ? 'hod_review' : leave.status === 'approved' || leave.status === 'rejected' ? 'completed' : 'teacher_review');

  const senderLabel = leave.student
    ? `${leave.student.full_name} (${leave.student.roll_number})`
    : 'Student';
  const divisionLabel = (leave.student as unknown as { division?: { name: string } })?.division?.name;
  const courseLabel = (leave.student as unknown as { course?: { code: string } })?.course?.code;

  const recipientLabel = leave.assigned_teacher?.profile?.full_name
    ? `Class Teacher: ${leave.assigned_teacher.profile.full_name}`
    : 'Assigned Class Faculty';

  const teacherApproved = Boolean(leave.teacher_reviewed_at && (leave.status === 'awaiting_hod' || leave.status === 'approved'));
  const teacherRejected = Boolean(leave.status === 'rejected' && !leave.hod_reviewed_at);

  return (
    <div className="space-y-2.5">
      {/* Header Row: Leave Type, Days, Sender -> Recipient */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-sm capitalize">{leave.leave_type.replace('_', ' ')} Leave</span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold elevated-surface">
              <CalendarDays className="w-3 h-3 text-[#4F46E5]" />
              {days} day{days > 1 ? 's' : ''}
            </span>
            {needsHod && (
              <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-indigo-50 text-[#4F46E5] dark:bg-indigo-950/60 dark:text-[#818CF8]">
                Teacher &rarr; HOD Required (&gt; 5 Days)
              </span>
            )}
          </div>

          {/* Sender -> Recipient Visibility Line */}
          <p className="text-xs text-[#64748B] flex flex-wrap items-center gap-1.5">
            <span>
              <strong>From:</strong> {senderLabel}
              {courseLabel || divisionLabel ? ` (${[courseLabel, divisionLabel].filter(Boolean).join(' • ')})` : ''}
            </span>
            <ArrowRight className="w-3 h-3 shrink-0" />
            <span>
              <strong>To:</strong> {recipientLabel}
              {needsHod ? ' → Department HOD' : ''}
            </span>
          </p>
        </div>
        <StatusBadge status={leave.status} />
      </div>

      {/* Dates & Reason */}
      <p className="text-xs text-[#64748B]">
        {formatDateDisplay(leave.start_date)} to {formatDateDisplay(leave.end_date)}
      </p>
      <p className="text-sm">{leave.reason}</p>

      {leave.document_url && <DocumentLinkButton value={leave.document_url} label="View Supporting Document" />}

      {/* Clear Approval Chain Visibility */}
      <div className="p-3 rounded-xl elevated-surface text-xs space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold flex items-center gap-1.5">
            {teacherApproved ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[#059669]" />
            ) : teacherRejected ? (
              <XCircle className="w-3.5 h-3.5 text-[#DC2626]" />
            ) : (
              <Clock className="w-3.5 h-3.5 text-[#D97706]" />
            )}
            Step 1 — Class Teacher Review
          </span>
          <span className="text-[#64748B]">
            {leave.teacher_reviewer?.full_name
              ? `${leave.teacher_reviewer.full_name}${teacherApproved ? ' (Approved)' : teacherRejected ? ' (Rejected)' : ''}`
              : stage === 'teacher_review'
              ? 'Pending Class Teacher'
              : 'Completed'}
          </span>
        </div>
        {leave.teacher_remarks && <p className="text-[#64748B] pl-5">Teacher note: {leave.teacher_remarks}</p>}

        {needsHod && (
          <>
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
              <span className="font-semibold flex items-center gap-1.5">
                {leave.status === 'approved' ? (
                  <UserCheck className="w-3.5 h-3.5 text-[#059669]" />
                ) : leave.status === 'rejected' && leave.hod_reviewed_at ? (
                  <XCircle className="w-3.5 h-3.5 text-[#DC2626]" />
                ) : (
                  <Clock className="w-3.5 h-3.5 text-[#4F46E5]" />
                )}
                Step 2 — HOD Final Approval (&gt; 5 Days)
              </span>
              <span className="text-[#64748B]">
                {leave.hod_reviewer?.full_name
                  ? `${leave.hod_reviewer.full_name} (${leave.status === 'approved' ? 'Final Approved' : 'Rejected'})`
                  : stage === 'hod_review'
                  ? 'Awaiting HOD Decision'
                  : 'Waiting on Step 1'}
              </span>
            </div>
            {leave.hod_remarks && <p className="text-[#64748B] pl-5">HOD note: {leave.hod_remarks}</p>}
          </>
        )}
      </div>
    </div>
  );
}
