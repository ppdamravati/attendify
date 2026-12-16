-- Migration 017: Additive schemas for Upstash QStash transactional outbox,
-- Firebase Cloud Messaging (FCM) device tokens, background job executions,
-- and Better Stack daily maintenance tracking.
-- Safe & non-destructive: preserves all existing tables, records, and policies.

-- 1. Firebase Cloud Messaging Device Tokens
create table if not exists public.push_device_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  token text not null unique,
  platform text not null default 'web' check (platform in ('web', 'android_pwa', 'ios_pwa', 'desktop_pwa')),
  device_label text,
  user_agent_hash text,
  is_active boolean not null default true,
  last_seen_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_push_tokens_user_active
  on public.push_device_tokens(user_id, is_active);

drop trigger if exists trg_push_device_tokens_updated_at on public.push_device_tokens;
create trigger trg_push_device_tokens_updated_at
  before update on public.push_device_tokens
  for each row execute function public.set_updated_at();

alter table public.push_device_tokens enable row level security;

drop policy if exists "Users read own push device tokens" on public.push_device_tokens;
create policy "Users read own push device tokens" on public.push_device_tokens
  for select using (user_id = auth.uid() or public.is_admin());

drop policy if exists "Users insert own push device tokens" on public.push_device_tokens;
create policy "Users insert own push device tokens" on public.push_device_tokens
  for insert with check (user_id = auth.uid() and public.is_active_account());

drop policy if exists "Users update own push device tokens" on public.push_device_tokens;
create policy "Users update own push device tokens" on public.push_device_tokens
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "Users delete own push device tokens" on public.push_device_tokens;
create policy "Users delete own push device tokens" on public.push_device_tokens
  for delete using (user_id = auth.uid() or public.is_admin());

-- 2. Extend existing durable notification_outbox additively for QStash multi-channel jobs
alter table public.notification_outbox
  add column if not exists channel text not null default 'email',
  add column if not exists job_type text not null default 'transactional_email',
  add column if not exists qstash_message_id text,
  add column if not exists payload jsonb not null default '{}'::jsonb,
  add column if not exists processed_at timestamptz;

alter table public.notification_outbox
  alter column recipient_email drop not null;

create index if not exists idx_outbox_job_status_retry
  on public.notification_outbox(status, job_type, next_retry_at);

-- 3. QStash Background Job Execution & Idempotency Log
create table if not exists public.background_job_executions (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  job_type text not null,
  qstash_message_id text,
  status text not null default 'processing' check (status in ('processing', 'completed', 'failed', 'dead_letter')),
  attempts integer not null default 1,
  duration_ms integer,
  summary jsonb not null default '{}'::jsonb,
  error_message text,
  started_at timestamptz not null default timezone('utc', now()),
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_bg_jobs_type_status_created
  on public.background_job_executions(job_type, status, created_at desc);

alter table public.background_job_executions enable row level security;

drop policy if exists "Admins read background job executions" on public.background_job_executions;
create policy "Admins read background job executions" on public.background_job_executions
  for select using (public.is_admin());

-- 4. Scheduled Daily Maintenance & Better Stack Heartbeat History
create table if not exists public.system_maintenance_runs (
  id uuid primary key default gen_random_uuid(),
  run_type text not null default 'daily_maintenance',
  status text not null default 'running' check (status in ('running', 'completed', 'failed')),
  heartbeat_sent boolean not null default false,
  heartbeat_status integer,
  cleaned_sessions integer not null default 0,
  retried_jobs integer not null default 0,
  removed_push_tokens integer not null default 0,
  low_attendance_alerts integer not null default 0,
  duration_ms integer,
  error_summary text,
  started_at timestamptz not null default timezone('utc', now()),
  completed_at timestamptz
);

create index if not exists idx_maintenance_runs_completed
  on public.system_maintenance_runs(run_type, completed_at desc);

alter table public.system_maintenance_runs enable row level security;

drop policy if exists "Admins read maintenance runs" on public.system_maintenance_runs;
create policy "Admins read maintenance runs" on public.system_maintenance_runs
  for select using (public.is_admin());

-- 5. Service-role grants for server API backend
grant all on public.push_device_tokens to service_role;
grant all on public.background_job_executions to service_role;
grant all on public.system_maintenance_runs to service_role;
