import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const CATEGORIES = [
  { id: 'video', label: 'Videolar', folder: 'Videolar' },
  { id: 'audio', label: 'Müzik', folder: 'Muzik' },
  { id: 'compressed', label: 'Sıkıştırılmış', folder: 'Sikistirilmis' },
  { id: 'programs', label: 'Programlar', folder: 'Programlar' },
  { id: 'documents', label: 'Belgeler', folder: 'Belgeler' },
  { id: 'images', label: 'Görseller', folder: 'Gorseller' },
  { id: 'other', label: 'Diğer', folder: 'Diger' },
];

const EXT_CATEGORY_MAP = new Map([
  // Video
  ['.mp4', 'video'], ['.mkv', 'video'], ['.webm', 'video'], ['.avi', 'video'],
  ['.mov', 'video'], ['.flv', 'video'], ['.wmv', 'video'], ['.m4v', 'video'],
  ['.ts', 'video'], ['.3gp', 'video'],
  // Audio
  ['.mp3', 'audio'], ['.m4a', 'audio'], ['.opus', 'audio'], ['.flac', 'audio'],
  ['.wav', 'audio'], ['.ogg', 'audio'], ['.aac', 'audio'], ['.wma', 'audio'],
  // Compressed
  ['.zip', 'compressed'], ['.rar', 'compressed'], ['.7z', 'compressed'],
  ['.tar', 'compressed'], ['.gz', 'compressed'], ['.bz2', 'compressed'],
  ['.xz', 'compressed'], ['.zst', 'compressed'], ['.iso', 'compressed'],
  ['.img', 'compressed'],
  // Programs
  ['.exe', 'programs'], ['.msi', 'programs'], ['.msix', 'programs'],
  ['.apk', 'programs'], ['.dmg', 'programs'], ['.deb', 'programs'],
  ['.rpm', 'programs'], ['.appimage', 'programs'], ['.bin', 'programs'],
  // Documents
  ['.pdf', 'documents'], ['.doc', 'documents'], ['.docx', 'documents'],
  ['.xls', 'documents'], ['.xlsx', 'documents'], ['.ppt', 'documents'],
  ['.pptx', 'documents'], ['.txt', 'documents'], ['.csv', 'documents'],
  ['.epub', 'documents'], ['.md', 'documents'], ['.srt', 'documents'],
  ['.vtt', 'documents'],
  // Images
  ['.jpg', 'images'], ['.jpeg', 'images'], ['.png', 'images'], ['.webp', 'images'],
  ['.gif', 'images'], ['.svg', 'images'], ['.bmp', 'images'], ['.avif', 'images'],
]);

const MIME_EXT_MAP = new Map([
  ['application/zip', '.zip'],
  ['application/x-zip-compressed', '.zip'],
  ['application/x-rar-compressed', '.rar'],
  ['application/vnd.rar', '.rar'],
  ['application/x-7z-compressed', '.7z'],
  ['application/gzip', '.gz'],
  ['application/x-tar', '.tar'],
  ['application/pdf', '.pdf'],
  ['application/x-msdownload', '.exe'],
  ['application/x-msi', '.msi'],
  ['application/vnd.android.package-archive', '.apk'],
  ['application/x-iso9660-image', '.iso'],
  ['video/mp4', '.mp4'],
  ['video/webm', '.webm'],
  ['video/x-matroska', '.mkv'],
  ['video/quicktime', '.mov'],
  ['audio/mpeg', '.mp3'],
  ['audio/mp4', '.m4a'],
  ['audio/ogg', '.ogg'],
  ['audio/opus', '.opus'],
  ['audio/flac', '.flac'],
  ['audio/wav', '.wav'],
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
  ['text/plain', '.txt'],
  ['application/json', '.json'],
]);

export function detectCategory(filename = '', contentType = '', forcedMode = null) {
  if (forcedMode === 'audio') return 'audio';
  if (forcedMode === 'video' || forcedMode === 'video_only') return 'video';

  const ext = path.extname(String(filename)).toLowerCase();
  if (ext && EXT_CATEGORY_MAP.has(ext)) {
    return EXT_CATEGORY_MAP.get(ext);
  }

  const mime = String(contentType).split(';')[0].trim().toLowerCase();
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) return 'images';
  if (mime.includes('zip') || mime.includes('compressed') || mime.includes('tar') || mime.includes('gzip')) {
    return 'compressed';
  }
  if (mime.includes('pdf') || mime.includes('document') || mime.includes('spreadsheet') || mime.startsWith('text/')) {
    return 'documents';
  }
  if (mime.includes('msdownload') || mime.includes('executable') || mime.includes('msi')) {
    return 'programs';
  }
  return 'other';
}

export function getCategoryMeta(categoryId) {
  return CATEGORIES.find((c) => c.id === categoryId) || CATEGORIES[CATEGORIES.length - 1];
}

export function extensionFromMime(contentType = '') {
  const mime = String(contentType).split(';')[0].trim().toLowerCase();
  return MIME_EXT_MAP.get(mime) || '';
}

export function parseContentDispositionFilename(headerValue) {
  if (!headerValue || typeof headerValue !== 'string') return null;

  // RFC 5987 filename*=UTF-8''...
  const starMatch = headerValue.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')?([^;\r\n]+)/i);
  if (starMatch?.[1]) {
    try {
      return decodeURIComponent(starMatch[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      return starMatch[1].trim().replace(/^["']|["']$/g, '');
    }
  }

  const plainMatch = headerValue.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i);
  const raw = plainMatch?.[1] || plainMatch?.[2];
  if (raw) {
    return raw.trim().replace(/^["']|["']$/g, '');
  }
  return null;
}

export function resolveUniqueFilePath(dir, filename) {
  fs.mkdirSync(dir, { recursive: true });
  const parsed = path.parse(filename);
  let candidate = path.join(dir, filename);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${parsed.name} (${counter})${parsed.ext}`);
    counter++;
  }
  return candidate;
}

export function moveFileSafe(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch {
    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
  }
}

export function revealInFileManager(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    throw new Error('Dosya diskte bulunamadı.');
  }
  const abs = path.resolve(filePath);
  if (process.platform === 'win32') {
    execFile('explorer.exe', [`/select,${abs}`], { windowsHide: false }, () => {});
  } else if (process.platform === 'darwin') {
    execFile('open', ['-R', abs], () => {});
  } else {
    execFile('xdg-open', [path.dirname(abs)], () => {});
  }
}
