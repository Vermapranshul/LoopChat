import JSZip from 'jszip';
import { compressImage } from '@/lib/compressImage';

export type ChatAttachmentKind = 'image' | 'video' | 'audio' | 'document' | 'location';

export interface UploadedChatMedia {
  url: string;
  kind: Exclude<ChatAttachmentKind, 'location'>;
  name: string;
  size: number;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function classifyFileKind(file: File): Exclude<ChatAttachmentKind, 'location'> {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('audio/')) return 'audio';

  const lower = file.name.toLowerCase();
  if (/\.(png|jpe?g|gif|webp|avif|bmp|heic)$/i.test(lower)) return 'image';
  if (/\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(lower)) return 'video';
  if (/\.(mp3|wav|ogg|m4a|aac|flac|opus)$/i.test(lower)) return 'audio';
  return 'document';
}

export function detectMessageMediaKind(
  mediaUrl?: string | null,
  content?: string
): ChatAttachmentKind | null {
  if (!mediaUrl) return null;
  const lowerUrl = mediaUrl.toLowerCase();
  const text = content || '';

  if (lowerUrl.includes('google.com/maps') || text.startsWith('📍')) {
    return 'location';
  }
  if (
    /\.(mp3|wav|ogg|m4a|aac|flac|opus)(\?|$)/i.test(lowerUrl) ||
    text.startsWith('🎵 ') ||
    text.startsWith('Voice note')
  ) {
    return 'audio';
  }
  if (
    lowerUrl.includes('/video/upload/') ||
    /\.(mp4|mov|webm|mkv|avi|m4v)(\?|$)/i.test(lowerUrl)
  ) {
    return 'video';
  }
  if (
    lowerUrl.includes('/image/upload/') ||
    /\.(png|jpe?g|gif|webp|avif|bmp)(\?|$)/i.test(lowerUrl)
  ) {
    return 'image';
  }
  return 'document';
}

export async function uploadChatMediaToCloudinary(file: File): Promise<UploadedChatMedia> {
  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const uploadPreset =
    process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET || 'LoopChat_avatars';

  if (!cloudName) {
    throw new Error('Cloudinary cloud name is not configured');
  }

  const kind = classifyFileKind(file);
  let fileToUpload = file;
  if (kind === 'image' && file.type !== 'image/gif') {
    fileToUpload = await compressImage(file, 1440, 0.85);
  }

  const formData = new FormData();
  formData.append('file', fileToUpload);
  formData.append('upload_preset', uploadPreset);
  formData.append(
    'folder',
    process.env.NEXT_PUBLIC_CLOUDINARY_CHAT_FOLDER || 'LoopChat/chat_media'
  );

  const res = await fetch(
    `https://api-ap.cloudinary.com/v1_1/${cloudName}/auto/upload`,
    {
      method: 'POST',
      body: formData,
    }
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || 'Failed to upload file');
  }

  const data = (await res.json()) as { secure_url?: string };
  if (!data.secure_url) {
    throw new Error('Upload succeeded but no URL returned');
  }

  return {
    url: data.secure_url,
    kind,
    name: file.name,
    size: file.size,
  };
}

export async function downloadMediaFile(url: string, suggestedName?: string): Promise<void> {
  const cleanNameFromUrl = (() => {
    try {
      const pathname = new URL(url).pathname;
      const last = pathname.split('/').pop();
      return last ? decodeURIComponent(last) : 'download';
    } catch {
      return 'download';
    }
  })();

  const filename = suggestedName?.trim() || cleanNameFromUrl;

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Download failed');
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export async function zipFolderFiles(files: File[], fallbackName = 'folder'): Promise<File> {
  const zip = new JSZip();
  let rootName = fallbackName;

  const validFiles = files.filter((f) => !f.name.startsWith('.DS_Store'));
  const targetFiles = validFiles.length > 0 ? validFiles : files;

  const firstRel = targetFiles[0]?.webkitRelativePath;
  if (firstRel && firstRel.includes('/')) {
    rootName = firstRel.split('/')[0] || fallbackName;
  }

  for (const file of targetFiles) {
    const entryPath = file.webkitRelativePath || `${rootName}/${file.name}`;
    zip.file(entryPath, file);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return new File([blob], `${rootName}.zip`, { type: 'application/zip' });
}
