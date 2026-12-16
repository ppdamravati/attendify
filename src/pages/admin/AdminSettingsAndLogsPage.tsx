import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Crosshair, MapPin, Save, ShieldCheck, Smartphone, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { apiRequest } from '../../utils/apiClient';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { FileUploadField } from '../../components/ui/FileUploadField';
import type {
  ActivityLog,
  ApprovedLeavePolicy,
  AttendanceCorrection,
  InstitutionSettings,
  LatePolicy,
  ProfileChangeRequest,
} from '../../types/database';

const WORKING_DAY_LABELS = [
  { num: 1, label: 'Mon' },
  { num: 2, label: 'Tue' },
  { num: 3, label: 'Wed' },
  { num: 4, label: 'Thu' },
  { num: 5, label: 'Fri' },
  { num: 6, label: 'Sat' },
];

interface CampusSecurityConfig {
  enable_presence_guard: boolean;
  campus_name: string;
  campus_latitude: string;
  campus_longitude: string;
  campus_radius_meters: number;
  geofencing_enabled: boolean;
  max_location_accuracy_meters: number;
  approved_attendance_devices_limit: number;
  live_attendance_session_minutes: number;
}

interface AttendanceDeviceRequestRow {
  id: string;
  requested_device_label: string | null;
  reason: string;
  status: string;
  created_at: string;
  student?: { full_name?: string; roll_number?: string; prn_number?: string } | null;
}

export function AdminSettingsPage() {
  const { refreshAuthData } = useAuth();
  const { showToast } = useToast();
  const [settings, setSettings] = useState<InstitutionSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [campusSec, setCampusSec] = useState<CampusSecurityConfig>({
    enable_presence_guard: true,
    campus_name: 'Main Campus',
    campus_latitude: '',
    campus_longitude: '',
    campus_radius_meters: 100,
    geofencing_enabled: false,
    max_location_accuracy_meters: 100,
    approved_attendance_devices_limit: 1,
    live_attendance_session_minutes: 2,
  });
  const [deviceRequests, setDeviceRequests] = useState<AttendanceDeviceRequestRow[]>([]);
  const [savingCampus, setSavingCampus] = useState(false);
  const [detectingLoc, setDetectingLoc] = useState(false);

  const loadCampusSecurity = useCallback(async () => {
    const res = await apiRequest<{
      campusSecurity: {
        enable_presence_guard: boolean;
        campus_name: string;
        campus_latitude: number | null;
        campus_longitude: number | null;
        campus_radius_meters: number;
        geofencing_enabled: boolean;
        max_location_accuracy_meters: number;
        approved_attendance_devices_limit: number;
        live_attendance_session_minutes: number;
      };
      deviceRequests: AttendanceDeviceRequestRow[];
    }>('/api/admin/campus-security', { method: 'GET' });
    if (res.ok && res.data) {
      const cs = res.data.campusSecurity;
      setCampusSec({
        enable_presence_guard: cs.enable_presence_guard,
        campus_name: cs.campus_name,
        campus_latitude: cs.campus_latitude !== null ? String(cs.campus_latitude) : '',
        campus_longitude: cs.campus_longitude !== null ? String(cs.campus_longitude) : '',
        campus_radius_meters: cs.campus_radius_meters,
        geofencing_enabled: cs.geofencing_enabled,
        max_location_accuracy_meters: cs.max_location_accuracy_meters,
        approved_attendance_devices_limit: cs.approved_attendance_devices_limit,
        live_attendance_session_minutes: cs.live_attendance_session_minutes,
      });
      setDeviceRequests(res.data.deviceRequests ?? []);
    }
  }, []);

  useEffect(() => {
    supabase
      .from('institution_settings')
      .select('*')
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setSettings(data as InstitutionSettings);
        setLoading(false);
      });
    void loadCampusSecurity();
  }, [loadCampusSecurity]);

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      showToast('Geolocation unsupported', { message: 'Use a browser supporting location services.', variant: 'error' });
      return;
    }
    setDetectingLoc(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setDetectingLoc(false);
        setCampusSec((c) => ({
          ...c,
          campus_latitude: pos.coords.latitude.toFixed(6),
          campus_longitude: pos.coords.longitude.toFixed(6),
        }));
        showToast('Campus coordinates captured', {
          message: `Accuracy ±${Math.round(pos.coords.accuracy)}m`,
          variant: 'success',
        });
      },
      (err) => {
        setDetectingLoc(false);
        showToast('Location detection failed', { message: err.message, variant: 'error' });
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 }
    );
  };

  const handleSaveCampusSecurity = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCampus(true);
    const res = await apiRequest('/api/admin/campus-security', {
      method: 'POST',
      body: {
        enable_presence_guard: campusSec.enable_presence_guard,
        campus_name: campusSec.campus_name.trim(),
        campus_latitude: campusSec.campus_latitude.trim() === '' ? null : Number(campusSec.campus_latitude),
        campus_longitude: campusSec.campus_longitude.trim() === '' ? null : Number(campusSec.campus_longitude),
        campus_radius_meters: Number(campusSec.campus_radius_meters),
        geofencing_enabled: campusSec.geofencing_enabled,
        max_location_accuracy_meters: Number(campusSec.max_location_accuracy_meters),
        approved_attendance_devices_limit: Number(campusSec.approved_attendance_devices_limit),
        live_attendance_session_minutes: Number(campusSec.live_attendance_session_minutes),
      },
    });
    setSavingCampus(false);
    if (!res.ok) {
      showToast('Failed to update Campus Security', { message: res.error ?? undefined, variant: 'error' });
      return;
    }
    await Promise.all([refreshAuthData(), loadCampusSecurity()]);
    showToast('Campus & Attendance Security saved and audited', { variant: 'success' });
  };

  const handleReviewDeviceRequest = async (requestId: string, decision: 'approved' | 'rejected') => {
    const res = await apiRequest('/api/presence/teacher/device-requests/review', {
      method: 'POST',
      body: { requestId, decision, notes: `${decision} by Administrator` },
    });
    if (!res.ok) {
      showToast('Action failed', { message: res.error ?? undefined, variant: 'error' });
      return;
    }
    showToast(`Device request ${decision}`, { variant: decision === 'approved' ? 'success' : 'info' });
    void loadCampusSecurity();
  };

  const toggleDay = (dayNum: number) => {
    if (!settings) return;
    const current = settings.working_days ?? [1, 2, 3, 4, 5, 6];
    const next = current.includes(dayNum)
      ? current.filter((d) => d !== dayNum)
      : [...current, dayNum].sort((a, b) => a - b);
    setSettings({ ...settings, working_days: next });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    const { error } = await supabase
      .from('institution_settings')
      .update({
        institution_name: settings.institution_name.trim(),
        institution_code: settings.institution_code.trim(),
        logo_url: settings.logo_url?.trim() || null,
        min_attendance_percentage: Number(settings.min_attendance_percentage),
        min_subject_attendance_percentage: Number(settings.min_subject_attendance_percentage ?? 75),
        min_theory_percentage: Number(settings.min_theory_percentage ?? 75),
        min_practical_percentage: Number(settings.min_practical_percentage ?? 75),
        grace_attendance_percentage: Number(settings.grace_attendance_percentage ?? 0),
        warning_threshold_percentage: Number(settings.warning_threshold_percentage),
        late_policy: settings.late_policy,
        approved_leave_policy: settings.approved_leave_policy ?? 'count_as_present',
        attendance_edit_window_minutes: Number(settings.attendance_edit_window_minutes ?? 1440),
        attendance_lock_hours: Number(settings.attendance_lock_hours ?? 72),
        working_days: settings.working_days ?? [1, 2, 3, 4, 5, 6],
        default_lecture_duration_minutes: Number(settings.default_lecture_duration_minutes ?? 60),
        date_format: settings.date_format ?? 'DD/MM/YYYY',
        report_header_text: settings.report_header_text?.trim() || null,
        report_footer_text: settings.report_footer_text?.trim() || null,
        require_correction_approval: settings.require_correction_approval,
        allow_student_self_registration: settings.allow_student_self_registration,
        enable_parent_portal: settings.enable_parent_portal ?? true,
        enable_hod_portal: settings.enable_hod_portal ?? true,
        enable_qr_attendance: settings.enable_qr_attendance ?? true,
        enable_fine_module: settings.enable_fine_module ?? true,
        timezone: settings.timezone || 'Asia/Kolkata',
      })
      .eq('id', settings.id);

    setSaving(false);
    if (error) {
      showToast('Failed to save settings', { message: error.message, variant: 'error' });
      return;
    }
    await refreshAuthData();
    showToast('Institutional settings saved across all dashboards', { variant: 'success' });
  };

  if (loading || !settings) return <TableSkeleton rows={5} />;

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl font-bold">Institution Settings</h1>
        <p className="text-sm text-[#64748B]">Configure institutional identity, working days, attendance thresholds, and policies.</p>
      </div>

      <form onSubmit={handleSave} className="card-surface p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Institution Name</label>
            <input
              type="text"
              required
              value={settings.institution_name}
              onChange={(e) => setSettings((s) => (s ? { ...s, institution_name: e.target.value } : s))}
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Institution Code</label>
            <input
              type="text"
              required
              value={settings.institution_code}
              onChange={(e) => setSettings((s) => (s ? { ...s, institution_code: e.target.value } : s))}
              className="input-field"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
          <FileUploadField
            label="Institution Logo (Optional)"
            value={settings.logo_url ?? ''}
            onChange={(url) => setSettings((s) => (s ? { ...s, logo_url: url } : s))}
            kind="public-image"
            folder="branding"
          />
          <div>
            <label className="block text-xs font-semibold mb-1.5">Default Timezone</label>
            <input
              type="text"
              value={settings.timezone}
              onChange={(e) => setSettings((s) => (s ? { ...s, timezone: e.target.value } : s))}
              className="input-field"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Minimum Attendance (%)</label>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={settings.min_attendance_percentage}
              onChange={(e) => setSettings((s) => (s ? { ...s, min_attendance_percentage: Number(e.target.value) } : s))}
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Warning Threshold (%)</label>
            <input
              type="number"
              min={0}
              max={100}
              step={0.5}
              value={settings.warning_threshold_percentage}
              onChange={(e) => setSettings((s) => (s ? { ...s, warning_threshold_percentage: Number(e.target.value) } : s))}
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Lecture Duration (mins)</label>
            <input
              type="number"
              min={15}
              max={240}
              value={settings.default_lecture_duration_minutes ?? 60}
              onChange={(e) =>
                setSettings((s) => (s ? { ...s, default_lecture_duration_minutes: Number(e.target.value) } : s))
              }
              className="input-field"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Late Attendance Policy</label>
            <select
              value={settings.late_policy}
              onChange={(e) => setSettings((s) => (s ? { ...s, late_policy: e.target.value as LatePolicy } : s))}
              className="input-field"
            >
              <option value="count_as_present">Count as Present (1.0)</option>
              <option value="count_as_half">Count as Half (0.5)</option>
              <option value="count_as_absent">Count as Absent (0.0)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Approved Leave Policy</label>
            <select
              value={settings.approved_leave_policy ?? 'count_as_present'}
              onChange={(e) =>
                setSettings((s) => (s ? { ...s, approved_leave_policy: e.target.value as ApprovedLeavePolicy } : s))
              }
              className="input-field"
            >
              <option value="count_as_present">Count as Present</option>
              <option value="exclude_from_total">Exclude from Total Conducted</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-2">Working Days</label>
          <div className="flex flex-wrap gap-2">
            {WORKING_DAY_LABELS.map((d) => {
              const active = (settings.working_days ?? [1, 2, 3, 4, 5, 6]).includes(d.num);
              return (
                <button
                  key={d.num}
                  type="button"
                  onClick={() => toggleDay(d.num)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                    active ? 'bg-[#4F46E5] text-white border-[#4F46E5]' : 'border-[#E2E8F0] dark:border-[#3F3F46] text-[#64748B]'
                  }`}
                >
                  {d.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1.5">Report Header Title</label>
          <input
            type="text"
            value={settings.report_header_text ?? ''}
            onChange={(e) => setSettings((s) => (s ? { ...s, report_header_text: e.target.value } : s))}
            placeholder="Official Institutional Attendance Statement"
            className="input-field"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Subject Min (%)</label>
            <input
              type="number"
              min={0}
              max={100}
              value={settings.min_subject_attendance_percentage ?? 75}
              onChange={(e) => setSettings((s) => (s ? { ...s, min_subject_attendance_percentage: Number(e.target.value) } : s))}
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Theory Min (%)</label>
            <input
              type="number"
              min={0}
              max={100}
              value={settings.min_theory_percentage ?? 75}
              onChange={(e) => setSettings((s) => (s ? { ...s, min_theory_percentage: Number(e.target.value) } : s))}
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Practical Min (%)</label>
            <input
              type="number"
              min={0}
              max={100}
              value={settings.min_practical_percentage ?? 75}
              onChange={(e) => setSettings((s) => (s ? { ...s, min_practical_percentage: Number(e.target.value) } : s))}
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Grace Condonation (%)</label>
            <input
              type="number"
              min={0}
              max={25}
              step={0.5}
              value={settings.grace_attendance_percentage ?? 0}
              onChange={(e) => setSettings((s) => (s ? { ...s, grace_attendance_percentage: Number(e.target.value) } : s))}
              className="input-field"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Edit Window (Minutes)</label>
            <input
              type="number"
              min={0}
              max={10080}
              value={settings.attendance_edit_window_minutes ?? 1440}
              onChange={(e) => setSettings((s) => (s ? { ...s, attendance_edit_window_minutes: Number(e.target.value) } : s))}
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Session Lock After (Hours)</label>
            <input
              type="number"
              min={1}
              max={720}
              value={settings.attendance_lock_hours ?? 72}
              onChange={(e) => setSettings((s) => (s ? { ...s, attendance_lock_hours: Number(e.target.value) } : s))}
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Date Format</label>
            <select
              value={settings.date_format ?? 'DD/MM/YYYY'}
              onChange={(e) => setSettings((s) => (s ? { ...s, date_format: e.target.value as InstitutionSettings['date_format'] } : s))}
              className="input-field"
            >
              <option value="DD/MM/YYYY">DD/MM/YYYY</option>
              <option value="YYYY-MM-DD">YYYY-MM-DD</option>
              <option value="MM/DD/YYYY">MM/DD/YYYY</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1.5">Report Footer Text</label>
          <input
            type="text"
            value={settings.report_footer_text ?? ''}
            onChange={(e) => setSettings((s) => (s ? { ...s, report_footer_text: e.target.value } : s))}
            className="input-field"
          />
        </div>

        <div className="space-y-3 pt-2 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Require Admin Approval for Corrections</p>
              <p className="text-xs text-[#64748B]">When enabled, correction requests queue for review.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.require_correction_approval}
              onChange={(e) => setSettings((s) => (s ? { ...s, require_correction_approval: e.target.checked } : s))}
              className="w-4 h-4 accent-[#4F46E5]"
            />
          </label>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Allow Student Self-Registration</p>
              <p className="text-xs text-[#64748B]">Students link to verified enrollment records on signup.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.allow_student_self_registration}
              onChange={(e) => setSettings((s) => (s ? { ...s, allow_student_self_registration: e.target.checked } : s))}
              className="w-4 h-4 accent-[#4F46E5]"
            />
          </label>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Enable HOD / Department Coordinator Portal</p>
              <p className="text-xs text-[#64748B]">Department heads can monitor assigned department metrics and leaves.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.enable_hod_portal ?? true}
              onChange={(e) => setSettings((s) => (s ? { ...s, enable_hod_portal: e.target.checked } : s))}
              className="w-4 h-4 accent-[#4F46E5]"
            />
          </label>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Enable Parent / Guardian Portal</p>
              <p className="text-xs text-[#64748B]">Verified guardians can monitor linked student attendance &amp; fines.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.enable_parent_portal ?? true}
              onChange={(e) => setSettings((s) => (s ? { ...s, enable_parent_portal: e.target.checked } : s))}
              className="w-4 h-4 accent-[#4F46E5]"
            />
          </label>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Enable Temporary QR Attendance Check-In</p>
              <p className="text-xs text-[#64748B]">Allow faculty to generate expiring QR codes &amp; PINs in class.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.enable_qr_attendance ?? true}
              onChange={(e) => setSettings((s) => (s ? { ...s, enable_qr_attendance: e.target.checked } : s))}
              className="w-4 h-4 accent-[#4F46E5]"
            />
          </label>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Enable Attendance Fine Management</p>
              <p className="text-xs text-[#64748B]">Calculate shortage estimates and manage official fine receipts.</p>
            </div>
            <input
              type="checkbox"
              checked={settings.enable_fine_module ?? true}
              onChange={(e) => setSettings((s) => (s ? { ...s, enable_fine_module: e.target.checked } : s))}
              className="w-4 h-4 accent-[#4F46E5]"
            />
          </label>
        </div>

        <button type="submit" disabled={saving} className="btn-primary">
          <Save className="w-4 h-4" />
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </form>

      {/* Campus & Attendance Security (MFA-Protected PresenceGuard Geofence Configuration) */}
      <form id="campus-security" onSubmit={handleSaveCampusSecurity} className="card-surface p-6 space-y-5 border-l-4 border-l-[#4F46E5]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold flex items-center gap-2">
              <MapPin className="w-5 h-5 text-[#4F46E5]" />
              Campus &amp; Attendance Security
            </h2>
            <p className="text-xs text-[#64748B]">
              Configure Attendify PresenceGuard campus geofencing, 5-second rotating QR duration, and per-student approved attendance devices. All edits require verified Admin MFA (AAL2) and are recorded in the immutable audit log.
            </p>
          </div>
          <button
            type="button"
            disabled={detectingLoc}
            onClick={handleUseCurrentLocation}
            className="btn-secondary text-xs shrink-0"
          >
            <Crosshair className="w-4 h-4 text-[#4F46E5]" />
            {detectingLoc ? 'Detecting GPS...' : 'Use Current Location'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Campus Name</label>
            <input
              type="text"
              required
              minLength={2}
              value={campusSec.campus_name}
              onChange={(e) => setCampusSec((c) => ({ ...c, campus_name: e.target.value }))}
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Campus Latitude (-90 to 90)</label>
            <input
              type="number"
              step="any"
              min={-90}
              max={90}
              value={campusSec.campus_latitude}
              onChange={(e) => setCampusSec((c) => ({ ...c, campus_latitude: e.target.value }))}
              placeholder="e.g. 20.937421"
              className="input-field font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Campus Longitude (-180 to 180)</label>
            <input
              type="number"
              step="any"
              min={-180}
              max={180}
              value={campusSec.campus_longitude}
              onChange={(e) => setCampusSec((c) => ({ ...c, campus_longitude: e.target.value }))}
              placeholder="e.g. 77.779551"
              className="input-field font-mono"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Attendance Radius (m)</label>
            <input
              type="number"
              min={20}
              max={5000}
              value={campusSec.campus_radius_meters}
              onChange={(e) => setCampusSec((c) => ({ ...c, campus_radius_meters: Number(e.target.value) }))}
              className="input-field tabular-metrics"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Max GPS Accuracy (m)</label>
            <input
              type="number"
              min={10}
              max={1000}
              value={campusSec.max_location_accuracy_meters}
              onChange={(e) => setCampusSec((c) => ({ ...c, max_location_accuracy_meters: Number(e.target.value) }))}
              className="input-field tabular-metrics"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Approved Devices / Student</label>
            <input
              type="number"
              min={1}
              max={5}
              value={campusSec.approved_attendance_devices_limit}
              onChange={(e) => setCampusSec((c) => ({ ...c, approved_attendance_devices_limit: Number(e.target.value) }))}
              className="input-field tabular-metrics"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">Live Session Duration (mins)</label>
            <input
              type="number"
              min={1}
              max={60}
              value={campusSec.live_attendance_session_minutes}
              onChange={(e) => setCampusSec((c) => ({ ...c, live_attendance_session_minutes: Number(e.target.value) }))}
              className="input-field tabular-metrics"
            />
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Enable Attendify PresenceGuard Live</p>
              <p className="text-xs text-[#64748B]">Activates 5-second rotating QR verification, approved attendance device binding, and live dashboards.</p>
            </div>
            <input
              type="checkbox"
              checked={campusSec.enable_presence_guard}
              onChange={(e) => setCampusSec((c) => ({ ...c, enable_presence_guard: e.target.checked }))}
              className="w-4 h-4 accent-[#4F46E5]"
            />
          </label>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <div>
              <p className="text-sm font-medium">Enforce Campus Geofencing Boundary</p>
              <p className="text-xs text-[#64748B]">Requires students to verify GPS within {campusSec.campus_radius_meters}m of {campusSec.campus_name || 'campus'} before scanning.</p>
            </div>
            <input
              type="checkbox"
              checked={campusSec.geofencing_enabled}
              onChange={(e) => setCampusSec((c) => ({ ...c, geofencing_enabled: e.target.checked }))}
              className="w-4 h-4 accent-[#4F46E5]"
            />
          </label>
        </div>

        <button type="submit" disabled={savingCampus} className="btn-primary">
          <ShieldCheck className="w-4 h-4" />
          {savingCampus ? 'Saving & Auditing...' : 'Save Campus & Attendance Security'}
        </button>
      </form>

      {/* Pending Student Attendance Device Replacement Requests */}
      <div className="card-surface p-6 space-y-4">
        <h2 className="font-display text-base font-bold flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-[#4F46E5]" />
          Student Attendance Device Requests ({deviceRequests.filter((r) => r.status === 'pending').length} Pending)
        </h2>
        {deviceRequests.length === 0 ? (
          <p className="text-xs text-[#64748B]">No attendance device replacement requests recorded yet.</p>
        ) : (
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] text-xs">
            {deviceRequests.map((req) => (
              <div key={req.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="font-semibold text-sm">
                    {req.student?.full_name} <span className="font-mono text-xs text-[#64748B]">({req.student?.roll_number})</span>
                  </p>
                  <p className="text-[#64748B]">{req.requested_device_label} · Reason: {req.reason}</p>
                </div>
                {req.status === 'pending' ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleReviewDeviceRequest(req.id, 'approved')}
                      className="btn-primary text-xs px-3 py-1.5"
                    >
                      Approve Transfer
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleReviewDeviceRequest(req.id, 'rejected')}
                      className="btn-secondary text-xs px-3 py-1.5 text-[#DC2626]"
                    >
                      Reject
                    </button>
                  </div>
                ) : (
                  <StatusBadge status={req.status} />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function AdminLogsPage() {
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase
      .from('activity_logs')
      .select('*, actor:profiles(full_name, email)')
      .order('created_at', { ascending: false })
      .limit(100)
      .then(({ data }) => {
        if (data) setLogs(data as ActivityLog[]);
        setLoading(false);
      });
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold">Audit &amp; Activity Logs</h1>
        <p className="text-sm text-[#64748B]">Permanent system audit trail of submissions, corrections, and onboarding.</p>
      </div>
      {loading ? (
        <TableSkeleton rows={6} />
      ) : logs.length === 0 ? (
        <EmptyState title="No logs recorded" description="System audit events appear here automatically." />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Timestamp (IST)</th>
                  <th className="px-5 py-3">Action</th>
                  <th className="px-5 py-3">Actor</th>
                  <th className="px-5 py-3">Role</th>
                  <th className="px-5 py-3">Entity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-5 py-3 text-xs text-[#64748B]">{new Date(log.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
                    <td className="px-5 py-3 font-mono text-xs font-semibold">{log.action}</td>
                    <td className="px-5 py-3">{log.actor?.full_name ?? 'System'}</td>
                    <td className="px-5 py-3"><StatusBadge status={log.actor_role} /></td>
                    <td className="px-5 py-3 text-xs text-[#64748B]">{log.entity_type}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminCorrectionsPage() {
  const { showToast } = useToast();
  const [corrections, setCorrections] = useState<AttendanceCorrection[]>([]);
  const [identityRequests, setIdentityRequests] = useState<ProfileChangeRequest[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const [corrRes, idRes] = await Promise.all([
      supabase
        .from('attendance_corrections')
        .select(
          '*, student:students(full_name, roll_number), session:attendance_sessions(session_date, subject:subjects(code, name)), requester:profiles!attendance_corrections_requested_by_fkey(full_name)'
        )
        .order('created_at', { ascending: false }),
      supabase.from('profile_change_requests').select('*').order('created_at', { ascending: false }),
    ]);
    if (corrRes.data) setCorrections(corrRes.data as AttendanceCorrection[]);
    if (idRes.data) setIdentityRequests(idRes.data as ProfileChangeRequest[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReview = async (id: string, decision: 'approved' | 'rejected') => {
    const { error } = await supabase.rpc('review_attendance_correction', {
      p_correction_id: id,
      p_decision: decision,
      p_review_notes: `Reviewed by admin (${decision})`,
    });
    if (error) {
      showToast('Review failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(`Correction ${decision}`, { variant: decision === 'approved' ? 'success' : 'warning' });
    void load();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold">Attendance &amp; Identity Correction Requests</h1>
        <p className="text-sm text-[#64748B]">Review audited attendance changes and student identity correction requests.</p>
      </div>
      {loading ? (
        <TableSkeleton rows={5} />
      ) : corrections.length === 0 ? (
        <EmptyState title="No correction requests" description="Submitted correction requests appear here." />
      ) : (
        <div className="card-surface overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
                <tr>
                  <th className="px-5 py-3">Student</th>
                  <th className="px-5 py-3">Subject &amp; Date</th>
                  <th className="px-5 py-3">Change</th>
                  <th className="px-5 py-3">Reason</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
                {corrections.map((c) => (
                  <tr key={c.id}>
                    <td className="px-5 py-3">
                      <p className="font-medium">{c.student?.full_name}</p>
                      <p className="text-xs text-[#64748B]">{c.student?.roll_number} &middot; by {c.requester?.full_name}</p>
                    </td>
                    <td className="px-5 py-3 text-xs">
                      <p className="font-semibold">{c.session?.subject?.code} {c.session?.subject?.name}</p>
                      <p className="text-[#64748B]">{c.session?.session_date}</p>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={c.original_status} />
                        <span>&rarr;</span>
                        <StatusBadge status={c.updated_status} />
                      </div>
                    </td>
                    <td className="px-5 py-3 text-xs max-w-xs">{c.reason}</td>
                    <td className="px-5 py-3"><StatusBadge status={c.approval_status} /></td>
                    <td className="px-5 py-3 text-right">
                      {(c.approval_status === 'pending' || c.approval_status === 'under_review') && (
                        <div className="inline-flex gap-1.5">
                          <button type="button" onClick={() => void handleReview(c.id, 'approved')} className="px-2.5 py-1 rounded text-xs font-semibold bg-emerald-50 text-[#059669]">
                            <CheckCircle2 className="w-3.5 h-3.5 inline mr-1" />Approve
                          </button>
                          <button type="button" onClick={() => void handleReview(c.id, 'rejected')} className="px-2.5 py-1 rounded text-xs font-semibold bg-red-50 text-[#DC2626]">
                            <XCircle className="w-3.5 h-3.5 inline mr-1" />Reject
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {identityRequests.length > 0 && (
        <div className="card-surface p-5 space-y-3">
          <h2 className="text-base font-semibold">Student Identity Correction Requests</h2>
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46] text-xs">
            {identityRequests.map((ir) => (
              <div key={ir.id} className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <p className="font-medium">{JSON.stringify(ir.requested_changes)}</p>
                  <p className="text-[#64748B]">Reason: {ir.reason}</p>
                </div>
                <StatusBadge status={ir.status} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
