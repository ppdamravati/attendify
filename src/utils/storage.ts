import { supabase } from '../lib/supabase';

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']);
const DOC_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
const PRIVATE_PREFIX = 'storage://attendify-private/';

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-60);
}

async function compressImageToDataUrl(file: File, maxDim = 420): Promise<string> {
  if (file.type === 'image/svg+xml') {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.readAsDataURL(file);
    });
  }

  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/webp', 0.85));
      };
      img.onerror = () => reject(new Error('Invalid image file'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export async function uploadPublicMedia(
  file: File,
  folder: 'avatars' | 'branding',
  userId: string
): Promise<{ url: string; warning?: string }> {
  if (!IMAGE_MIMES.has(file.type)) {
    throw new Error('Only PNG, JPG, WebP, or SVG images are allowed.');
  }
  if (file.size > MAX_BYTES) {
    throw new Error('Image must be 5 MB or smaller.');
  }

  const path = `${folder}/${userId}/${Date.now()}-${sanitizeFileName(file.name)}`;
  const { error } = await supabase.storage.from('attendify-public').upload(path, file, {
    upsert: true,
    contentType: file.type,
  });

  if (!error) {
    const { data } = supabase.storage.from('attendify-public').getPublicUrl(path);
    return { url: data.publicUrl };
  }

  // Fallback for avatars/logos if Storage bucket has not been created yet
  const dataUrl = await compressImageToDataUrl(file, folder === 'avatars' ? 320 : 480);
  return {
    url: dataUrl,
    warning: 'Saved directly using compressed preview (run 010_storage_uploads.sql to store files in Supabase Storage bucket).',
  };
}

export async function uploadPrivateDocument(
  file: File,
  folder: 'leaves' | 'evidence',
  userId: string
): Promise<{ url: string }> {
  if (!DOC_MIMES.has(file.type)) {
    throw new Error('Only PDF, PNG, JPG, or WebP files are allowed.');
  }
  if (file.size > MAX_BYTES) {
    throw new Error('Document must be 5 MB or smaller.');
  }

  const path = `${folder}/${userId}/${Date.now()}-${sanitizeFileName(file.name)}`;
  const { error } = await supabase.storage.from('attendify-private').upload(path, file, {
    upsert: false,
    contentType: file.type,
  });

  if (error) {
    throw new Error(
      error.message.toLowerCase().includes('not found')
        ? 'Private storage bucket is not initialized yet. Ask an administrator to run 010_storage_uploads.sql in Supabase.'
        : error.message
    );
  }

  return { url: `${PRIVATE_PREFIX}${path}` };
}

export async function resolveDocumentOpenUrl(storedValue: string): Promise<string> {
  if (storedValue.startsWith(PRIVATE_PREFIX)) {
    const objectPath = storedValue.slice(PRIVATE_PREFIX.length);
    const { data, error } = await supabase.storage.from('attendify-private').createSignedUrl(objectPath, 300);
    if (error || !data?.signedUrl) {
      throw new Error(error?.message ?? 'Could not generate secure document preview URL.');
    }
    return data.signedUrl;
  }
  return storedValue;
}

export function extractUploadedFileName(storedValue: string): string {
  if (!storedValue) return '';
  if (storedValue.startsWith('data:')) return 'Uploaded image';
  const parts = storedValue.split('/');
  const raw = parts[parts.length - 1] ?? 'Uploaded file';
  return raw.replace(/^\d+-/, '');
}
