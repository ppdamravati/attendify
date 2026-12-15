import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Calendar, Plus, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useToast } from '../../contexts/ToastContext';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { TableSkeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { formatDateDisplay } from '../../utils/attendance';
import type { AcademicCalendarEvent, AcademicYear } from '../../types/database';

export function AdminCalendarPage() {
  const { showToast } = useToast();
  const [events, setEvents] = useState<AcademicCalendarEvent[]>([]);
  const [years, setYears] = useState<AcademicYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AcademicCalendarEvent | null>(null);
  const [form, setForm] = useState({
    academic_year_id: '',
    event_date: '',
    title: '',
    event_type: 'holiday' as AcademicCalendarEvent['event_type'],
    affects_attendance: true,
  });

  const load = useCallback(async () => {
    setLoading(true);
    const [eRes, yRes] = await Promise.all([
      supabase.from('academic_calendar').select('*').order('event_date'),
      supabase.from('academic_years').select('*').order('label', { ascending: false }),
    ]);
    if (eRes.data) setEvents(eRes.data as AcademicCalendarEvent[]);
    if (yRes.data) setYears(yRes.data as AcademicYear[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.from('academic_calendar').insert({
      ...form,
      title: form.title.trim(),
    });
    if (error) {
      showToast('Failed to add event', { message: error.message, variant: 'error' });
      return;
    }
    showToast('Calendar event added', { variant: 'success' });
    setModalOpen(false);
    void load();
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const { error } = await supabase.from('academic_calendar').delete().eq('id', deleteTarget.id);
    if (error) {
      showToast('Delete failed', { message: error.message, variant: 'error' });
      return;
    }
    showToast(`Calendar Event "${deleteTarget.title}" Deleted`, {
      message: 'Warning: Academic calendar schedules and holiday indicators have been updated.',
      variant: 'warning',
    });
    setDeleteTarget(null);
    void load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <Calendar className="w-6 h-6 text-[#4F46E5]" />
            Academic Calendar
          </h1>
          <p className="text-sm text-[#64748B]">Manage institutional holidays, exam dates, and special working days.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setForm({
              academic_year_id: years[0]?.id ?? '',
              event_date: '',
              title: '',
              event_type: 'holiday',
              affects_attendance: true,
            });
            setModalOpen(true);
          }}
          className="btn-primary"
        >
          <Plus className="w-4 h-4" /> Add Calendar Event
        </button>
      </div>

      {loading ? (
        <TableSkeleton rows={4} />
      ) : events.length === 0 ? (
        <EmptyState title="No calendar events" description="Add holidays or exam periods for your academic year." />
      ) : (
        <div className="card-surface overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 dark:bg-[#27272A]/60 text-xs uppercase text-[#64748B]">
              <tr>
                <th className="px-5 py-3">Date</th>
                <th className="px-5 py-3">Title</th>
                <th className="px-5 py-3">Type</th>
                <th className="px-5 py-3">Affects Attendance</th>
                <th className="px-5 py-3 text-right">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
              {events.map((ev) => (
                <tr key={ev.id}>
                  <td className="px-5 py-3 font-medium">{formatDateDisplay(ev.event_date)}</td>
                  <td className="px-5 py-3">{ev.title}</td>
                  <td className="px-5 py-3"><StatusBadge status={ev.event_type} /></td>
                  <td className="px-5 py-3 text-xs">{ev.affects_attendance ? 'Yes' : 'No'}</td>
                  <td className="px-5 py-3 text-right">
                    <button type="button" onClick={() => setDeleteTarget(ev)} className="p-1.5 rounded text-[#DC2626] hover:bg-red-50">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Add Academic Calendar Event">
        <form onSubmit={handleSave} className="space-y-4">
          <select required value={form.academic_year_id} onChange={(e) => setForm((f) => ({ ...f, academic_year_id: e.target.value }))} className="input-field">
            <option value="">Academic Year</option>
            {years.map((y) => <option key={y.id} value={y.id}>{y.label}</option>)}
          </select>
          <input type="date" required value={form.event_date} onChange={(e) => setForm((f) => ({ ...f, event_date: e.target.value }))} className="input-field" />
          <input type="text" required value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder="Event Title" className="input-field" />
          <select value={form.event_type} onChange={(e) => setForm((f) => ({ ...f, event_type: e.target.value as AcademicCalendarEvent['event_type'] }))} className="input-field">
            <option value="holiday">Holiday</option>
            <option value="exam">Examination</option>
            <option value="working_day">Working Day</option>
            <option value="event">Event</option>
          </select>
          <label className="flex items-center gap-2 text-xs font-medium">
            <input type="checkbox" checked={form.affects_attendance} onChange={(e) => setForm((f) => ({ ...f, affects_attendance: e.target.checked }))} className="w-4 h-4 accent-[#4F46E5]" />
            Affects scheduled lectures / attendance
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancel</button>
            <button type="submit" className="btn-primary">Save Event</button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Calendar Event"
        footer={
          <>
            <button type="button" onClick={() => setDeleteTarget(null)} className="btn-secondary">Cancel</button>
            <button type="button" onClick={() => void handleDelete()} className="btn-primary bg-[#DC2626] hover:bg-red-700">Delete Event</button>
          </>
        }
      >
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-[#D97706] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            <strong>Warning:</strong> Permanently remove <strong>{deleteTarget?.title}</strong> ({deleteTarget ? formatDateDisplay(deleteTarget.event_date) : ''}) from the institutional calendar?
          </span>
        </div>
      </Modal>
    </div>
  );
}
