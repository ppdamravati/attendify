import React, { useRef, useState } from 'react';
import { ExternalLink, FileText, Trash2, Upload } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  extractUploadedFileName,
  resolveDocumentOpenUrl,
  uploadPrivateDocument,
  uploadPublicMedia,
} from '../../utils/storage';

interface FileUploadFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  kind: 'public-image' | 'private-doc';
  folder: 'avatars' | 'branding' | 'leaves' | 'evidence';
  helperText?: string;
}

export function FileUploadField({
  label,
  value,
  onChange,
  kind,
  folder,
  helperText,
}: FileUploadFieldProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const accept = kind === 'public-image' ? 'image/png,image/jpeg,image/webp,image/svg+xml' : 'application/pdf,image/png,image/jpeg,image/webp';

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;

    setUploading(true);
    try {
      if (kind === 'public-image' && (folder === 'avatars' || folder === 'branding')) {
        const res = await uploadPublicMedia(file, folder, user.id);
        onChange(res.url);
        if (res.warning) {
          showToast('Uploaded image', { message: res.warning, variant: 'info' });
        } else {
          showToast('Image uploaded', { variant: 'success' });
        }
      } else if (kind === 'private-doc' && (folder === 'leaves' || folder === 'evidence')) {
        const res = await uploadPrivateDocument(file, folder, user.id);
        onChange(res.url);
        showToast('Document uploaded securely', { variant: 'success' });
      }
    } catch (err) {
      showToast('Upload failed', {
        message: err instanceof Error ? err.message : 'Unable to upload file.',
        variant: 'error',
      });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-2">
      <label className="block text-xs font-semibold">{label}</label>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        onChange={(e) => void handleFileChange(e)}
        className="hidden"
      />

      {value ? (
        <div className="p-3 rounded-xl border border-[#E2E8F0] dark:border-[#3F3F46] elevated-surface flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {kind === 'public-image' ? (
              <img src={value} alt={label} className="w-11 h-11 rounded-lg object-cover border border-[#E2E8F0]" />
            ) : (
              <div className="w-10 h-10 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-[#4F46E5] flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate">{extractUploadedFileName(value)}</p>
              <p className="text-[11px] text-[#059669]">Ready to save</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              className="btn-secondary text-xs px-2.5 py-1.5 min-h-[34px]"
            >
              Replace
            </button>
            <button
              type="button"
              onClick={() => onChange('')}
              title="Remove file"
              className="p-1.5 rounded-lg text-[#DC2626] hover:bg-red-50 dark:hover:bg-red-950/40"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="w-full p-4 rounded-xl border-2 border-dashed border-[#E2E8F0] dark:border-[#3F3F46] hover:border-[#4F46E5] transition-colors flex flex-col items-center justify-center gap-1.5 text-center"
        >
          <Upload className="w-5 h-5 text-[#4F46E5]" />
          <span className="text-xs font-semibold">
            {uploading ? 'Uploading...' : kind === 'public-image' ? 'Click to upload image' : 'Click to upload supporting document'}
          </span>
          <span className="text-[11px] text-[#64748B]">
            {helperText ?? (kind === 'public-image' ? 'PNG, JPG, WebP or SVG up to 5 MB' : 'PDF, PNG, JPG or WebP up to 5 MB')}
          </span>
        </button>
      )}
    </div>
  );
}

export function DocumentLinkButton({
  value,
  label = 'View Supporting Document',
}: {
  value: string;
  label?: string;
}) {
  const { showToast } = useToast();
  const [opening, setOpening] = useState(false);

  const handleOpen = async () => {
    setOpening(true);
    try {
      const targetUrl = await resolveDocumentOpenUrl(value);
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast('Unable to open document', {
        message: err instanceof Error ? err.message : 'Preview failed.',
        variant: 'error',
      });
    } finally {
      setOpening(false);
    }
  };

  return (
    <button
      type="button"
      disabled={opening}
      onClick={() => void handleOpen()}
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4F46E5] hover:underline"
    >
      <FileText className="w-3.5 h-3.5" />
      <span>{opening ? 'Opening...' : label}</span>
      <ExternalLink className="w-3 h-3" />
    </button>
  );
}
