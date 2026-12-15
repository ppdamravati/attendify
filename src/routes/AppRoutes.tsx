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

        {/* Teacher Routes */}
        <Route path="/teacher" element={<Navigate to="/teacher/dashboard" replace />} />
        <Route path="/teacher/dashboard" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherOverviewPage /></ProtectedRoute>} />
        <Route path="/teacher/take-attendance" element={<ProtectedRoute allowedRoles={['teacher']}><TakeAttendancePage /></ProtectedRoute>} />
        <Route path="/teacher/qr-attendance" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherQrAttendancePage /></ProtectedRoute>} />
        <Route path="/teacher/analytics" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherAnalyticsPage /></ProtectedRoute>} />
        <Route path="/teacher/subjects" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherSubjectsPage /></ProtectedRoute>} />
        <Route path="/teacher/classes" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherClassesPage /></ProtectedRoute>} />
        <Route path="/teacher/timetable" element={<ProtectedRoute allowedRoles={['teacher']}><TimetableView role="teacher" /></ProtectedRoute>} />
        <Route path="/teacher/history" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherHistoryPage /></ProtectedRoute>} />
        <Route path="/teacher/leaves" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherLeavesPage /></ProtectedRoute>} />
        <Route path="/teacher/reports" element={<ProtectedRoute allowedRoles={['teacher']}><ReportsView role="teacher" /></ProtectedRoute>} />
        <Route path="/teacher/corrections" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherCorrectionsPage /></ProtectedRoute>} />
        <Route path="/teacher/notifications" element={<ProtectedRoute allowedRoles={['teacher']}><NotificationsView /></ProtectedRoute>} />
        <Route path="/teacher/profile" element={<ProtectedRoute allowedRoles={['teacher']}><ProfileView /></ProtectedRoute>} />
        <Route path="/teacher/settings" element={<ProtectedRoute allowedRoles={['teacher']}><AccountSettingsView /></ProtectedRoute>} />

        {/* Student Routes */}
        <Route path="/student" element={<Navigate to="/student/dashboard" replace />} />
        <Route path="/student/dashboard" element={<ProtectedRoute allowedRoles={['student']}><StudentOverviewPage /></ProtectedRoute>} />
        <Route path="/student/attendance" element={<ProtectedRoute allowedRoles={['student']}><StudentOverviewPage /></ProtectedRoute>} />
        <Route path="/student/subjects" element={<ProtectedRoute allowedRoles={['student']}><StudentSubjectsPage /></ProtectedRoute>} />
        <Route path="/student/subjects/:subjectId" element={<ProtectedRoute allowedRoles={['student']}><StudentSubjectDetailPage /></ProtectedRoute>} />
        <Route path="/student/history" element={<ProtectedRoute allowedRoles={['student']}><StudentHistoryPage /></ProtectedRoute>} />
        <Route path="/student/timetable" element={<ProtectedRoute allowedRoles={['student']}><TimetableView role="student" /></ProtectedRoute>} />
        <Route path="/student/calculator" element={<ProtectedRoute allowedRoles={['student']}><StudentCalculatorPage /></ProtectedRoute>} />
        <Route path="/student/recovery" element={<ProtectedRoute allowedRoles={['student']}><StudentRecoveryPlannerPage /></ProtectedRoute>} />
        <Route path="/student/eligibility" element={<ProtectedRoute allowedRoles={['student']}><StudentEligibilityPage /></ProtectedRoute>} />
        <Route path="/student/fines" element={<ProtectedRoute allowedRoles={['student']}><StudentFinesPage /></ProtectedRoute>} />
        <Route path="/student/leaves" element={<ProtectedRoute allowedRoles={['student']}><StudentLeavesPage /></ProtectedRoute>} />
        <Route path="/student/qr-checkin" element={<ProtectedRoute allowedRoles={['student']}><StudentQrCheckinPage /></ProtectedRoute>} />
        <Route path="/student/corrections" element={<ProtectedRoute allowedRoles={['student']}><StudentCorrectionsPage /></ProtectedRoute>} />
        <Route path="/student/notifications" element={<ProtectedRoute allowedRoles={['student']}><NotificationsView /></ProtectedRoute>} />
        <Route path="/student/profile" element={<ProtectedRoute allowedRoles={['student']}><ProfileView /></ProtectedRoute>} />
        <Route path="/student/settings" element={<ProtectedRoute allowedRoles={['student']}><AccountSettingsView /></ProtectedRoute>} />

        {/* Admin Routes */}
        <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
        <Route path="/admin/dashboard" element={<ProtectedRoute allowedRoles={['admin']}><AdminOverviewPage /></ProtectedRoute>} />
        <Route path="/admin/security-center" element={<ProtectedRoute allowedRoles={['admin']}><AdminSecurityCenterPage /></ProtectedRoute>} />
        <Route path="/admin/email-center" element={<ProtectedRoute allowedRoles={['admin']}><AdminEmailCenterPage /></ProtectedRoute>} />
        <Route path="/admin/registrations" element={<ProtectedRoute allowedRoles={['admin']}><AdminPendingRegistrationsPage /></ProtectedRoute>} />
        <Route path="/admin/students" element={<ProtectedRoute allowedRoles={['admin']}><AdminStudentsPage /></ProtectedRoute>} />
        <Route path="/admin/teachers" element={<ProtectedRoute allowedRoles={['admin']}><AdminTeachersPage /></ProtectedRoute>} />
        <Route path="/admin/departments" element={<ProtectedRoute allowedRoles={['admin']}><AdminDepartmentsPage /></ProtectedRoute>} />
        <Route path="/admin/courses" element={<ProtectedRoute allowedRoles={['admin']}><AdminCoursesPage /></ProtectedRoute>} />
        <Route path="/admin/academic-years" element={<ProtectedRoute allowedRoles={['admin']}><AdminAcademicYearsPage /></ProtectedRoute>} />
        <Route path="/admin/semesters" element={<ProtectedRoute allowedRoles={['admin']}><AdminSemestersPage /></ProtectedRoute>} />
        <Route path="/admin/divisions" element={<ProtectedRoute allowedRoles={['admin']}><AdminDivisionsPage /></ProtectedRoute>} />
        <Route path="/admin/subjects" element={<ProtectedRoute allowedRoles={['admin']}><AdminSubjectsPage /></ProtectedRoute>} />
        <Route path="/admin/allocations" element={<ProtectedRoute allowedRoles={['admin']}><AdminAllocationsPage /></ProtectedRoute>} />
        <Route path="/admin/time-slots" element={<ProtectedRoute allowedRoles={['admin']}><AdminTimeSlotsPage /></ProtectedRoute>} />
        <Route path="/admin/timetable" element={<ProtectedRoute allowedRoles={['admin']}><TimetableView role="admin" /></ProtectedRoute>} />
        <Route path="/admin/calendar" element={<ProtectedRoute allowedRoles={['admin']}><AdminCalendarPage /></ProtectedRoute>} />
        <Route path="/admin/fines" element={<ProtectedRoute allowedRoles={['admin']}><AdminFinesPage /></ProtectedRoute>} />
        <Route path="/admin/leaves" element={<ProtectedRoute allowedRoles={['admin']}><AdminLeavesPage /></ProtectedRoute>} />
        <Route path="/admin/announcements" element={<ProtectedRoute allowedRoles={['admin']}><AdminAnnouncementsPage /></ProtectedRoute>} />
        <Route path="/admin/portals" element={<ProtectedRoute allowedRoles={['admin']}><AdminPortalsPage /></ProtectedRoute>} />
        <Route path="/admin/backups" element={<ProtectedRoute allowedRoles={['admin']}><AdminBackupsPage /></ProtectedRoute>} />
        <Route path="/admin/reports" element={<ProtectedRoute allowedRoles={['admin']}><ReportsView role="admin" /></ProtectedRoute>} />
        <Route path="/admin/corrections" element={<ProtectedRoute allowedRoles={['admin']}><AdminCorrectionsPage /></ProtectedRoute>} />
        <Route path="/admin/logs" element={<ProtectedRoute allowedRoles={['admin']}><AdminLogsPage /></ProtectedRoute>} />
        <Route path="/admin/settings" element={<ProtectedRoute allowedRoles={['admin']}><AdminSettingsPage /></ProtectedRoute>} />

        {/* HOD & Department Coordinator Routes */}
        <Route path="/hod" element={<Navigate to="/hod/dashboard" replace />} />
        <Route path="/hod/dashboard" element={<ProtectedRoute allowedRoles={['hod']}><HodDashboardPage /></ProtectedRoute>} />
        <Route path="/hod/reviews" element={<ProtectedRoute allowedRoles={['hod']}><HodReviewsPage /></ProtectedRoute>} />
        <Route path="/hod/reports" element={<ProtectedRoute allowedRoles={['hod']}><HodReportsPage /></ProtectedRoute>} />
        <Route path="/hod/announcements" element={<ProtectedRoute allowedRoles={['hod']}><HodAnnouncementsPage /></ProtectedRoute>} />
        <Route path="/hod/notifications" element={<ProtectedRoute allowedRoles={['hod']}><NotificationsView /></ProtectedRoute>} />
        <Route path="/hod/profile" element={<ProtectedRoute allowedRoles={['hod']}><ProfileView /></ProtectedRoute>} />
        <Route path="/hod/settings" element={<ProtectedRoute allowedRoles={['hod']}><AccountSettingsView /></ProtectedRoute>} />

        {/* Parent / Guardian Routes */}
        <Route path="/parent" element={<Navigate to="/parent/dashboard" replace />} />
        <Route path="/parent/dashboard" element={<ProtectedRoute allowedRoles={['parent']}><ParentDashboardPage /></ProtectedRoute>} />
        <Route path="/parent/fines-leaves" element={<ProtectedRoute allowedRoles={['parent']}><ParentFinesLeavesPage /></ProtectedRoute>} />
        <Route path="/parent/notifications" element={<ProtectedRoute allowedRoles={['parent']}><NotificationsView /></ProtectedRoute>} />
        <Route path="/parent/profile" element={<ProtectedRoute allowedRoles={['parent']}><ProfileView /></ProtectedRoute>} />
        <Route path="/parent/settings" element={<ProtectedRoute allowedRoles={['parent']}><AccountSettingsView /></ProtectedRoute>} />

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
