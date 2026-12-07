import net from 'node:net';

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const KNOWN_MEDIA_HOST_SUFFIXES = [
  'youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'tiktok.com',
  'twitch.tv',
  'kick.com',
  'vimeo.com',
  'dailymotion.com',
  'soundcloud.com',
  'reddit.com',
  'redd.it',
  'facebook.com',
  'fb.watch',
  'bilibili.com',
  'rumble.com',
  'odysee.com',
  'bandcamp.com',
  'loom.com',
  'streamable.com',
  'ted.com',
];

const DIRECT_FILE_EXTS = new Set([
  '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.zst', '.iso', '.img',
  '.exe', '.msi', '.msix', '.apk', '.dmg', '.deb', '.rpm', '.appimage', '.bin',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.epub', '.csv',
  '.mp4', '.mkv', '.webm', '.avi', '.mov', '.mp3', '.m4a', '.flac', '.wav', '.ogg',
  '.jpg', '.jpeg', '.png', '.webp', '.gif',
]);

const STREAM_MANIFEST_EXTS = new Set(['.m3u8', '.mpd']);

const ALLOWED_THUMBNAIL_HOSTS = new Set([
  'i.ytimg.com',
  'i9.ytimg.com',
  'img.youtube.com',
  'yt3.ggpht.com',
  'lh3.googleusercontent.com',
  'pbs.twimg.com',
  'static-cdn.jtvnw.net',
  'i.vimeocdn.com',
  'i1.sndcdn.com',
]);

const ALLOWED_MODES = new Set(['video', 'audio', 'video_only']);
const ALLOWED_RESOLUTIONS = new Set(['best', '2160', '1440', '1080', '720', '480', '360', '240', '144']);
const ALLOWED_FPS = new Set(['auto', '60', '30']);
const ALLOWED_VIDEO_CODECS = new Set(['auto', 'avc', 'vp9', 'av1']);
const ALLOWED_CONTAINERS = new Set(['mp4', 'mkv', 'webm']);
const ALLOWED_AUDIO_FORMATS = new Set(['mp3', 'm4a', 'opus', 'flac', 'wav']);
const ALLOWED_AUDIO_BITRATES = new Set(['best', '320', '256', '192', '128', '96']);
const ALLOWED_SUBTITLE_MODES = new Set(['none', 'embed', 'separate']);
const ALLOWED_SUBTITLE_FORMATS = new Set(['srt', 'vtt', 'ass']);
const ALLOWED_COOKIES = new Set(['none', 'chrome', 'edge', 'firefox', 'brave', 'opera']);
const ALLOWED_CATEGORIES = new Set(['auto', 'video', 'audio', 'compressed', 'programs', 'documents', 'images', 'other']);
const ALLOWED_SPONSORBLOCK = new Set([
  'sponsor',
  'intro',
  'outro',
  'selfpromo',
  'interaction',
  'music_offtopic',
  'preview',
  'filler',
]);

const FORMAT_ID_RE = /^[a-zA-Z0-9._-]{1,32}$/;
const LANG_CODE_RE = /^[a-zA-Z0-9._-]{1,24}$/;
const RESERVED_WIN_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

export function isPrivateOrLoopbackHost(hostname) {
  const allowLocal = process.env.ALLOW_LOCALHOST_DOWNLOADS === '1';
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (allowLocal && (host === '127.0.0.1' || host === 'localhost' || host === '::1')) {
    return false;
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::'
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const [a, b] = host.split('.').map(Number);
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  } else if (ipVersion === 6) {
    const lower = host.toLowerCase();
    if (
      lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.')
    ) {
      return true;
    }
  }
  return false;
}

export function validatePublicHttpUrl(rawInput) {
  if (typeof rawInput !== 'string') {
    return { valid: false, error: 'Geçerli bir HTTP/HTTPS bağlantısı girin.' };
  }
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 4096) {
    return { valid: false, error: 'Geçerli bir bağlantı girin.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Bağlantı formatı geçersiz. https://... şeklinde olmalı.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Yalnızca HTTP veya HTTPS bağlantıları desteklenir.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || isPrivateOrLoopbackHost(host)) {
    return { valid: false, error: 'Yerel ağ veya dahili adresler güvenlik nedeniyle engellendi.' };
  }

  const extMatch = parsed.pathname.toLowerCase().match(/(\.[a-z0-9]{2,8})$/);
  const ext = extMatch ? extMatch[1] : '';
  const isYouTube = YOUTUBE_HOSTS.has(host);
  const isKnownMediaSite = KNOWN_MEDIA_HOST_SUFFIXES.some(
    (s) => host === s || host.endsWith(`.${s}`)
  );
  const isStreamManifest = STREAM_MANIFEST_EXTS.has(ext);
  const looksLikeDirectFile = !isKnownMediaSite && DIRECT_FILE_EXTS.has(ext);

  let videoId = null;
  const playlistId = isYouTube ? parsed.searchParams.get('list') || null : null;
  if (isYouTube) {
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      videoId = parsed.pathname.split('/').filter(Boolean)[0] || null;
    } else if (parsed.pathname === '/watch') {
      videoId = parsed.searchParams.get('v');
    } else if (/^\/(shorts|live|embed|v)\/([^/?#]+)/.test(parsed.pathname)) {
      videoId = parsed.pathname.match(/^\/(shorts|live|embed|v)\/([^/?#]+)/)?.[2] || null;
    }
  }

  const isPlaylistOnly = isYouTube && !videoId && Boolean(playlistId) && parsed.pathname === '/playlist';
  const kindHint = isStreamManifest
    ? 'stream'
    : isKnownMediaSite
      ? 'media'
      : looksLikeDirectFile
        ? 'file'
        : 'unknown';

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    host,
    ext,
    isYouTube,
    isKnownMediaSite,
    isStreamManifest,
    looksLikeDirectFile,
    kindHint,
    videoId,
    playlistId,
    hasPlaylist: Boolean(playlistId),
    isPlaylistOnly,
  };
}

export function validateYouTubeUrl(rawInput) {
  const check = validatePublicHttpUrl(rawInput);
  if (!check.valid) return check;
  if (!check.isYouTube) {
    return { valid: false, error: 'Yalnızca YouTube bağlantıları (youtube.com, youtu.be, music.youtube.com) desteklenir.' };
  }
  if (!check.videoId && !check.isPlaylistOnly) {
    return { valid: false, error: 'Bu bağlantıda indirilebilir bir video veya oynatma listesi bulunamadı.' };
  }
  return check;
}

export function validateThumbnailUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (isPrivateOrLoopbackHost(host)) return null;
    if (!ALLOWED_THUMBNAIL_HOSTS.has(host)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeForwardedHeaders(rawHeaders) {
  if (!rawHeaders || typeof rawHeaders !== 'object') return {};
  const clean = {};
  const stripCrlf = (v) => String(v).replace(/[\r\n]/g, '').trim();

  if (typeof rawHeaders.referer === 'string' && rawHeaders.referer.trim()) {
    const ref = stripCrlf(rawHeaders.referer).slice(0, 2048);
    if (/^https?:\/\//i.test(ref)) clean.referer = ref;
  }
  if (typeof rawHeaders.userAgent === 'string' && rawHeaders.userAgent.trim()) {
    clean.userAgent = stripCrlf(rawHeaders.userAgent).slice(0, 512);
  }
  if (typeof rawHeaders.cookie === 'string' && rawHeaders.cookie.trim()) {
    clean.cookie = stripCrlf(rawHeaders.cookie).slice(0, 16_384);
  }
  if (Array.isArray(rawHeaders.cookies) && rawHeaders.cookies.length > 0) {
    clean.cookies = rawHeaders.cookies
      .filter((c) => c && typeof c.domain === 'string' && typeof c.name === 'string')
      .slice(0, 200)
      .map((c) => ({
        domain: stripCrlf(c.domain),
        path: stripCrlf(c.path || '/'),
        secure: Boolean(c.secure),
        expirationDate: Number.isFinite(c.expirationDate) ? Math.floor(c.expirationDate) : 0,
        name: stripCrlf(c.name),
        value: stripCrlf(c.value || ''),
      }));
  }
  return clean;
}

export function parseTimecode(value) {
  if (value === undefined || value === null || value === '') return null;
  const str = String(value).trim();
  if (!str) return null;

  if (/^\d+(\.\d+)?$/.test(str)) {
    const n = Number(str);
    return Number.isFinite(n) && n >= 0 ? n : NaN;
  }

  const parts = str.split(':');
  if (parts.length < 2 || parts.length > 3) return NaN;

  const nums = parts.map((p, idx) => {
    const re = idx === parts.length - 1 ? /^\d{1,2}(\.\d+)?$/ : /^\d{1,3}$/;
    return re.test(p) ? Number(p) : NaN;
  });
  if (nums.some((n) => !Number.isFinite(n))) return NaN;

  if (nums.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return NaN;
    return m * 60 + s;
  }

  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return NaN;
  return h * 3600 + m * 60 + s;
}

export function formatTimecode(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const frac = seconds - total;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const fracStr = frac > 0.001 ? `.${Math.round(frac * 10)}` : '';
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${fracStr}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${fracStr}`;
}

export function sanitizeFilename(rawName) {
  if (typeof rawName !== 'string') return '';
  let cleaned = rawName
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');

  if (!cleaned) return '';
  if (RESERVED_WIN_NAMES.test(cleaned)) {
    cleaned = `${cleaned}_video`;
  }
  return cleaned.slice(0, 140).trim();
}

export function validateHttpDownloadConfig(body, defaults = {}) {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Geçersiz dosya indirme yapılandırması.' };
  }

  const urlCheck = validatePublicHttpUrl(body.url);
  if (!urlCheck.valid) return { valid: false, error: urlCheck.error };

  const rawConns = Number(body.connections ?? defaults.defaultConnections ?? 8);
  const connections = Number.isFinite(rawConns) ? Math.max(1, Math.min(16, Math.round(rawConns))) : 8;

  const rawLimit = Number(body.speedLimitKbps ?? defaults.speedLimitKbps ?? 0);
  const speedLimitKbps = Number.isFinite(rawLimit) ? Math.max(0, Math.min(1_000_000, Math.round(rawLimit))) : 0;

  const category = ALLOWED_CATEGORIES.has(body.category) ? body.category : 'auto';

  return {
    valid: true,
    config: {
      engine: 'http',
      url: urlCheck.normalizedUrl,
      title: typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '',
      customFilename: sanitizeFilename(body.customFilename || body.filename || ''),
      connections,
      speedLimitKbps,
      category,
      headers: sanitizeForwardedHeaders(body.headers),
    },
  };
}

export function validateDownloadConfig(body, defaults = {}) {
  if (!body || typeof body !== 'object') {
    return { valid: false, error: 'Geçersiz indirme yapılandırması.' };
  }

  if (body.engine === 'http') {
    return validateHttpDownloadConfig(body, defaults);
  }

  const urlCheck = validatePublicHttpUrl(body.url);
  if (!urlCheck.valid) {
    return { valid: false, error: urlCheck.error };
  }
  if (urlCheck.isPlaylistOnly) {
    return { valid: false, error: 'Lütfen oynatma listesinden indirmek istediğiniz videoyu seçin.' };
  }

  const mode = ALLOWED_MODES.has(body.mode) ? body.mode : 'video';
  const resolution = ALLOWED_RESOLUTIONS.has(String(body.resolution || 'best'))
    ? String(body.resolution || 'best')
    : 'best';
  const fps = ALLOWED_FPS.has(String(body.fps || 'auto')) ? String(body.fps || 'auto') : 'auto';
  const videoCodec = ALLOWED_VIDEO_CODECS.has(body.videoCodec) ? body.videoCodec : 'auto';
  const container = ALLOWED_CONTAINERS.has(body.container) ? body.container : 'mp4';
  const audioFormat = ALLOWED_AUDIO_FORMATS.has(body.audioFormat) ? body.audioFormat : 'mp3';
  const audioBitrate = ALLOWED_AUDIO_BITRATES.has(String(body.audioBitrate || 'best'))
    ? String(body.audioBitrate || 'best')
    : 'best';

  const audioTrackId =
    typeof body.audioTrackId === 'string' && FORMAT_ID_RE.test(body.audioTrackId.trim())
      ? body.audioTrackId.trim()
      : null;

  const rawVideoFormatId =
    typeof body.rawVideoFormatId === 'string' && FORMAT_ID_RE.test(body.rawVideoFormatId.trim())
      ? body.rawVideoFormatId.trim()
      : null;

  const rawAudioFormatId =
    typeof body.rawAudioFormatId === 'string' && FORMAT_ID_RE.test(body.rawAudioFormatId.trim())
      ? body.rawAudioFormatId.trim()
      : null;

  const useRawFormats = Boolean(body.useRawFormats && (rawVideoFormatId || rawAudioFormatId));

  const trimStart = parseTimecode(body.trimStart);
  const trimEnd = parseTimecode(body.trimEnd);
  if (Number.isNaN(trimStart)) {
    return { valid: false, error: 'Başlangıç zamanı geçersiz (örn. 00:30 veya 01:15:00).' };
  }
  if (Number.isNaN(trimEnd)) {
    return { valid: false, error: 'Bitiş zamanı geçersiz (örn. 02:45 veya 01:20:00).' };
  }
  if (trimStart !== null && trimEnd !== null && trimEnd <= trimStart) {
    return { valid: false, error: 'Bitiş zamanı başlangıç zamanından büyük olmalıdır.' };
  }

  const subtitleMode = ALLOWED_SUBTITLE_MODES.has(body.subtitleMode) ? body.subtitleMode : 'none';
  const subtitleFormat = ALLOWED_SUBTITLE_FORMATS.has(body.subtitleFormat) ? body.subtitleFormat : 'srt';
  const subtitleLangs = Array.isArray(body.subtitleLangs)
    ? body.subtitleLangs
        .filter((l) => typeof l === 'string' && LANG_CODE_RE.test(l.trim()))
        .map((l) => l.trim())
        .slice(0, 5)
    : [];

  const sponsorBlockRemove = Array.isArray(body.sponsorBlockRemove)
    ? [...new Set(body.sponsorBlockRemove.filter((cat) => ALLOWED_SPONSORBLOCK.has(cat)))]
    : [];

  const cookiesFromBrowser = ALLOWED_COOKIES.has(body.cookiesFromBrowser)
    ? body.cookiesFromBrowser
    : 'none';

  const rawLimit = Number(body.speedLimitKbps ?? defaults.speedLimitKbps ?? 0);
  const speedLimitKbps = Number.isFinite(rawLimit) ? Math.max(0, Math.min(1_000_000, Math.round(rawLimit))) : 0;

  return {
    valid: true,
    config: {
      engine: 'media',
      url: urlCheck.normalizedUrl,
      videoId: urlCheck.videoId,
      title: typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '',
      thumbnail: validateThumbnailUrl(body.thumbnail) || null,
      mode,
      resolution,
      fps,
      videoCodec,
      container,
      audioFormat,
      audioBitrate,
      audioTrackId,
      useRawFormats,
      rawVideoFormatId,
      rawAudioFormatId,
      trimStart,
      trimEnd,
      forceKeyframes: Boolean(body.forceKeyframes),
      subtitleMode,
      subtitleLangs,
      subtitleFormat,
      includeAutoSubs: Boolean(body.includeAutoSubs),
      embedThumbnail: Boolean(body.embedThumbnail),
      embedMetadata: body.embedMetadata !== false,
      embedChapters: body.embedChapters !== false,
      sponsorBlockRemove,
      customFilename: sanitizeFilename(body.customFilename || ''),
      cookiesFromBrowser,
      speedLimitKbps,
      headers: sanitizeForwardedHeaders(body.headers),
    },
  };
}
