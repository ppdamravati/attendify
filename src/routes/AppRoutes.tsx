import { Suspense, lazy, type ComponentType } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from '../components/routes/ProtectedRoute';
import { BrandedLoader } from '../components/ui/BrandLogo';
import { ForbiddenPage, NotFoundPage } from '../components/ui/ErrorPages';
import { CHUNK_RELOAD_GUARD_KEY, clearCachesAndReloadApp, isChunkLoadFailure } from '../utils/security';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (typeof window !== 'undefined' && isChunkLoadFailure(msg) && !sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)) {
        sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, '1');
        clearCachesAndReloadApp();
        return await new Promise<{ default: T }>((_, reject) => {
          window.setTimeout(() => reject(err), 4000);
        });
      }
      throw err;
    }
  });
}

// Route-level code splitting for fast mobile loads
const LandingPage = lazyWithRetry(() => import('../pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const LoginPage = lazyWithRetry(() => import('../pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })));
const NativeBridgePage = lazyWithRetry(() => import('../pages/auth/NativeBridgePage').then((m) => ({ default: m.NativeBridgePage })));
const StudentRegisterPage = lazyWithRetry(() => import('../pages/auth/StudentRegisterPage').then((m) => ({ default: m.StudentRegisterPage })));
const TeacherInvitePage = lazyWithRetry(() => import('../pages/auth/TeacherInvitePage').then((m) => ({ default: m.TeacherInvitePage })));
const AccountPendingPage = lazyWithRetry(() => import('../pages/auth/AccountStatusPages').then((m) => ({ default: m.AccountPendingPage })));
const AccountRestrictedPage = lazyWithRetry(() => import('../pages/auth/AccountStatusPages').then((m) => ({ default: m.AccountRestrictedPage })));
const ForgotPasswordPage = lazyWithRetry(() => import('../pages/auth/PasswordPages').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazyWithRetry(() => import('../pages/auth/PasswordPages').then((m) => ({ default: m.ResetPasswordPage })));

const PrivacyPage = lazyWithRetry(() => import('../pages/InfoPages').then((m) => ({ default: m.PrivacyPage })));
const TermsPage = lazyWithRetry(() => import('../pages/InfoPages').then((m) => ({ default: m.TermsPage })));
const HelpCenterPage = lazyWithRetry(() => import('../pages/InfoPages').then((m) => ({ default: m.HelpCenterPage })));
const ContactPage = lazyWithRetry(() => import('../pages/InfoPages').then((m) => ({ default: m.ContactPage })));

const TeacherOverviewPage = lazyWithRetry(() => import('../pages/teacher/TeacherOverviewPage').then((m) => ({ default: m.TeacherOverviewPage })));
const TakeAttendancePage = lazyWithRetry(() => import('../pages/teacher/TakeAttendancePage').then((m) => ({ default: m.TakeAttendancePage })));
const TeacherSubjectsPage = lazyWithRetry(() => import('../pages/teacher/TeacherModulesPage').then((m) => ({ default: m.TeacherSubjectsPage })));
const TeacherClassesPage = lazyWithRetry(() => import('../pages/teacher/TeacherModulesPage').then((m) => ({ default: m.TeacherClassesPage })));
const TeacherHistoryPage = lazyWithRetry(() => import('../pages/teacher/TeacherModulesPage').then((m) => ({ default: m.TeacherHistoryPage })));
const TeacherCorrectionsPage = lazyWithRetry(() => import('../pages/teacher/TeacherModulesPage').then((m) => ({ default: m.TeacherCorrectionsPage })));
const TeacherAnalyticsPage = lazyWithRetry(() => import('../pages/teacher/TeacherEnterprisePages').then((m) => ({ default: m.TeacherAnalyticsPage })));
const TeacherLeavesPage = lazyWithRetry(() => import('../pages/teacher/TeacherEnterprisePages').then((m) => ({ default: m.TeacherLeavesPage })));
const TeacherQrAttendancePage = lazyWithRetry(() => import('../pages/teacher/TeacherEnterprisePages').then((m) => ({ default: m.TeacherQrAttendancePage })));

const StudentOverviewPage = lazyWithRetry(() => import('../pages/student/StudentOverviewPage').then((m) => ({ default: m.StudentOverviewPage })));
const StudentSubjectsPage = lazyWithRetry(() => import('../pages/student/StudentSubjectsPage').then((m) => ({ default: m.StudentSubjectsPage })));
const StudentSubjectDetailPage = lazyWithRetry(() => import('../pages/student/StudentSubjectsPage').then((m) => ({ default: m.StudentSubjectDetailPage })));
const StudentHistoryPage = lazyWithRetry(() => import('../pages/student/StudentHistoryPage').then((m) => ({ default: m.StudentHistoryPage })));
const StudentCorrectionsPage = lazyWithRetry(() => import('../pages/student/StudentHistoryPage').then((m) => ({ default: m.StudentCorrectionsPage })));
const StudentCalculatorPage = lazyWithRetry(() => import('../pages/student/StudentCalculatorPage').then((m) => ({ default: m.StudentCalculatorPage })));
const StudentRecoveryPlannerPage = lazyWithRetry(() => import('../pages/student/StudentRecoveryPlannerPage').then((m) => ({ default: m.StudentRecoveryPlannerPage })));
const StudentFinesPage = lazyWithRetry(() => import('../pages/student/StudentFinesPage').then((m) => ({ default: m.StudentFinesPage })));
const StudentLeavesPage = lazyWithRetry(() => import('../pages/student/StudentLeavesPage').then((m) => ({ default: m.StudentLeavesPage })));
const StudentEligibilityPage = lazyWithRetry(() => import('../pages/student/StudentEligibilityAndQrPage').then((m) => ({ default: m.StudentEligibilityPage })));
const StudentQrCheckinPage = lazyWithRetry(() => import('../pages/student/StudentEligibilityAndQrPage').then((m) => ({ default: m.StudentQrCheckinPage })));

const AdminOverviewPage = lazyWithRetry(() => import('../pages/admin/AdminOverviewPage').then((m) => ({ default: m.AdminOverviewPage })));
const AdminLiveActivityPage = lazyWithRetry(() => import('../pages/admin/AdminLiveActivityPage').then((m) => ({ default: m.AdminLiveActivityPage })));
const AdminSecurityCenterPage = lazyWithRetry(() => import('../pages/admin/AdminSecurityCenterPage').then((m) => ({ default: m.AdminSecurityCenterPage })));
const AdminAndroidReleasesPage = lazyWithRetry(() => import('../pages/admin/AdminAndroidReleasesPage').then((m) => ({ default: m.AdminAndroidReleasesPage })));
const AdminSystemHealthPage = lazyWithRetry(() => import('../pages/admin/AdminSystemHealthPage').then((m) => ({ default: m.AdminSystemHealthPage })));
const AdminEmailCenterPage = lazyWithRetry(() => import('../pages/admin/AdminEmailCenterPage').then((m) => ({ default: m.AdminEmailCenterPage })));
const AdminPendingRegistrationsPage = lazyWithRetry(() => import('../pages/admin/AdminPendingRegistrationsPage').then((m) => ({ default: m.AdminPendingRegistrationsPage })));
const AdminStudentsPage = lazyWithRetry(() => import('../pages/admin/AdminStudentsPage').then((m) => ({ default: m.AdminStudentsPage })));
const AdminTeachersPage = lazyWithRetry(() => import('../pages/admin/AdminTeachersPage').then((m) => ({ default: m.AdminTeachersPage })));
const AdminDepartmentsPage = lazyWithRetry(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminDepartmentsPage })));
const AdminCoursesPage = lazyWithRetry(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminCoursesPage })));
const AdminAcademicYearsPage = lazyWithRetry(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminAcademicYearsPage })));
const AdminSemestersPage = lazyWithRetry(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminSemestersPage })));
const AdminDivisionsPage = lazyWithRetry(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminDivisionsPage })));
const AdminSubjectsPage = lazyWithRetry(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminSubjectsPage })));
const AdminTimeSlotsPage = lazyWithRetry(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminTimeSlotsPage })));
const AdminAllocationsPage = lazyWithRetry(() => import('../pages/admin/AdminAllocationsPage').then((m) => ({ default: m.AdminAllocationsPage })));
const AdminCalendarPage = lazyWithRetry(() => import('../pages/admin/AdminCalendarPage').then((m) => ({ default: m.AdminCalendarPage })));
const AdminCorrectionsPage = lazyWithRetry(() => import('../pages/admin/AdminSettingsAndLogsPage').then((m) => ({ default: m.AdminCorrectionsPage })));
const AdminLogsPage = lazyWithRetry(() => import('../pages/admin/AdminSettingsAndLogsPage').then((m) => ({ default: m.AdminLogsPage })));
const AdminSettingsPage = lazyWithRetry(() => import('../pages/admin/AdminSettingsAndLogsPage').then((m) => ({ default: m.AdminSettingsPage })));
const AdminFinesPage = lazyWithRetry(() => import('../pages/admin/AdminEnterprisePages').then((m) => ({ default: m.AdminFinesPage })));
const AdminAnnouncementsPage = lazyWithRetry(() => import('../pages/admin/AdminEnterprisePages').then((m) => ({ default: m.AdminAnnouncementsPage })));
const AdminBackupsPage = lazyWithRetry(() => import('../pages/admin/AdminEnterprisePages').then((m) => ({ default: m.AdminBackupsPage })));
const AdminLeavesPage = lazyWithRetry(() => import('../pages/admin/AdminEnterprisePages').then((m) => ({ default: m.AdminLeavesPage })));
const AdminPortalsPage = lazyWithRetry(() => import('../pages/admin/AdminEnterprisePages').then((m) => ({ default: m.AdminPortalsPage })));

const HodDashboardPage = lazyWithRetry(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.HodDashboardPage })));
const HodReviewsPage = lazyWithRetry(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.HodReviewsPage })));
const HodReportsPage = lazyWithRetry(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.HodReportsPage })));
const HodAnnouncementsPage = lazyWithRetry(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.HodAnnouncementsPage })));
const ParentDashboardPage = lazyWithRetry(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.ParentDashboardPage })));
const ParentFinesLeavesPage = lazyWithRetry(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.ParentFinesLeavesPage })));

const TimetableView = lazyWithRetry(() => import('../components/shared/TimetableView').then((m) => ({ default: m.TimetableView })));
const NotificationsView = lazyWithRetry(() => import('../components/shared/NotificationsView').then((m) => ({ default: m.NotificationsView })));
const ReportsView = lazyWithRetry(() => import('../components/shared/ReportsView').then((m) => ({ default: m.ReportsView })));
const ProfileView = lazyWithRetry(() => import('../components/shared/ProfileSettingsView').then((m) => ({ default: m.ProfileView })));
const AccountSettingsView = lazyWithRetry(() => import('../components/shared/ProfileSettingsView').then((m) => ({ default: m.AccountSettingsView })));

export function AppRoutes() {
  return (
    <Suspense fallback={<BrandedLoader />}>
      <Routes>
        {/* Public Pages */}
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/auth/native-bridge" element={<NativeBridgePage />} />
        {/* Legacy login URLs redirect silently to universal login */}
        <Route path="/login/student" element={<Navigate to="/login" replace />} />
        <Route path="/login/teacher" element={<Navigate to="/login" replace />} />
        <Route path="/login/admin" element={<Navigate to="/login" replace />} />

        {/* Student-only Public Registration + Controlled Teacher Invite */}
        <Route path="/register" element={<StudentRegisterPage />} />
        <Route path="/register/student" element={<StudentRegisterPage />} />
        <Route path="/invite/teacher" element={<TeacherInvitePage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/account/pending" element={<AccountPendingPage />} />
        <Route path="/account/restricted" element={<AccountRestrictedPage />} />

        {/* Info Pages */}
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/help" element={<HelpCenterPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/403" element={<ForbiddenPage />} />

        {/* Teacher Routes (Persistent DashboardLayout across tab switches) */}
        <Route path="/teacher" element={<Navigate to="/teacher/dashboard" replace />} />
        <Route element={<ProtectedRoute allowedRoles={['teacher']} />}>
          <Route path="/teacher/dashboard" element={<TeacherOverviewPage />} />
          <Route path="/teacher/take-attendance" element={<TakeAttendancePage />} />
          <Route path="/teacher/qr-attendance" element={<TeacherQrAttendancePage />} />
          <Route path="/teacher/analytics" element={<TeacherAnalyticsPage />} />
          <Route path="/teacher/subjects" element={<TeacherSubjectsPage />} />
          <Route path="/teacher/classes" element={<TeacherClassesPage />} />
          <Route path="/teacher/timetable" element={<TimetableView role="teacher" />} />
          <Route path="/teacher/history" element={<TeacherHistoryPage />} />
          <Route path="/teacher/leaves" element={<TeacherLeavesPage />} />
          <Route path="/teacher/reports" element={<ReportsView role="teacher" />} />
          <Route path="/teacher/corrections" element={<TeacherCorrectionsPage />} />
          <Route path="/teacher/notifications" element={<NotificationsView />} />
          <Route path="/teacher/profile" element={<ProfileView />} />
          <Route path="/teacher/settings" element={<AccountSettingsView />} />
        </Route>

        {/* Student Routes (Persistent DashboardLayout across tab switches) */}
        <Route path="/student" element={<Navigate to="/student/dashboard" replace />} />
        <Route element={<ProtectedRoute allowedRoles={['student']} />}>
          <Route path="/student/dashboard" element={<StudentOverviewPage />} />
          <Route path="/student/attendance" element={<StudentOverviewPage />} />
          <Route path="/student/subjects" element={<StudentSubjectsPage />} />
          <Route path="/student/subjects/:subjectId" element={<StudentSubjectDetailPage />} />
          <Route path="/student/history" element={<StudentHistoryPage />} />
          <Route path="/student/timetable" element={<TimetableView role="student" />} />
          <Route path="/student/calculator" element={<StudentCalculatorPage />} />
          <Route path="/student/recovery" element={<StudentRecoveryPlannerPage />} />
          <Route path="/student/eligibility" element={<StudentEligibilityPage />} />
          <Route path="/student/fines" element={<StudentFinesPage />} />
          <Route path="/student/leaves" element={<StudentLeavesPage />} />
          <Route path="/student/qr-checkin" element={<StudentQrCheckinPage />} />
          <Route path="/student/corrections" element={<StudentCorrectionsPage />} />
          <Route path="/student/notifications" element={<NotificationsView />} />
          <Route path="/student/profile" element={<ProfileView />} />
          <Route path="/student/settings" element={<AccountSettingsView />} />
        </Route>

        {/* Admin Routes (Persistent DashboardLayout across tab switches) */}
        <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
        <Route element={<ProtectedRoute allowedRoles={['admin']} />}>
          <Route path="/admin/dashboard" element={<AdminOverviewPage />} />
          <Route path="/admin/live-activity" element={<AdminLiveActivityPage />} />
          <Route path="/admin/system-health" element={<AdminSystemHealthPage />} />
          <Route path="/admin/security-center" element={<AdminSecurityCenterPage />} />
          <Route path="/admin/releases" element={<AdminAndroidReleasesPage />} />
          <Route path="/admin/email-center" element={<AdminEmailCenterPage />} />
          <Route path="/admin/registrations" element={<AdminPendingRegistrationsPage />} />
          <Route path="/admin/students" element={<AdminStudentsPage />} />
          <Route path="/admin/teachers" element={<AdminTeachersPage />} />
          <Route path="/admin/departments" element={<AdminDepartmentsPage />} />
          <Route path="/admin/courses" element={<AdminCoursesPage />} />
          <Route path="/admin/academic-years" element={<AdminAcademicYearsPage />} />
          <Route path="/admin/semesters" element={<AdminSemestersPage />} />
          <Route path="/admin/divisions" element={<AdminDivisionsPage />} />
          <Route path="/admin/subjects" element={<AdminSubjectsPage />} />
          <Route path="/admin/allocations" element={<AdminAllocationsPage />} />
          <Route path="/admin/time-slots" element={<AdminTimeSlotsPage />} />
          <Route path="/admin/timetable" element={<TimetableView role="admin" />} />
          <Route path="/admin/calendar" element={<AdminCalendarPage />} />
          <Route path="/admin/fines" element={<AdminFinesPage />} />
          <Route path="/admin/leaves" element={<AdminLeavesPage />} />
          <Route path="/admin/announcements" element={<AdminAnnouncementsPage />} />
          <Route path="/admin/portals" element={<AdminPortalsPage />} />
          <Route path="/admin/backups" element={<AdminBackupsPage />} />
          <Route path="/admin/reports" element={<ReportsView role="admin" />} />
          <Route path="/admin/corrections" element={<AdminCorrectionsPage />} />
          <Route path="/admin/logs" element={<AdminLogsPage />} />
          <Route path="/admin/settings" element={<AdminSettingsPage />} />
        </Route>

        {/* HOD & Department Coordinator Routes */}
        <Route path="/hod" element={<Navigate to="/hod/dashboard" replace />} />
        <Route element={<ProtectedRoute allowedRoles={['hod']} />}>
          <Route path="/hod/dashboard" element={<HodDashboardPage />} />
          <Route path="/hod/reviews" element={<HodReviewsPage />} />
          <Route path="/hod/reports" element={<HodReportsPage />} />
          <Route path="/hod/announcements" element={<HodAnnouncementsPage />} />
          <Route path="/hod/notifications" element={<NotificationsView />} />
          <Route path="/hod/profile" element={<ProfileView />} />
          <Route path="/hod/settings" element={<AccountSettingsView />} />
        </Route>

        {/* Parent / Guardian Routes */}
        <Route path="/parent" element={<Navigate to="/parent/dashboard" replace />} />
        <Route element={<ProtectedRoute allowedRoles={['parent']} />}>
          <Route path="/parent/dashboard" element={<ParentDashboardPage />} />
          <Route path="/parent/fines-leaves" element={<ParentFinesLeavesPage />} />
          <Route path="/parent/notifications" element={<NotificationsView />} />
          <Route path="/parent/profile" element={<ProfileView />} />
          <Route path="/parent/settings" element={<AccountSettingsView />} />
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
