import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { BrandLogo } from '../ui/BrandLogo';
import {
  fetchLatestAndroidRelease,
  getFallbackAndroidRelease,
  openVerifiedApkDownload,
  type AndroidReleaseInfo,
} from '../../lib/appUpdates';

export function AndroidAppDownloadSection() {
  const [release, setRelease] = useState<AndroidReleaseInfo>(() => getFallbackAndroidRelease());
  const [copiedSha, setCopiedSha] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchLatestAndroidRelease().then((latest) => {
      if (active) {
        setRelease(latest);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleCopySha = async () => {
    try {
      await navigator.clipboard.writeText(release.sha256);
      setCopiedSha(true);
      window.setTimeout(() => setCopiedSha(false), 2000);
    } catch {
      // Clipboard restricted in non-secure test contexts
    }
  };

  return (
    <section
      id="android-app"
      className="py-16 sm:py-20 border-t border-[#E2E8F0] dark:border-[#3F3F46] bg-gradient-to-b from-white via-indigo-50/30 to-white dark:from-[#18181B]/40 dark:via-indigo-950/15 dark:to-[#09090B]"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        <div className="text-center max-w-2xl mx-auto space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] border border-indigo-200/80 dark:border-indigo-800/70 text-xs font-semibold">
            <Smartphone className="w-3.5 h-3.5 animate-pulse" />
            Official Android Release &middot; Direct Verified APK
          </div>
          <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">
            Download Attendify for Android
          </h2>
          <p className="text-sm sm:text-base text-[#64748B] dark:text-[#A1A1AA]">
            Native PresenceGuard live camera scanning, hardware-backed Android Keystore security, and instant attendance push alerts in one lightweight APK. Prefer browser-only access? Use the top banner&apos;s <strong>Install Web PWA</strong> option instead.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Primary Download Card */}
          <div className="lg:col-span-7 card-surface p-6 sm:p-8 flex flex-col justify-between gap-6">
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <BrandLogo showTagline />
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-[#059669] dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-xs font-bold">
                    v{release.versionName} (Build {release.versionCode})
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-slate-100 dark:bg-[#27272A] text-[#0F172A] dark:text-[#FAFAFA] text-xs font-semibold">
                    {release.sizeLabel}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3.5 rounded-xl elevated-surface space-y-1">
                  <p className="text-[#64748B] dark:text-[#A1A1AA] font-medium">Compatibility</p>
                  <p className="font-semibold text-[#0F172A] dark:text-[#FAFAFA]">{release.minAndroidVersion}+</p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA]">Target {release.targetAndroidVersion}</p>
                </div>
                <div className="p-3.5 rounded-xl elevated-surface space-y-1">
                  <p className="text-[#64748B] dark:text-[#A1A1AA] font-medium">APK File Size</p>
                  <p className="font-semibold text-[#0F172A] dark:text-[#FAFAFA] tabular-metrics">{release.sizeLabel}</p>
                  <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA]">{release.sizeBytes.toLocaleString('en-IN')} bytes</p>
                </div>
                <div className="p-3.5 rounded-xl elevated-surface space-y-1">
                  <p className="text-[#64748B] dark:text-[#A1A1AA] font-medium">Release Date</p>
                  <p className="font-semibold text-[#0F172A] dark:text-[#FAFAFA]">{release.publishedAt}</p>
                  <p className="text-[11px] text-[#059669] font-medium">Signed Release APK</p>
                </div>
              </div>

              <div className="space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#4F46E5] dark:text-[#818CF8]">
                  What&apos;s New in v{release.versionName}
                </p>
                <ul className="space-y-2 text-xs sm:text-sm text-[#64748B] dark:text-[#A1A1AA]">
                  {release.releaseNotes.map((note) => (
                    <li key={note} className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <span>{note}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="space-y-4 pt-4 border-t border-[#E2E8F0] dark:border-[#3F3F46]">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void openVerifiedApkDownload(release)}
                  className="btn-primary px-6 py-3 text-sm sm:text-base flex-1 sm:flex-none"
                >
                  <Download className="w-4 h-4" />
                  Download Android App ({release.sizeLabel})
                </button>
                <a
                  href={release.releasePageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary px-4 py-3 text-xs sm:text-sm"
                >
                  <ExternalLink className="w-4 h-4" />
                  GitHub Release &amp; Notes
                </a>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-[#E2E8F0] dark:border-[#3F3F46] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0F172A] dark:text-[#FAFAFA]">
                    <FileCheck2 className="w-3.5 h-3.5 text-[#059669]" />
                    SHA-256 Checksum ({release.fileName})
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopySha()}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#4F46E5] dark:text-[#818CF8] hover:underline"
                  >
                    {copiedSha ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedSha ? 'Copied' : 'Copy SHA-256'}
                  </button>
                </div>
                <p className="font-mono text-[11px] text-[#64748B] dark:text-[#A1A1AA] break-all select-all">
                  {release.sha256}
                </p>
              </div>
            </div>
          </div>

          {/* Installation Guide & Security Assurance Card */}
          <div className="lg:col-span-5 card-surface p-6 sm:p-8 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-[#059669] flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold">Android Installation Guide</h3>
                  <p className="text-xs text-[#64748B] dark:text-[#A1A1AA]">Safe sideload without Play Store</p>
                </div>
              </div>

              <ol className="space-y-3 text-xs sm:text-sm text-[#64748B] dark:text-[#A1A1AA]">
                {[
                  {
                    step: '1',
                    title: 'Download the signed APK',
                    desc: `Tap "Download Android App" to save ${release.fileName} from Attendify’s official HTTPS GitHub Release.`,
                  },
                  {
                    step: '2',
                    title: 'Allow browser installation once',
                    desc: 'Open the downloaded file. If Android prompts, enable "Allow from this source" for your browser in Android Settings.',
                  },
                  {
                    step: '3',
                    title: 'Install & sign in securely',
                    desc: 'Tap Install and open Attendify. Future updates verify the same official signing certificate before replacing.',
                  },
                ].map((item) => (
                  <li key={item.step} className="flex items-start gap-3">
                    <span className="w-6 h-6 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] dark:text-[#818CF8] font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                      {item.step}
                    </span>
                    <div>
                      <p className="font-semibold text-[#0F172A] dark:text-[#FAFAFA]">{item.title}</p>
                      <p className="mt-0.5 leading-relaxed">{item.desc}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#09090B] border border-[#E2E8F0] dark:border-[#3F3F46] space-y-1.5 text-xs">
              <p className="font-semibold text-[#0F172A] dark:text-[#FAFAFA]">Signing Certificate Identity</p>
              <p className="text-[11px] text-[#64748B] dark:text-[#A1A1AA] leading-relaxed">
                Every official Attendify release is signed with the same hardware-verified certificate fingerprint below so updates upgrade in place safely:
              </p>
              <p className="font-mono text-[10px] text-[#64748B] dark:text-[#A1A1AA] break-all">
                SHA-256: {release.signingCertSha256}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
