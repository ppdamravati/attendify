import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from '../components/routes/ProtectedRoute';
import { BrandedLoader } from '../components/ui/BrandLogo';
import { ForbiddenPage, NotFoundPage } from '../components/ui/ErrorPages';

// Route-level code splitting for fast mobile loads
const LandingPage = lazy(() => import('../pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const LoginPage = lazy(() => import('../pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })));
const StudentRegisterPage = lazy(() => import('../pages/auth/StudentRegisterPage').then((m) => ({ default: m.StudentRegisterPage })));
const TeacherInvitePage = lazy(() => import('../pages/auth/TeacherInvitePage').then((m) => ({ default: m.TeacherInvitePage })));
const AccountPendingPage = lazy(() => import('../pages/auth/AccountStatusPages').then((m) => ({ default: m.AccountPendingPage })));
const AccountRestrictedPage = lazy(() => import('../pages/auth/AccountStatusPages').then((m) => ({ default: m.AccountRestrictedPage })));
const ForgotPasswordPage = lazy(() => import('../pages/auth/PasswordPages').then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('../pages/auth/PasswordPages').then((m) => ({ default: m.ResetPasswordPage })));

const PrivacyPage = lazy(() => import('../pages/InfoPages').then((m) => ({ default: m.PrivacyPage })));
const TermsPage = lazy(() => import('../pages/InfoPages').then((m) => ({ default: m.TermsPage })));
const HelpCenterPage = lazy(() => import('../pages/InfoPages').then((m) => ({ default: m.HelpCenterPage })));
const ContactPage = lazy(() => import('../pages/InfoPages').then((m) => ({ default: m.ContactPage })));

const TeacherOverviewPage = lazy(() => import('../pages/teacher/TeacherOverviewPage').then((m) => ({ default: m.TeacherOverviewPage })));
const TakeAttendancePage = lazy(() => import('../pages/teacher/TakeAttendancePage').then((m) => ({ default: m.TakeAttendancePage })));
const TeacherSubjectsPage = lazy(() => import('../pages/teacher/TeacherModulesPage').then((m) => ({ default: m.TeacherSubjectsPage })));
const TeacherClassesPage = lazy(() => import('../pages/teacher/TeacherModulesPage').then((m) => ({ default: m.TeacherClassesPage })));
const TeacherHistoryPage = lazy(() => import('../pages/teacher/TeacherModulesPage').then((m) => ({ default: m.TeacherHistoryPage })));
const TeacherCorrectionsPage = lazy(() => import('../pages/teacher/TeacherModulesPage').then((m) => ({ default: m.TeacherCorrectionsPage })));
const TeacherAnalyticsPage = lazy(() => import('../pages/teacher/TeacherEnterprisePages').then((m) => ({ default: m.TeacherAnalyticsPage })));
const TeacherLeavesPage = lazy(() => import('../pages/teacher/TeacherEnterprisePages').then((m) => ({ default: m.TeacherLeavesPage })));
const TeacherQrAttendancePage = lazy(() => import('../pages/teacher/TeacherEnterprisePages').then((m) => ({ default: m.TeacherQrAttendancePage })));

const StudentOverviewPage = lazy(() => import('../pages/student/StudentOverviewPage').then((m) => ({ default: m.StudentOverviewPage })));
const StudentSubjectsPage = lazy(() => import('../pages/student/StudentSubjectsPage').then((m) => ({ default: m.StudentSubjectsPage })));
const StudentSubjectDetailPage = lazy(() => import('../pages/student/StudentSubjectsPage').then((m) => ({ default: m.StudentSubjectDetailPage })));
const StudentHistoryPage = lazy(() => import('../pages/student/StudentHistoryPage').then((m) => ({ default: m.StudentHistoryPage })));
const StudentCorrectionsPage = lazy(() => import('../pages/student/StudentHistoryPage').then((m) => ({ default: m.StudentCorrectionsPage })));
const StudentCalculatorPage = lazy(() => import('../pages/student/StudentCalculatorPage').then((m) => ({ default: m.StudentCalculatorPage })));
const StudentRecoveryPlannerPage = lazy(() => import('../pages/student/StudentRecoveryPlannerPage').then((m) => ({ default: m.StudentRecoveryPlannerPage })));
const StudentFinesPage = lazy(() => import('../pages/student/StudentFinesPage').then((m) => ({ default: m.StudentFinesPage })));
const StudentLeavesPage = lazy(() => import('../pages/student/StudentLeavesPage').then((m) => ({ default: m.StudentLeavesPage })));
const StudentEligibilityPage = lazy(() => import('../pages/student/StudentEligibilityAndQrPage').then((m) => ({ default: m.StudentEligibilityPage })));
const StudentQrCheckinPage = lazy(() => import('../pages/student/StudentEligibilityAndQrPage').then((m) => ({ default: m.StudentQrCheckinPage })));

const AdminOverviewPage = lazy(() => import('../pages/admin/AdminOverviewPage').then((m) => ({ default: m.AdminOverviewPage })));
const AdminSecurityCenterPage = lazy(() => import('../pages/admin/AdminSecurityCenterPage').then((m) => ({ default: m.AdminSecurityCenterPage })));
const AdminSystemHealthPage = lazy(() => import('../pages/admin/AdminSystemHealthPage').then((m) => ({ default: m.AdminSystemHealthPage })));
const AdminEmailCenterPage = lazy(() => import('../pages/admin/AdminEmailCenterPage').then((m) => ({ default: m.AdminEmailCenterPage })));
const AdminPendingRegistrationsPage = lazy(() => import('../pages/admin/AdminPendingRegistrationsPage').then((m) => ({ default: m.AdminPendingRegistrationsPage })));
const AdminStudentsPage = lazy(() => import('../pages/admin/AdminStudentsPage').then((m) => ({ default: m.AdminStudentsPage })));
const AdminTeachersPage = lazy(() => import('../pages/admin/AdminTeachersPage').then((m) => ({ default: m.AdminTeachersPage })));
const AdminDepartmentsPage = lazy(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminDepartmentsPage })));
const AdminCoursesPage = lazy(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminCoursesPage })));
const AdminAcademicYearsPage = lazy(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminAcademicYearsPage })));
const AdminSemestersPage = lazy(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminSemestersPage })));
const AdminDivisionsPage = lazy(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminDivisionsPage })));
const AdminSubjectsPage = lazy(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminSubjectsPage })));
const AdminTimeSlotsPage = lazy(() => import('../pages/admin/AdminStructurePages').then((m) => ({ default: m.AdminTimeSlotsPage })));
const AdminAllocationsPage = lazy(() => import('../pages/admin/AdminAllocationsPage').then((m) => ({ default: m.AdminAllocationsPage })));
const AdminCalendarPage = lazy(() => import('../pages/admin/AdminCalendarPage').then((m) => ({ default: m.AdminCalendarPage })));
const AdminCorrectionsPage = lazy(() => import('../pages/admin/AdminSettingsAndLogsPage').then((m) => ({ default: m.AdminCorrectionsPage })));
const AdminLogsPage = lazy(() => import('../pages/admin/AdminSettingsAndLogsPage').then((m) => ({ default: m.AdminLogsPage })));
const AdminSettingsPage = lazy(() => import('../pages/admin/AdminSettingsAndLogsPage').then((m) => ({ default: m.AdminSettingsPage })));
const AdminFinesPage = lazy(() => import('../pages/admin/AdminEnterprisePages').then((m) => ({ default: m.AdminFinesPage })));
const AdminAnnouncementsPage = lazy(() => import('../pages/admin/AdminEnterprisePages').then((m) => ({ default: m.AdminAnnouncementsPage })));
const AdminBackupsPage = lazy(() => import('../pages/admin/AdminEnterprisePages').then((m) => ({ default: m.AdminBackupsPage })));
const AdminLeavesPage = lazy(() => import('../pages/admin/AdminEnterprisePages').then((m) => ({ default: m.AdminLeavesPage })));
const AdminPortalsPage = lazy(() => import('../pages/admin/AdminEnterprisePages').then((m) => ({ default: m.AdminPortalsPage })));

const HodDashboardPage = lazy(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.HodDashboardPage })));
const HodReviewsPage = lazy(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.HodReviewsPage })));
const HodReportsPage = lazy(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.HodReportsPage })));
const HodAnnouncementsPage = lazy(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.HodAnnouncementsPage })));
const ParentDashboardPage = lazy(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.ParentDashboardPage })));
const ParentFinesLeavesPage = lazy(() => import('../pages/portals/HodAndParentPages').then((m) => ({ default: m.ParentFinesLeavesPage })));

const TimetableView = lazy(() => import('../components/shared/TimetableView').then((m) => ({ default: m.TimetableView })));
const NotificationsView = lazy(() => import('../components/shared/NotificationsView').then((m) => ({ default: m.NotificationsView })));
const ReportsView = lazy(() => import('../components/shared/ReportsView').then((m) => ({ default: m.ReportsView })));
const ProfileView = lazy(() => import('../components/shared/ProfileSettingsView').then((m) => ({ default: m.ProfileView })));
const AccountSettingsView = lazy(() => import('../components/shared/ProfileSettingsView').then((m) => ({ default: m.AccountSettingsView })));

export function AppRoutes() {
  return (
    <Suspense fallback={<BrandedLoader />}>
      <Routes>
        {/* Public Pages */}
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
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
          <Route path="/admin/system-health" element={<AdminSystemHealthPage />} />
          <Route path="/admin/security-center" element={<AdminSecurityCenterPage />} />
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
