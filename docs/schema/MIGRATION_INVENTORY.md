# Attendify — Sanitized Database Migration Inventory & Schema Reference

This version-controlled ledger preserves the complete sanitized migration order, table structures, RLS/security helpers, and database functions from `001` through `016` while keeping raw `.sql` implementation files and institutional seed scripts out of GitHub per [`.gitignore`](file:///c:/Attendance/.gitignore) (`supabase/`, `*.sql`).

**Secret Audit Status:** All 16 local SQL files (`001`–`016`) were scanned and verified to contain **0** hardcoded API keys, Brevo tokens, JWTs, service-role keys, or `DISABLE ROW LEVEL SECURITY` statements.

---

## Migration History & Sanitized Schema Summary

| # | Migration | Tables Created / Modified | Core Security & Business Functions | Indexes Added |
|---:|---|---|---|---|
| **001** | `001_initial_schema.sql` | `profiles`, `departments`, `courses`, `academic_years`, `semesters`, `divisions`, `teachers`, `students`, `subjects`, `teacher_subject_assignments`, `student_enrollments`, `time_slots`, `timetable_entries`, `attendance_sessions`, `attendance_records`, `attendance_corrections`, `notifications`, `activity_logs`, `institution_settings`, `academic_calendar` | `set_updated_at()` trigger; unique constraints on `(subject_id, division_id, session_date, time_slot_id)` & `(session_id, student_id)` | 15 base relational indexes |
| **002** | `002_rls_and_functions.sql` | Enables RLS across academic & identity tables | `current_user_role`, `is_admin`, `current_teacher_id`, `current_student_id`, `handle_new_auth_user`, `register_teacher_profile`, `register_student_profile`, `submit_attendance_atomic`, `review_attendance_correction`, `submit_teacher_correction`, `get_student_subject_stats` | — |
| **003** | `003_attendify_2_0_upgrades.sql` | `attendance_drafts`, `teacher_invitations`, `profile_change_requests` | `lookup_teacher_invitation`, `accept_teacher_invitation`, updated atomic attendance & stats RPCs | — |
| **004** | `004_fix_rls_cycles_and_defaults.sql` | Resolves recursive RLS lookups across `teachers`/`students` | `current_student_division_id`, `teacher_teaches_division`, `teacher_teaches_subject_division`, `student_has_session_record`, `teacher_owns_session` | — |
| **005** | `005_enterprise_enhancement.sql` | `batches`, `login_history`, `hod_departments`, `parent_student_links`, `leave_applications`, `fine_policies`, `fine_assessments`, `fine_payments`, `announcements`, `qr_attendance_tokens`, `qr_checkins`, `demo_requests`, `backup_logs` | `is_hod`, `is_hod_for_department`, `is_verified_parent_of`, `student_belongs_to_department`, `update_session_attendance_within_window`, `review_leave_application`, `student_qr_checkin`, `record_fine_payment` | 6 enterprise query indexes |
| **006** | `006_admin_structure_delete.sql` | Cascading institutional cleanup rules | `admin_cascade_delete_structure` | — |
| **007** | `007_teacher_self_subjects.sql` | Teacher self-allocation workflow | `teacher_add_own_subject_allocation` | — |
| **008** | `008_approved_leave_auto_attendance.sql` | Leave-to-attendance synchronization | Updated `review_leave_application`, `submit_attendance_atomic` | — |
| **009** | `009_subject_delete_analytics_cleanup.sql` | Subject analytics cleanup | `delete_subject_and_analytics`, `admin_cascade_delete_structure` | — |
| **010** | `010_storage_uploads.sql` | Storage bucket policies for avatars & leave documents | Private object policies | — |
| **011** | `011_two_stage_leave_workflow.sql` | Multi-stage leave routing (`>5 days` -> Class Teacher -> HOD) | `set_leave_duration_and_routing`, `notify_teacher_on_leave_insert`, `review_leave_application` | — |
| **012** | `012_class_teacher_role.sql` | Class-teacher course/year mapping on `teachers` | `set_own_class_teacher_role`, `set_leave_duration_and_routing` | 1 unique class-teacher index |
| **013** | `013_security_hardening_brevo_auth.sql` | `student_registration_applications`, `security_audit_logs`, `email_delivery_logs`, `notification_outbox`, `auth_rate_limits`, `trusted_devices`, `login_email_challenges`; adds `require_admin_mfa DEFAULT true` | `is_active_account`, `current_aal_level`, `is_admin_mfa_satisfied`, `protect_profile_sensitive_columns`, `prevent_audit_log_mutation`, `save_student_registration_info`, `mark_student_email_verified`, `complete_student_registration_application`, `admin_review_student_application`, `admin_set_account_status`, `record_security_event` | 9 security & audit indexes |
| **014** | `014_attendify_5_independent_auth.sql` | `auth_credentials`, `auth_sessions`, `otp_challenges`, `mfa_totp_factors`, `mfa_recovery_codes` | `revoke_user_auth_sessions` | 3 session/OTP lookup indexes |
| **015** | `015_grant_service_role_and_check.sql` | Explicit `service_role` grants for server API backend | Server RPC/table permission alignment | — |
| **016** | `016_performance_indexes_and_aggregates.sql` | Server-side dashboard SQL aggregates | `get_admin_dashboard_overview`, `get_teacher_dashboard_overview`, `get_student_dashboard_overview` | 15 hot-path composite indexes |
| **017** | `017_qstash_fcm_turnstile_monitoring.sql` | `push_device_tokens`, `background_job_executions`, `system_maintenance_runs`; extends `notification_outbox` additively (`channel`, `job_type`, `qstash_message_id`, `payload`, `processed_at`) | Strict user-owned FCM token RLS + admin-only job execution & maintenance logs | 4 queue/token/maintenance indexes |
