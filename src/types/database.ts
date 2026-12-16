export type UserRole = 'admin' | 'teacher' | 'student' | 'hod' | 'parent';
export type AccountStatus =
  | 'active'
  | 'inactive'
  | 'suspended'
  | 'disabled'
  | 'rejected'
  | 'pending'
  | 'pending_email_verification'
  | 'pending_password_setup'
  | 'pending_admin_approval';
export type TeacherApprovalStatus = 'pending' | 'approved' | 'rejected';
export type StudentVerificationStatus = 'pending' | 'verified' | 'rejected';
export type AttendanceStatus = 'present' | 'absent' | 'late' | 'approved_leave';
export type LectureType = 'Theory' | 'Practical' | 'Tutorial';
export type TimetableStatus = 'scheduled' | 'cancelled' | 'rescheduled';
export type CorrectionApprovalStatus = 'pending' | 'under_review' | 'approved' | 'rejected';
export type LatePolicy = 'count_as_present' | 'count_as_half' | 'count_as_absent';
export type ApprovedLeavePolicy = 'count_as_present' | 'exclude_from_total';
export type LeaveType = 'medical' | 'personal' | 'emergency' | 'college_event' | 'sports_cultural';
export type LeaveStatus = 'pending' | 'under_review' | 'awaiting_hod' | 'approved' | 'rejected' | 'cancelled';
export type LeaveWorkflowStage = 'teacher_review' | 'hod_review' | 'completed';
export type FineMethod = 'fixed_per_missed' | 'per_percentage_below' | 'subject_fixed' | 'slab';
export type FineAssessmentStatus = 'estimated' | 'approved' | 'partially_paid' | 'paid' | 'waived' | 'disputed' | 'rejected';

export interface NotificationPreferences {
  email_shortage: boolean;
  in_app_attendance: boolean;
  timetable_changes: boolean;
  browser_push: boolean;
}

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  avatar_url: string | null;
  phone: string | null;
  status: AccountStatus;
  must_change_password?: boolean;
  last_login_at?: string | null;
  email_verified_at?: string | null;
  password_set_at?: string | null;
  login_email_verification_enabled?: boolean;
  mfa_enrolled_at?: string | null;
  approved_at?: string | null;
  rejected_reason?: string | null;
  suspended_reason?: string | null;
  notification_preferences?: NotificationPreferences;
  created_at: string;
  updated_at: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  head_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface Course {
  id: string;
  department_id: string;
  code: string;
  name: string;
  duration_years: number;
  created_at: string;
  updated_at: string;
  department?: Department;
}

export interface AcademicYear {
  id: string;
  label: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
  created_at: string;
  updated_at: string;
}

export interface Semester {
  id: string;
  course_id: string;
  academic_year_id: string;
  semester_number: number;
  name: string;
  start_date: string | null;
  end_date: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  course?: Course;
  academic_year?: AcademicYear;
}

export interface Division {
  id: string;
  semester_id: string;
  name: string;
  capacity: number;
  created_at: string;
  updated_at: string;
  semester?: Semester;
}

export interface Batch {
  id: string;
  division_id: string;
  name: string;
  capacity: number;
  created_at: string;
  updated_at: string;
  division?: Division;
}

export interface Teacher {
  id: string;
  profile_id: string;
  faculty_id: string;
  department_id: string;
  designation: string | null;
  approval_status: TeacherApprovalStatus;
  approved_by: string | null;
  approved_at: string | null;
  is_active: boolean;
  can_approve_leaves?: boolean;
  can_edit_within_window?: boolean;
  class_teacher_course_id?: string | null;
  class_teacher_year?: number | null;
  class_teacher_course?: Course | null;
  created_at: string;
  updated_at: string;
  profile?: Profile;
  department?: Department;
}

export interface TeacherInvitation {
  id: string;
  email: string;
  full_name: string;
  faculty_id: string;
  department_id: string;
  designation: string | null;
  invite_token: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expires_at: string;
  created_at: string;
  department?: Department;
}

export interface Student {
  id: string;
  profile_id: string | null;
  full_name: string;
  email: string;
  roll_number: string;
  prn_number: string;
  course_id: string;
  academic_year_id: string;
  semester_id: string;
  division_id: string;
  batch_id?: string | null;
  graduation_status?: 'enrolled' | 'graduated' | 'archived';
  verification_status: StudentVerificationStatus;
  is_active: boolean;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
  profile?: Profile;
  course?: Course;
  academic_year?: AcademicYear;
  semester?: Semester;
  division?: Division;
  batch?: Batch;
}

export interface Subject {
  id: string;
  department_id: string;
  course_id: string;
  semester_id: string;
  code: string;
  name: string;
  credits: number;
  lecture_type: LectureType;
  total_planned_lectures: number | null;
  created_by_teacher_id?: string | null;
  created_at: string;
  updated_at: string;
  department?: Department;
  course?: Course;
  semester?: Semester;
}

export interface TeacherSubjectAssignment {
  id: string;
  teacher_id: string;
  subject_id: string;
  division_id: string;
  academic_year_id: string;
  semester_id: string;
  created_at: string;
  updated_at: string;
  teacher?: Teacher;
  subject?: Subject;
  division?: Division;
  academic_year?: AcademicYear;
  semester?: Semester;
}

export interface StudentEnrollment {
  id: string;
  student_id: string;
  subject_id: string;
  division_id: string;
  academic_year_id: string;
  semester_id: string;
  status: 'active' | 'dropped';
  created_at: string;
  updated_at: string;
  student?: Student;
  subject?: Subject;
  division?: Division;
}

export interface TimeSlot {
  id: string;
  label: string;
  start_time: string;
  end_time: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface TimetableEntry {
  id: string;
  division_id: string;
  batch_id?: string | null;
  subject_id: string;
  teacher_id: string;
  substitute_teacher_id?: string | null;
  time_slot_id: string;
  day_of_week: number;
  room_number: string;
  lecture_type: LectureType;
  status: TimetableStatus;
  is_extra_lecture?: boolean;
  rescheduled_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  division?: Division;
  batch?: Batch;
  subject?: Subject;
  teacher?: Teacher;
  substitute_teacher?: Teacher;
  time_slot?: TimeSlot;
}

export interface AttendanceSession {
  id: string;
  teacher_id: string;
  subject_id: string;
  division_id: string;
  batch_id?: string | null;
  academic_year_id: string;
  semester_id: string;
  session_date: string;
  time_slot_id: string;
  lecture_type: LectureType;
  topic_covered: string | null;
  submission_status: 'submitted' | 'locked';
  submitted_at: string;
  last_edited_at?: string | null;
  created_at: string;
  updated_at: string;
  teacher?: Teacher;
  subject?: Subject;
  division?: Division;
  batch?: Batch;
  time_slot?: TimeSlot;
  academic_year?: AcademicYear;
  semester?: Semester;
}

export interface AttendanceRecord {
  id: string;
  session_id: string;
  student_id: string;
  status: AttendanceStatus;
  remarks: string | null;
  marked_at: string;
  updated_at: string;
  session?: AttendanceSession;
  student?: Student;
}

export interface AttendanceDraft {
  id: string;
  teacher_id: string;
  subject_id: string;
  division_id: string;
  batch_id?: string | null;
  academic_year_id: string;
  semester_id: string;
  session_date: string;
  time_slot_id: string;
  lecture_type: LectureType;
  topic_covered: string | null;
  draft_records: Record<string, AttendanceStatus>;
  updated_at: string;
  subject?: Subject;
  division?: Division;
  time_slot?: TimeSlot;
}

export interface AttendanceCorrection {
  id: string;
  record_id: string;
  session_id: string;
  student_id: string;
  teacher_id: string;
  requested_by: string;
  original_status: AttendanceStatus;
  updated_status: AttendanceStatus;
  reason: string;
  evidence_url?: string | null;
  approval_status: CorrectionApprovalStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
  updated_at: string;
  student?: Student;
  teacher?: Teacher;
  session?: AttendanceSession;
  requester?: Profile;
}

export interface LeaveApplication {
  id: string;
  student_id: string;
  leave_type: LeaveType;
  start_date: string;
  end_date: string;
  duration_days?: number;
  requires_hod_approval?: boolean;
  workflow_stage?: LeaveWorkflowStage;
  assigned_teacher_id?: string | null;
  reason: string;
  document_url: string | null;
  status: LeaveStatus;
  reviewed_by: string | null;
  reviewer_remarks: string | null;
  reviewed_at: string | null;
  teacher_reviewed_by?: string | null;
  teacher_remarks?: string | null;
  teacher_reviewed_at?: string | null;
  hod_reviewed_by?: string | null;
  hod_remarks?: string | null;
  hod_reviewed_at?: string | null;
  created_at: string;
  updated_at: string;
  student?: Student;
  assigned_teacher?: { id: string; faculty_id?: string; profile?: { full_name: string } | null } | null;
  teacher_reviewer?: { full_name: string } | null;
  hod_reviewer?: { full_name: string } | null;
}

export interface FineSlab {
  min_pct: number;
  max_pct: number;
  amount: number;
}

export interface FinePolicy {
  id: string;
  name: string;
  calculation_method: FineMethod;
  amount_per_unit: number;
  slabs: FineSlab[];
  max_fine_limit: number | null;
  grace_percentage: number;
  is_active: boolean;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FineAssessment {
  id: string;
  student_id: string;
  subject_id: string | null;
  policy_id: string | null;
  required_percentage: number;
  actual_percentage: number;
  shortage_lectures: number;
  estimated_amount: number;
  assessed_amount: number;
  waived_amount: number;
  paid_amount: number;
  status: FineAssessmentStatus;
  waiver_reason: string | null;
  dispute_reason: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
  student?: Student;
  subject?: Subject;
  policy?: FinePolicy;
}

export interface FinePayment {
  id: string;
  assessment_id: string;
  student_id: string;
  amount: number;
  payment_method: 'manual_cash' | 'manual_upi' | 'manual_bank' | 'waiver';
  receipt_number: string;
  recorded_by: string | null;
  notes: string | null;
  paid_at: string;
  student?: Student;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  target_scope: 'all' | 'students' | 'teachers' | 'department' | 'course' | 'semester' | 'division' | 'individual';
  target_department_id: string | null;
  target_course_id: string | null;
  target_semester_id: string | null;
  target_division_id: string | null;
  target_user_id: string | null;
  publish_at: string;
  expires_at: string | null;
  created_by: string | null;
  created_at: string;
}

export interface QrAttendanceToken {
  id: string;
  teacher_id: string;
  subject_id: string;
  division_id: string;
  batch_id: string | null;
  academic_year_id: string;
  semester_id: string;
  session_date: string;
  time_slot_id: string;
  lecture_type: LectureType;
  token_code: string;
  short_pin: string;
  expires_at: string;
  started_at?: string | null;
  ended_at?: string | null;
  is_active: boolean;
  finalized_session_id: string | null;
  session_mode?: 'legacy' | 'presence_guard';
  rotation_seconds?: number;
  campus_snapshot?: Record<string, unknown>;
  teacher_notes?: string | null;
  created_at: string;
  subject?: Subject;
  division?: Division;
  time_slot?: TimeSlot;
}

export interface QrCheckin {
  id: string;
  qr_token_id: string;
  student_id: string;
  checked_in_at: string;
  verification_status?: 'verified' | 'pending_teacher' | 'assisted_verified' | 'rejected';
  verification_method?: 'automatic' | 'teacher_assisted';
  failure_reason?: string | null;
  distance_meters?: number | null;
  accuracy_meters?: number | null;
  assisted_reason?: string | null;
  student?: Student;
}

export interface HodDepartmentLink {
  id: string;
  profile_id: string;
  department_id: string;
  created_at: string;
  profile?: Profile;
  department?: Department;
}

export interface ParentStudentLink {
  id: string;
  parent_profile_id: string;
  student_id: string;
  relationship: string;
  verification_status: 'pending' | 'verified' | 'revoked';
  created_at: string;
  parent?: Profile;
  student?: Student;
}

export interface LoginHistoryItem {
  id: string;
  user_id: string;
  email: string;
  event_type: 'login' | 'logout' | 'password_reset' | 'mfa_verified';
  user_agent: string | null;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  user_id: string;
  title: string;
  message: string;
  category: 'attendance' | 'shortage' | 'correction' | 'timetable' | 'approval' | 'system';
  link: string | null;
  is_read: boolean;
  created_at: string;
}

export interface ActivityLog {
  id: string;
  actor_id: string | null;
  actor_role: UserRole | 'system';
  action: string;
  entity_type: string;
  entity_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  actor?: Profile;
}

export interface InstitutionSettings {
  id: string;
  institution_name: string;
  institution_code: string;
  logo_url?: string | null;
  min_attendance_percentage: number;
  min_subject_attendance_percentage?: number;
  min_theory_percentage?: number;
  min_practical_percentage?: number;
  warning_threshold_percentage: number;
  grace_attendance_percentage?: number;
  attendance_edit_window_minutes?: number;
  attendance_lock_hours?: number;
  late_policy: LatePolicy;
  approved_leave_policy?: ApprovedLeavePolicy;
  working_days?: number[];
  default_lecture_duration_minutes?: number;
  date_format?: string;
  report_header_text?: string | null;
  report_footer_text?: string | null;
  enable_parent_portal?: boolean;
  enable_hod_portal?: boolean;
  enable_qr_attendance?: boolean;
  enable_fine_module?: boolean;
  require_correction_approval: boolean;
  allow_student_self_registration: boolean;
  require_admin_mfa?: boolean;
  require_teacher_mfa?: boolean;
  require_login_email_verification_policy?: 'off' | 'new_device' | 'every_login';
  password_min_length?: number;
  enable_turnstile?: boolean;
  data_retention_days?: number;
  daily_email_budget?: number;
  auth_session_idle_minutes?: number;
  auth_session_max_hours?: number;
  student_trusted_device_days?: number;
  enable_presence_guard?: boolean;
  campus_name?: string;
  campus_latitude?: number | null;
  campus_longitude?: number | null;
  campus_radius_meters?: number;
  geofencing_enabled?: boolean;
  max_location_accuracy_meters?: number;
  approved_attendance_devices_limit?: number;
  live_attendance_session_minutes?: number;
  timezone: string;
  updated_at: string;
}

export interface AcademicCalendarEvent {
  id: string;
  academic_year_id: string;
  event_date: string;
  title: string;
  event_type: 'holiday' | 'exam' | 'working_day' | 'event';
  affects_attendance: boolean;
  created_at: string;
}

export interface StudentSubjectStat {
  subject_id: string;
  subject_code: string;
  subject_name: string;
  teacher_name: string;
  total_conducted: number;
  present_count: number;
  absent_count: number;
  late_count: number;
  approved_leave_count?: number;
  effective_attended: number;
  percentage: number;
  total_planned_lectures: number | null;
}

export interface ProfileChangeRequest {
  id: string;
  user_id: string;
  student_id: string | null;
  requested_changes: Record<string, string>;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

export interface BackupLog {
  id: string;
  triggered_by: string | null;
  backup_type: 'manual_json' | 'scheduled' | 'archive';
  record_summary: Record<string, number>;
  created_at: string;
}

export type RegistrationApplicationStatus =
  | 'pending_email_verification'
  | 'pending_password_setup'
  | 'pending_admin_approval'
  | 'approved'
  | 'rejected'
  | 'suspended';

export interface StudentRegistrationApplication {
  id: string;
  user_id: string;
  full_name: string;
  institutional_email: string;
  roll_number: string;
  prn_number: string;
  course_id: string;
  academic_year_id: string;
  semester_id: string;
  division_id: string;
  status: RegistrationApplicationStatus;
  email_verified_at: string | null;
  password_set_at: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  rejection_reason: string | null;
  info_request_note: string | null;
  enrollment_match_status: 'unverified' | 'matched' | 'new_record' | 'duplicate_prn' | 'duplicate_roll';
  matched_student_id: string | null;
  created_at: string;
  updated_at: string;
  course?: { name: string; code: string } | null;
  academic_year?: { label: string } | null;
  semester?: { name: string; semester_number: number } | null;
  division?: { name: string } | null;
}

export interface SecurityAuditLog {
  id: string;
  actor_id: string | null;
  actor_email: string | null;
  actor_role: string | null;
  event_type: string;
  severity: 'info' | 'warning' | 'high' | 'critical';
  target_user_id: string | null;
  target_resource: string | null;
  ip_hash: string | null;
  user_agent: string | null;
  aal_level: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface EmailDeliveryLog {
  id: string;
  recipient_email: string;
  template_key: string;
  subject: string;
  status:
    | 'queued'
    | 'accepted'
    | 'sent'
    | 'delivered'
    | 'failed'
    | 'bounced'
    | 'suppressed_rate_limit'
    | 'suppressed_dedup'
    | 'unconfigured';
  provider: string;
  provider_message_id: string | null;
  error_message: string | null;
  attempts: number;
  created_at: string;
}

export interface TrustedDevice {
  id: string;
  user_id: string;
  device_hash: string;
  device_label: string | null;
  first_seen_at: string;
  last_seen_at: string;
  is_trusted: boolean;
}
