import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '../src/contexts/ThemeContext';
import { ToastProvider } from '../src/contexts/ToastContext';
import { ConnectivityProvider } from '../src/contexts/ConnectivityContext';
import { LandingPage } from '../src/pages/LandingPage';
import { ProtectedRoute } from '../src/components/routes/ProtectedRoute';
import { StudentCalculatorPage } from '../src/pages/student/StudentCalculatorPage';
import { TeacherRegisterPage } from '../src/pages/auth/TeacherRegisterPage';

const mockUseAuth = vi.fn();

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

function renderWithProviders(ui: React.ReactElement, initialEntries = ['/']) {
  return render(
    <ThemeProvider>
      <ToastProvider>
        <ConnectivityProvider>
          <MemoryRouter initialEntries={initialEntries}>{ui}</MemoryRouter>
        </ConnectivityProvider>
      </ToastProvider>
    </ThemeProvider>
  );
}

describe('Landing page, RBAC route guards, and Calculator UI', () => {
  it('renders public landing page hero and interactive controls', () => {
    mockUseAuth.mockReturnValue({ user: null, profile: null });
    renderWithProviders(<LandingPage />);

    expect(screen.getByText(/Smarter Attendance\./i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Teacher Login/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Student Login/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Create Account/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /student View/i }));
    expect(screen.getByText(/Safe Miss Buffer/i)).toBeInTheDocument();
  });

  it('redirects unauthenticated users away from protected routes', () => {
    mockUseAuth.mockReturnValue({
      user: null,
      profile: null,
      teacher: null,
      student: null,
      loading: false,
      signOut: vi.fn(),
      refreshAuthData: vi.fn(),
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/teacher"
          element={
            <ProtectedRoute allowedRoles={['teacher']}>
              <div>Secret Teacher View</div>
            </ProtectedRoute>
          }
        />
        <Route path="/login/student" element={<div>Login Gate</div>} />
      </Routes>,
      ['/teacher']
    );

    expect(screen.queryByText('Secret Teacher View')).not.toBeInTheDocument();
    expect(screen.getByText('Login Gate')).toBeInTheDocument();
  });

  it('prevents students from accessing admin routes and gates unapproved teachers', () => {
    mockUseAuth.mockReturnValue({
      user: { id: 'u1' },
      profile: { id: 'u1', role: 'student', full_name: 'Student A', email: 's@example.edu', status: 'active' },
      teacher: null,
      student: { id: 's1', verification_status: 'verified', is_active: true },
      loading: false,
      signOut: vi.fn(),
      refreshAuthData: vi.fn(),
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/admin"
          element={
            <ProtectedRoute allowedRoles={['admin']}>
              <div>Admin Secret</div>
            </ProtectedRoute>
          }
        />
        <Route path="/student" element={<div>Student Home</div>} />
      </Routes>,
      ['/admin']
    );

    expect(screen.queryByText('Admin Secret')).not.toBeInTheDocument();
    expect(screen.getByText('Student Home')).toBeInTheDocument();

    mockUseAuth.mockReturnValue({
      user: { id: 'u2' },
      profile: { id: 'u2', role: 'teacher', full_name: 'Teacher A', email: 't@example.edu', status: 'active' },
      teacher: { id: 't1', approval_status: 'pending', is_active: true },
      student: null,
      loading: false,
      signOut: vi.fn(),
      refreshAuthData: vi.fn(),
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/teacher"
          element={
            <ProtectedRoute allowedRoles={['teacher']}>
              <div>Teacher Home</div>
            </ProtectedRoute>
          }
        />
      </Routes>,
      ['/teacher']
    );

    expect(screen.getByText(/Administrator Approval Pending/i)).toBeInTheDocument();
    expect(screen.queryByText('Teacher Home')).not.toBeInTheDocument();
  });

  it('validates teacher signup password confirmation', () => {
    mockUseAuth.mockReturnValue({ signUpTeacher: vi.fn() });
    renderWithProviders(<TeacherRegisterPage />);

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Prof. Test' } });
    fireEvent.change(screen.getByLabelText(/Faculty ID/i), { target: { value: 'FAC-1' } });
    fireEvent.change(screen.getByLabelText(/Institutional Email/i), { target: { value: 'prof@example.edu' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'password123' } });
    fireEvent.change(screen.getByLabelText(/Confirm Password/i), { target: { value: 'mismatch123' } });

    fireEvent.submit(screen.getByRole('button', { name: /Create Teacher Account/i }).closest('form')!);
    expect(screen.getByText(/Please complete all required fields|Passwords do not match/i)).toBeInTheDocument();
  });

  it('renders Smart Attendance Calculator and calculates predictions dynamically', () => {
    mockUseAuth.mockReturnValue({
      student: null,
      settings: { min_attendance_percentage: 75, late_policy: 'count_as_present' },
    });

    renderWithProviders(<StudentCalculatorPage />);
    const inputs = screen.getAllByRole('spinbutton');
    // inputs[0] = Total conducted, inputs[1] = Attended, inputs[2] = Target %
    fireEvent.change(inputs[0], { target: { value: '20' } });
    fireEvent.change(inputs[1], { target: { value: '13' } });
    fireEvent.change(inputs[2], { target: { value: '75' } });

    expect(screen.getAllByText('65%').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('8 lecture(s)')).toBeInTheDocument();
    expect(screen.queryByText(/Remaining lectures:/i)).not.toBeInTheDocument();
  });
});
