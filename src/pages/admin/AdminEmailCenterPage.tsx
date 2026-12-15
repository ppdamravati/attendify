import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Eye,
  Mail,
  Monitor,
  Moon,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Sun,
} from 'lucide-react';
import { apiRequest } from '../../utils/apiClient';
import { useToast } from '../../contexts/ToastContext';
import type { EmailDeliveryLog } from '../../types/database';
import { TableSkeleton } from '../../components/ui/Skeleton';

interface TemplateMeta {
  key: string;
  name: string;
  category: string;
  priority: number;
  description: string;
  sampleVariables: Record<string, string>;
}

interface QuotaStats {
  budget: number;
  attemptedToday: number;
  acceptedToday: number;
  failedToday: number;
  remainingEstimated: number;
  byCategory: Record<string, number>;
}

export function AdminEmailCenterPage() {
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [catalog, setCatalog] = useState<TemplateMeta[]>([]);
  const [selectedKey, setSelectedKey] = useState<string>('verification_otp');
  const [rendered, setRendered] = useState<{
    subject: string;
    preheader: string;
    category: string;
    priority: number;
    htmlContent: string;
    textContent: string;
  } | null>(null);
  const [brevoConfigured, setBrevoConfigured] = useState(false);

  const [quota, setQuota] = useState<QuotaStats | null>(null);
  const [logs, setLogs] = useState<EmailDeliveryLog[]>([]);

  // Preview toolbar state
  const [viewportMode, setViewportMode] = useState<'desktop' | 'mobile'>('desktop');
  const [simDark, setSimDark] = useState(false);
  const [viewSourceTab, setViewSourceTab] = useState<'html' | 'text'>('html');

  // Test email state
  const [testEmail, setTestEmail] = useState('');
  const [sendingTest, setSendingTest] = useState(false);

  const loadPreviewAndStats = useCallback(async (tplKey: string) => {
    setLoading(true);
    const [prevRes, secRes] = await Promise.all([
      apiRequest<{
        catalog: TemplateMeta[];
        rendered: typeof rendered;
        brevoConfigured: boolean;
      }>(`/api/admin/emails/preview?template=${encodeURIComponent(tplKey)}`, { method: 'GET' }),
      apiRequest<{
        quota: QuotaStats;
        emailLogs: EmailDeliveryLog[];
      }>('/api/admin/security/overview', { method: 'GET' }),
    ]);

    if (prevRes.ok && prevRes.data) {
      setCatalog(prevRes.data.catalog ?? []);
      setRendered(prevRes.data.rendered);
      setBrevoConfigured(Boolean(prevRes.data.brevoConfigured));
    }
    if (secRes.ok && secRes.data) {
      setQuota(secRes.data.quota);
      setLogs(secRes.data.emailLogs ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadPreviewAndStats(selectedKey);
  }, [selectedKey, loadPreviewAndStats]);

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testEmail.trim()) return;
    setSendingTest(true);
    const res = await apiRequest('/api/admin/emails/test', {
      method: 'POST',
      body: { templateKey: selectedKey, recipientEmail: testEmail.trim() },
    });
    setSendingTest(false);
    if (!res.ok) {
      showToast('Test email failed', { message: res.error ?? 'Brevo API error', variant: 'error' });
      return;
    }
    showToast('Test template sent via Brevo', {
      message: `Synthetic preview dispatched to ${testEmail.trim()}.`,
      variant: 'success',
    });
    void loadPreviewAndStats(selectedKey);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <Mail className="w-6 h-6 text-[#4F46E5]" />
            Brevo Email Studio &amp; Quota Monitor
          </h1>
          <p className="text-sm text-[#64748B] dark:text-[#A1A1AA]">
            Preview responsive Attendify HTML templates across light/dark email clients, monitor Brevo daily budget, and dispatch safe synthetic tests.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 ${
              brevoConfigured
                ? 'bg-emerald-50 text-[#059669] dark:bg-emerald-950/50 dark:text-emerald-300'
                : 'bg-amber-50 text-[#D97706]'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {brevoConfigured ? 'Brevo API Connected' : 'Brevo Secret Missing'}
          </span>
          <button type="button" onClick={() => void loadPreviewAndStats(selectedKey)} className="btn-secondary text-xs">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>

      {/* Quota KPI Cards */}
      {quota && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          <div className="card-surface p-4">
            <p className="text-[11px] text-[#64748B]">Daily Budget</p>
            <p className="text-xl font-bold tabular-metrics mt-1">{quota.budget}</p>
          </div>
          <div className="card-surface p-4">
            <p className="text-[11px] text-[#64748B]">Accepted Today</p>
            <p className="text-xl font-bold tabular-metrics text-[#059669] mt-1">{quota.acceptedToday}</p>
          </div>
          <div className="card-surface p-4">
            <p className="text-[11px] text-[#64748B]">Remaining Est.</p>
            <p className="text-xl font-bold tabular-metrics text-[#4F46E5] mt-1">{quota.remainingEstimated}</p>
          </div>
          <div className="card-surface p-4">
            <p className="text-[11px] text-[#64748B]">Failures Today</p>
            <p className="text-xl font-bold tabular-metrics text-[#DC2626] mt-1">{quota.failedToday}</p>
          </div>
          <div className="card-surface p-4">
            <p className="text-[11px] text-[#64748B]">Auth &amp; Security</p>
            <p className="text-xl font-bold tabular-metrics mt-1">{quota.byCategory.security ?? 0}</p>
          </div>
          <div className="card-surface p-4">
            <p className="text-[11px] text-[#64748B]">Reg. &amp; Approvals</p>
            <p className="text-xl font-bold tabular-metrics mt-1">
              {(quota.byCategory.registration ?? 0) + (quota.byCategory.approval ?? 0)}
            </p>
          </div>
        </div>
      )}

      {loading && !rendered ? (
        <TableSkeleton rows={6} />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Template Selector & Test Form */}
          <div className="lg:col-span-4 space-y-4">
            <div className="card-surface p-5 space-y-4">
              <div>
                <label htmlFor="tpl-select" className="block text-xs font-semibold mb-1.5">
                  Select Email Template ({catalog.length})
                </label>
                <select
                  id="tpl-select"
                  value={selectedKey}
                  onChange={(e) => setSelectedKey(e.target.value)}
                  className="input-field"
                >
                  {catalog.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.name} ({t.category})
                    </option>
                  ))}
                </select>
              </div>

              {rendered && (
                <div className="space-y-2 p-3.5 rounded-xl elevated-surface text-xs">
                  <div>
                    <p className="text-[#64748B] font-semibold uppercase text-[10px]">Subject</p>
                    <p className="font-semibold mt-0.5">{rendered.subject}</p>
                  </div>
                  <div>
                    <p className="text-[#64748B] font-semibold uppercase text-[10px]">Preheader</p>
                    <p className="text-[#64748B] dark:text-[#A1A1AA] mt-0.5">{rendered.preheader}</p>
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-[#4F46E5] font-semibold uppercase text-[10px]">
                      {rendered.category}
                    </span>
                    <span className="text-[11px] text-[#64748B]">Priority P{rendered.priority}</span>
                  </div>
                </div>
              )}

              <form onSubmit={handleSendTest} className="space-y-3 pt-2 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
                <label htmlFor="test-recipient" className="block text-xs font-semibold">
                  Authorized Test Delivery (Synthetic Data)
                </label>
                <input
                  id="test-recipient"
                  type="email"
                  required
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                  placeholder="admin-test@yourdomain.com"
                  className="input-field"
                />
                <button type="submit" disabled={sendingTest} className="btn-primary w-full text-xs">
                  <Send className="w-3.5 h-3.5" />
                  {sendingTest ? 'Dispatching via Brevo...' : 'Send Synthetic Test Email'}
                </button>
                <p className="text-[11px] text-[#64748B]">
                  OTP fields use safe dummy values (`123456` preview / `000000` test send). Rate limited to 10/hour.
                </p>
              </form>
            </div>
          </div>

          {/* Preview Frame */}
          <div className="lg:col-span-8 card-surface p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-[#3F3F46] pb-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setViewportMode('desktop')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                    viewportMode === 'desktop' ? 'bg-[#4F46E5] text-white' : 'text-[#64748B] hover:bg-slate-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" /> Desktop
                </button>
                <button
                  type="button"
                  onClick={() => setViewportMode('mobile')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 ${
                    viewportMode === 'mobile' ? 'bg-[#4F46E5] text-white' : 'text-[#64748B] hover:bg-slate-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" /> Mobile
                </button>
                <button
                  type="button"
                  onClick={() => setSimDark((d) => !d)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 text-[#64748B] hover:bg-slate-100 dark:hover:bg-zinc-800"
                >
                  {simDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                  {simDark ? 'Light Canvas' : 'Dark Sim'}
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setViewSourceTab('html')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 ${
                    viewSourceTab === 'html' ? 'bg-slate-900 text-white dark:bg-zinc-700' : 'text-[#64748B]'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" /> Visual
                </button>
                <button
                  type="button"
                  onClick={() => setViewSourceTab('text')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 ${
                    viewSourceTab === 'text' ? 'bg-slate-900 text-white dark:bg-zinc-700' : 'text-[#64748B]'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5" /> Plain Text
                </button>
              </div>
            </div>

            {rendered && viewSourceTab === 'html' ? (
              <div
                className={`rounded-xl p-4 flex justify-center overflow-x-auto transition-colors ${
                  simDark ? 'bg-[#09090B]' : 'bg-[#EEF2F7]'
                }`}
              >
                <iframe
                  title="Attendify Email Preview"
                  sandbox=""
                  srcDoc={rendered.htmlContent}
                  className={`border-0 rounded-xl bg-white shadow-sm ${
                    viewportMode === 'mobile' ? 'w-[360px] h-[640px]' : 'w-full max-w-[620px] h-[640px]'
                  }`}
                />
              </div>
            ) : (
              <pre className="p-4 rounded-xl elevated-surface text-xs font-mono whitespace-pre-wrap overflow-x-auto">
                {rendered?.textContent ?? ''}
              </pre>
            )}
          </div>
        </div>
      )}

      {/* Delivery Log Table */}
      <div className="card-surface overflow-x-auto">
        <div className="px-4 py-3 border-b border-[#E2E8F0] dark:border-[#3F3F46] flex items-center justify-between">
          <h2 className="text-sm font-semibold">Recent Brevo Delivery Log (Masked Recipients)</h2>
          <span className="text-xs text-[#64748B] flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-[#059669]" /> Zero OTPs or secrets stored
          </span>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F8FAFC] dark:bg-[#18181B] border-b border-[#E2E8F0] dark:border-[#3F3F46] uppercase text-[#64748B]">
            <tr>
              <th className="px-4 py-3">Timestamp</th>
              <th className="px-4 py-3">Recipient</th>
              <th className="px-4 py-3">Template</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Message / Detail</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#3F3F46]">
            {logs.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-[#64748B]">
                  No Brevo deliveries logged yet.
                </td>
              </tr>
            ) : (
              logs.map((item) => (
                <tr key={item.id}>
                  <td className="px-4 py-3 whitespace-nowrap text-[#64748B]">
                    {new Date(item.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                  </td>
                  <td className="px-4 py-3 font-mono">{item.recipient_email}</td>
                  <td className="px-4 py-3 font-mono">{item.template_key}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase ${
                        item.status === 'accepted' || item.status === 'sent' || item.status === 'delivered'
                          ? 'bg-emerald-50 text-[#059669]'
                          : item.status === 'failed' || item.status === 'bounced' || item.status === 'unconfigured'
                            ? 'bg-red-50 text-[#DC2626]'
                            : 'bg-amber-50 text-[#D97706]'
                      }`}
                    >
                      {item.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[#64748B]">{item.error_message ?? item.provider_message_id ?? 'Accepted'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
