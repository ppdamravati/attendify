import { CheckCircle2, Download, ShieldCheck } from 'lucide-react';
import { Modal } from '../ui/Modal';
import {
  openVerifiedApkDownload,
  type AndroidReleaseInfo,
  type InstalledAndroidAppInfo,
} from '../../lib/appUpdates';

interface AndroidUpdateModalProps {
  isOpen: boolean;
  installed: InstalledAndroidAppInfo | null;
  latest: AndroidReleaseInfo | null;
  onDismiss: () => void;
}

export function AndroidUpdateModal({
  isOpen,
  installed,
  latest,
  onDismiss,
}: AndroidUpdateModalProps) {
  if (!isOpen || !latest || !installed) {
    return null;
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={latest.mandatory ? () => undefined : onDismiss}
      title={`Attendify v${latest.versionName} Available`}
      subtitle={`Installed: v${installed.versionName} (Build ${installed.versionCode}) → Latest: v${latest.versionName} (Build ${latest.versionCode})`}
      footer={
        <>
          {!latest.mandatory && (
            <button type="button" onClick={onDismiss} className="btn-secondary">
              Remind Me Later
            </button>
          )}
          <button
            type="button"
            onClick={() => void openVerifiedApkDownload(latest)}
            className="btn-primary"
          >
            <Download className="w-4 h-4" />
            Download Update ({latest.sizeLabel})
          </button>
        </>
      }
    >
      <div className="space-y-4 text-xs sm:text-sm">
        <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
          <p className="text-xs text-[#0F172A] dark:text-[#FAFAFA] leading-relaxed">
            Verified signing identity match. Android OS will confirm your explicit approval and existing signing key before updating in place.
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-[#A1A1AA]">
            Release Highlights
          </p>
          <ul className="space-y-1.5 text-xs text-[#64748B] dark:text-[#A1A1AA]">
            {latest.releaseNotes.map((note) => (
              <li key={note} className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#059669] shrink-0 mt-0.5" />
                <span>{note}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#09090B] border border-[#E2E8F0] dark:border-[#3F3F46]">
          <p className="text-[11px] font-semibold text-[#64748B] dark:text-[#A1A1AA]">APK SHA-256</p>
          <p className="font-mono text-[10px] break-all text-[#0F172A] dark:text-[#FAFAFA]">{latest.sha256}</p>
        </div>
      </div>
    </Modal>
  );
}
