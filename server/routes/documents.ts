import type { IncomingMessage, ServerResponse } from 'node:http';
import { getServerDb } from '../lib/env';
import { consumeRateLimit, readJsonBody, sendJson } from '../lib/http';
import { getSessionFromRequest, isAdminMfaSatisfied, verifyCsrfHeader } from '../services/sessions';

export async function handleDocuments(req: IncomingMessage, res: ServerResponse) {
  const session = await getSessionFromRequest(req);
  if (!session || session.profileStatus !== 'active' || session.isRestricted) return sendJson(res, 401, { error: 'Sign in required' });
  if (req.method !== 'POST' || !verifyCsrfHeader(req, session) ||
      (session.role === 'admin' && !(await isAdminMfaSatisfied(session)))) {
    return sendJson(res, 403, { error: 'Access denied' });
  }
  const db = getServerDb();
  const body = await readJsonBody(req, 800000);
  if (body.id) {
    const id = String(body.id);
    if (!/^[a-f0-9-]{36}$/i.test(id)) return sendJson(res, 400, { error: 'Invalid file ID' });
    const { data: doc } = await db.from('app_documents').select('owner_id,parts,mime,kind').eq('id', id).maybeSingle();
    if (!doc) return sendJson(res, 404, { error: 'File missing' });
    let allowed = session.userId === doc.owner_id || session.role === 'admin';
    if (!allowed && doc.kind === 'leaves' && ['teacher', 'hod'].includes(session.role)) {
      const { data: student } = await db.from('students').select('id,course_id').eq('profile_id', doc.owner_id).maybeSingle();
      const { data: leave } = student ? await db.from('leave_applications').select('assigned_teacher_id')
        .eq('student_id', student.id).eq('document_url', body.reference).limit(1).maybeSingle() : { data: null };
      if (student && leave && typeof body.reference === 'string' && body.reference.startsWith('aws-doc:') &&
          body.reference.slice(8).split(',').includes(id)) {
        if (session.role === 'teacher') {
          const { data } = await db.from('teachers').select('id').eq('profile_id', session.userId)
            .eq('id', leave.assigned_teacher_id).eq('is_active', true).maybeSingle();
          allowed = !!data;
        } else {
          const { data: course } = await db.from('courses').select('department_id').eq('id', student.course_id).maybeSingle();
          const { data } = await db.from('hod_departments').select('id').eq('profile_id', session.userId)
            .eq('department_id', course?.department_id).maybeSingle();
          allowed = !!data;
        }
      }
    }
    if (!allowed) return sendJson(res, 403, { error: 'Access denied' });
    return sendJson(res, 200, { content: doc.parts[0], mime: doc.mime });
  }
  const { mime, kind, content } = body;
  if (!['image/jpeg','image/webp','image/png','application/pdf'].includes(String(mime)) ||
      !['leaves','evidence'].includes(String(kind)) || typeof content !== 'string' ||
      !/^[a-zA-Z0-9+/]+={0,2}$/.test(content) || content.length > 700000) {
    return sendJson(res, 400, { error: 'Invalid upload' });
  }
  if (!(await consumeRateLimit('doc:' + session.userId, 80, 3600, 600)).allowed)
    return sendJson(res, 429, { error: 'Upload limit reached' });
  const { data, error } = await db.from('app_documents').insert({
    owner_id: session.userId, kind, mime, parts: [content]
  }).select('id').single();
  if (error) return sendJson(res, 503, { error: 'Upload failed' });
  return sendJson(res, 201, { id: data.id });
}
