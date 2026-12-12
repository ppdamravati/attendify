export type UserRole = 'admin' | 'teacher' | 'student';
export type AccountStatus = 'active' | 'inactive' | 'suspended';
export type TeacherApprovalStatus = 'pending' | 'approved' | 'rejected';
export type StudentVerificationStatus = 'pending' | 'verified' | 'rejected';
export type AttendanceStatus = 'present' | 'absent' | 'late' | 'approved_leave';
export type LectureType = 'Theory' | 'Practical' | 'Tutorial';
export type TimetableStatus = 'scheduled' | 'cancelled' | 'rescheduled';
export type CorrectionApprovalStatus = 'pending' | 'under_review' | 'approved' | 'rejected';
export type LatePolicy = 'count_as_present' | 'count_as_half' | 'count_as_absent';
export type ApprovedLeavePolicy = 'count_as_present' | 'exclude_from_total';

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
  subject_id: string;
  teacher_id: string;
  time_slot_id: string;
  day_of_week: number;
  room_number: string;
  lecture_type: LectureType;
  status: TimetableStatus;
  rescheduled_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  division?: Division;
  subject?: Subject;
  teacher?: Teacher;
  time_slot?: TimeSlot;
}

export interface AttendanceSession {
  id: string;
  teacher_id: string;
  subject_id: string;
  division_id: string;
  academic_year_id: string;
  semester_id: string;
  session_date: string;
  time_slot_id: string;
  lecture_type: LectureType;
  topic_covered: string | null;
  submission_status: 'submitted' | 'locked';
  submitted_at: string;
  created_at: string;
  updated_at: string;
  teacher?: Teacher;
  subject?: Subject;
  division?: Division;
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
  warning_threshold_percentage: number;
  late_policy: LatePolicy;
  approved_leave_policy?: ApprovedLeavePolicy;
  working_days?: number[];
  default_lecture_duration_minutes?: number;
  report_footer_text?: string | null;
  require_correction_approval: boolean;
  allow_student_self_registration: boolean;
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
