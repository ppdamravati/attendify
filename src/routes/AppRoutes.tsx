import { Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from '../components/routes/ProtectedRoute';
import { LandingPage } from '../pages/LandingPage';
import { LoginPage } from '../pages/auth/LoginPage';
import { TeacherRegisterPage } from '../pages/auth/TeacherRegisterPage';
import { StudentRegisterPage } from '../pages/auth/StudentRegisterPage';
import { ForgotPasswordPage, ResetPasswordPage } from '../pages/auth/PasswordPages';
import { TeacherOverviewPage } from '../pages/teacher/TeacherOverviewPage';
import { TakeAttendancePage } from '../pages/teacher/TakeAttendancePage';
import {
  TeacherClassesPage,
  TeacherCorrectionsPage,
  TeacherHistoryPage,
  TeacherSubjectsPage,
} from '../pages/teacher/TeacherModulesPage';
import { StudentOverviewPage } from '../pages/student/StudentOverviewPage';
import { StudentSubjectsPage } from '../pages/student/StudentSubjectsPage';
import { StudentCorrectionsPage, StudentHistoryPage } from '../pages/student/StudentHistoryPage';
import { StudentCalculatorPage } from '../pages/student/StudentCalculatorPage';
import { AdminOverviewPage } from '../pages/admin/AdminOverviewPage';
import { AdminStudentsPage } from '../pages/admin/AdminStudentsPage';
import { AdminTeachersPage } from '../pages/admin/AdminTeachersPage';
import {
  AdminAcademicYearsPage,
  AdminCoursesPage,
  AdminDepartmentsPage,
  AdminDivisionsPage,
  AdminSemestersPage,
  AdminSubjectsPage,
  AdminTimeSlotsPage,
} from '../pages/admin/AdminStructurePages';
import { AdminAllocationsPage } from '../pages/admin/AdminAllocationsPage';
import { AdminCorrectionsPage, AdminLogsPage, AdminSettingsPage } from '../pages/admin/AdminSettingsAndLogsPage';
import { TimetableView } from '../components/shared/TimetableView';
import { NotificationsView } from '../components/shared/NotificationsView';
import { ReportsView } from '../components/shared/ReportsView';
import { AccountSettingsView, ProfileView } from '../components/shared/ProfileSettingsView';

export function AppRoutes() {
  return (
    <Routes>
      {/* Public */}
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<Navigate to="/login/student" replace />} />
      <Route path="/login/student" element={<LoginPage portalRole="student" />} />
      <Route path="/login/teacher" element={<LoginPage portalRole="teacher" />} />
      <Route path="/login/admin" element={<LoginPage portalRole="admin" />} />
      <Route path="/register/teacher" element={<TeacherRegisterPage />} />
      <Route path="/register/student" element={<StudentRegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />

      {/* Teacher Routes */}
      <Route path="/teacher" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherOverviewPage /></ProtectedRoute>} />
      <Route path="/teacher/take-attendance" element={<ProtectedRoute allowedRoles={['teacher']}><TakeAttendancePage /></ProtectedRoute>} />
      <Route path="/teacher/subjects" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherSubjectsPage /></ProtectedRoute>} />
      <Route path="/teacher/classes" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherClassesPage /></ProtectedRoute>} />
      <Route path="/teacher/timetable" element={<ProtectedRoute allowedRoles={['teacher']}><TimetableView role="teacher" /></ProtectedRoute>} />
      <Route path="/teacher/history" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherHistoryPage /></ProtectedRoute>} />
      <Route path="/teacher/reports" element={<ProtectedRoute allowedRoles={['teacher']}><ReportsView role="teacher" /></ProtectedRoute>} />
      <Route path="/teacher/corrections" element={<ProtectedRoute allowedRoles={['teacher']}><TeacherCorrectionsPage /></ProtectedRoute>} />
      <Route path="/teacher/notifications" element={<ProtectedRoute allowedRoles={['teacher']}><NotificationsView /></ProtectedRoute>} />
      <Route path="/teacher/profile" element={<ProtectedRoute allowedRoles={['teacher']}><ProfileView /></ProtectedRoute>} />
      <Route path="/teacher/settings" element={<ProtectedRoute allowedRoles={['teacher']}><AccountSettingsView /></ProtectedRoute>} />

      {/* Student Routes */}
      <Route path="/student" element={<ProtectedRoute allowedRoles={['student']}><StudentOverviewPage /></ProtectedRoute>} />
      <Route path="/student/attendance" element={<ProtectedRoute allowedRoles={['student']}><StudentOverviewPage /></ProtectedRoute>} />
      <Route path="/student/subjects" element={<ProtectedRoute allowedRoles={['student']}><StudentSubjectsPage /></ProtectedRoute>} />
      <Route path="/student/history" element={<ProtectedRoute allowedRoles={['student']}><StudentHistoryPage /></ProtectedRoute>} />
      <Route path="/student/timetable" element={<ProtectedRoute allowedRoles={['student']}><TimetableView role="student" /></ProtectedRoute>} />
      <Route path="/student/calculator" element={<ProtectedRoute allowedRoles={['student']}><StudentCalculatorPage /></ProtectedRoute>} />
      <Route path="/student/corrections" element={<ProtectedRoute allowedRoles={['student']}><StudentCorrectionsPage /></ProtectedRoute>} />
      <Route path="/student/notifications" element={<ProtectedRoute allowedRoles={['student']}><NotificationsView /></ProtectedRoute>} />
      <Route path="/student/profile" element={<ProtectedRoute allowedRoles={['student']}><ProfileView /></ProtectedRoute>} />
      <Route path="/student/settings" element={<ProtectedRoute allowedRoles={['student']}><AccountSettingsView /></ProtectedRoute>} />

      {/* Admin Routes */}
      <Route path="/admin" element={<ProtectedRoute allowedRoles={['admin']}><AdminOverviewPage /></ProtectedRoute>} />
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
      <Route path="/admin/reports" element={<ProtectedRoute allowedRoles={['admin']}><ReportsView role="admin" /></ProtectedRoute>} />
      <Route path="/admin/corrections" element={<ProtectedRoute allowedRoles={['admin']}><AdminCorrectionsPage /></ProtectedRoute>} />
      <Route path="/admin/logs" element={<ProtectedRoute allowedRoles={['admin']}><AdminLogsPage /></ProtectedRoute>} />
      <Route path="/admin/settings" element={<ProtectedRoute allowedRoles={['admin']}><AdminSettingsPage /></ProtectedRoute>} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
