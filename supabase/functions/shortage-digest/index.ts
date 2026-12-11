// Optional Supabase Edge Function: Shortage Alert Digest
// Deploy with `supabase functions deploy shortage-digest`
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405 });
  }

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const supabase = createClient(supabaseUrl, serviceRoleKey);

  // Verify caller is an admin
  const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData } = await userClient.auth.getUser();
  if (!userData.user) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', userData.user.id)
    .single();

  if (profile?.role !== 'admin') {
    return new Response(JSON.stringify({ error: 'Admin access required' }), { status: 403 });
  }

  const { data: settings } = await supabase.from('institution_settings').select('min_attendance_percentage').limit(1).single();
  const minPct = Number(settings?.min_attendance_percentage ?? 75);

  const { data: students } = await supabase
    .from('students')
    .select('id, profile_id')
    .eq('is_active', true)
    .not('profile_id', 'is', null);

  let alertsCreated = 0;
  for (const st of students ?? []) {
    const { data: stats } = await supabase.rpc('get_student_subject_stats', { p_student_id: st.id });
    const shortageSubs = (stats ?? []).filter(
      (s: { total_conducted: number; percentage: number }) => s.total_conducted > 0 && s.percentage < minPct
    );
    if (shortageSubs.length > 0) {
      await supabase.from('notifications').insert({
        user_id: st.profile_id,
        title: 'Attendance Shortage Alert',
        message: `You are below ${minPct}% in ${shortageSubs.length} subject(s). Check your recovery calculator.`,
        category: 'shortage',
        link: '/student/calculator',
      });
      alertsCreated += 1;
    }
  }

  return new Response(JSON.stringify({ ok: true, alertsCreated }), {
    headers: { 'Content-Type': 'application/json' },
  });
});
