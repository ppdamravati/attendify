const prefetchedRoutes = new Set<string>();

/**
 * Light-touch chunk prefetch on link hover/focus so tab transitions feel instantaneous
 * without aggressively preloading every route in the app.
 */
export function prefetchRouteChunk(to: string): void {
  if (prefetchedRoutes.has(to)) return;
  prefetchedRoutes.add(to);

  if (to === '/student/dashboard') void import('../pages/student/StudentOverviewPage');
  else if (to === '/student/subjects') void import('../pages/student/StudentSubjectsPage');
  else if (to === '/student/history' || to === '/student/corrections') void import('../pages/student/StudentHistoryPage');
  else if (to === '/student/timetable' || to === '/teacher/timetable' || to === '/admin/timetable') void import('../components/shared/TimetableView');
  else if (to === '/student/calculator') void import('../pages/student/StudentCalculatorPage');
  else if (to === '/student/recovery') void import('../pages/student/StudentRecoveryPlannerPage');
  else if (to === '/student/fines') void import('../pages/student/StudentFinesPage');
  else if (to === '/student/leaves') void import('../pages/student/StudentLeavesPage');
  else if (to === '/teacher/dashboard') void import('../pages/teacher/TeacherOverviewPage');
  else if (to === '/teacher/take-attendance') void import('../pages/teacher/TakeAttendancePage');
  else if (to === '/teacher/reports' || to === '/admin/reports') void import('../components/shared/ReportsView');
  else if (to === '/admin/dashboard') void import('../pages/admin/AdminOverviewPage');
  else if (to === '/admin/live-activity') void import('../pages/admin/AdminLiveActivityPage');
  else if (to === '/admin/system-health') void import('../pages/admin/AdminSystemHealthPage');
  else if (to === '/admin/students') void import('../pages/admin/AdminStudentsPage');
  else if (to === '/admin/teachers') void import('../pages/admin/AdminTeachersPage');
  else if (to === '/admin/registrations') void import('../pages/admin/AdminPendingRegistrationsPage');
  else if (to === '/admin/security-center') void import('../pages/admin/AdminSecurityCenterPage');
  else if (to.endsWith('/notifications')) void import('../components/shared/NotificationsView');
  else if (to.endsWith('/profile') || to.endsWith('/settings')) void import('../components/shared/ProfileSettingsView');
}
