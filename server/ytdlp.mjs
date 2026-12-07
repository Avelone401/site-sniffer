import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buildChildEnv, resolveBinaries } from './binaries.mjs';
import { formatTimecode, sanitizeFilename } from './validation.mjs';

const execFileAsync = promisify(execFile);

export function writeTempNetscapeCookies(cookies = []) {
  if (!Array.isArray(cookies) || cookies.length === 0) return null;
  const lines = ['# Netscape HTTP Cookie File'];
  for (const c of cookies) {
    if (!c?.domain || !c?.name) continue;
    const domain = c.domain.startsWith('.') ? c.domain : `.${c.domain}`;
    const includeSub = 'TRUE';
    const cookiePath = c.path || '/';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const expiry = Number.isFinite(c.expirationDate) && c.expirationDate > 0 ? Math.floor(c.expirationDate) : 0;
    lines.push(`${domain}\t${includeSub}\t${cookiePath}\t${secure}\t${expiry}\t${c.name}\t${c.value ?? ''}`);
  }
  if (lines.length <= 1) return null;
  const tmpFile = path.join(os.tmpdir(), `studio-idm-ck-${crypto.randomBytes(6).toString('hex')}.txt`);
  fs.writeFileSync(tmpFile, lines.join('\n') + '\n', { encoding: 'utf8', mode: 0o600 });
  return tmpFile;
}

export function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup error
  }
}

export function normalizeVideoCodec(vcodec) {
  if (!vcodec || vcodec === 'none') return 'none';
  const lower = vcodec.toLowerCase();
  if (lower.startsWith('av01')) return 'av1';
  if (lower.startsWith('vp09') || lower.startsWith('vp9')) return 'vp9';
  if (lower.startsWith('avc1') || lower.startsWith('h264')) return 'avc';
  if (lower.startsWith('hev1') || lower.startsWith('hvc1')) return 'hevc';
  return lower.split('.')[0];
}

export function normalizeAudioCodec(acodec) {
  if (!acodec || acodec === 'none') return 'none';
  const lower = acodec.toLowerCase();
  if (lower.startsWith('opus')) return 'opus';
  if (lower.startsWith('mp4a')) return 'aac';
  if (lower.startsWith('mp3')) return 'mp3';
  if (lower.startsWith('flac')) return 'flac';
  return lower.split('.')[0];
}

function estimateSizeBytes(format, durationSec) {
  if (Number.isFinite(format.filesize) && format.filesize > 0) return format.filesize;
  if (Number.isFinite(format.filesize_approx) && format.filesize_approx > 0) return format.filesize_approx;
  const bitrateKbps = format.vbr || format.abr || format.tbr;
  if (Number.isFinite(bitrateKbps) && bitrateKbps > 0 && Number.isFinite(durationSec) && durationSec > 0) {
    return Math.round((bitrateKbps * 1000 * durationSec) / 8);
  }
  return null;
}

function pickBestThumbnail(raw) {
  if (Array.isArray(raw.thumbnails) && raw.thumbnails.length > 0) {
    const preferred = [...raw.thumbnails]
      .filter((t) => typeof t?.url === 'string' && t.url.startsWith('https://'))
      .sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0));
    const nonWebpHigh = preferred.find((t) => !t.url.includes('.webp') && (t.width || 0) >= 640);
    return nonWebpHigh?.url || preferred[0]?.url || raw.thumbnail || null;
  }
  return raw.thumbnail || null;
}

function parseSubtitlesMap(manualMap = {}, autoMap = {}) {
  const result = [];
  const seen = new Set();

  const pushEntry = (code, entries, isAuto) => {
    if (!code || code === 'live_chat') return;
    const key = `${code}:${isAuto ? 'auto' : 'manual'}`;
    if (seen.has(key)) return;
    seen.add(key);
    const first = Array.isArray(entries) ? entries[0] : null;
    result.push({ code, name: first?.name || code, isAuto });
  };

  for (const [code, entries] of Object.entries(manualMap || {})) {
    pushEntry(code, entries, false);
  }
  for (const [code, entries] of Object.entries(autoMap || {})) {
    if (!manualMap?.[code]) pushEntry(code, entries, true);
  }

  const priority = (item) => {
    const c = item.code.toLowerCase();
    let score = item.isAuto ? 50 : 0;
    if (c === 'tr' || c.startsWith('tr-')) score -= 30;
    else if (c === 'en' || c === 'en-orig' || c.startsWith('en-')) score -= 20;
    return score;
  };

  return result.sort((a, b) => priority(a) - priority(b) || a.name.localeCompare(b.name));
}

export function parseVideoInfo(raw) {
  const duration = Number.isFinite(raw.duration) ? raw.duration : 0;
  const formats = Array.isArray(raw.formats) ? raw.formats : [];

  const videoStreams = [];
  const audioStreams = [];
  const rawFormats = [];

  for (const f of formats) {
    if (!f || !f.format_id) continue;
    if (f.ext === 'mhtml' || f.protocol === 'mhtml') continue;
    const hasVideo = Boolean(f.vcodec && f.vcodec !== 'none' && f.height);
    const hasAudio = Boolean(f.acodec && f.acodec !== 'none');
    if (!hasVideo && !hasAudio) continue;

    const vcodec = normalizeVideoCodec(f.vcodec);
    const acodec = normalizeAudioCodec(f.acodec);
    const sizeBytes = estimateSizeBytes(f, duration);
    const fps = Number.isFinite(f.fps) ? Math.round(f.fps) : null;
    const isHdr = Boolean(f.dynamic_range && f.dynamic_range !== 'SDR');

    const cleaned = {
      formatId: String(f.format_id),
      ext: f.ext || 'unknown',
      hasVideo,
      hasAudio,
      height: f.height || null,
      width: f.width || null,
      fps,
      vcodec,
      acodec,
      vbr: Number.isFinite(f.vbr) ? Math.round(f.vbr) : null,
      abr: Number.isFinite(f.abr) ? Math.round(f.abr) : null,
      tbr: Number.isFinite(f.tbr) ? Math.round(f.tbr) : null,
      dynamicRange: f.dynamic_range || 'SDR',
      isHdr,
      sizeBytes,
      language: f.language || null,
      formatNote: f.format_note || '',
      audioTrackNote: f.format_note || f.language || '',
    };

    rawFormats.push(cleaned);
    if (hasVideo) videoStreams.push(cleaned);
    if (hasAudio && !hasVideo) audioStreams.push(cleaned);
  }

  const sortedAudio = [...audioStreams].sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0));
  const bestAudioBytes = sortedAudio[0]?.sizeBytes || 0;
  const bestM4aBytes = sortedAudio.find((a) => a.ext === 'm4a')?.sizeBytes || bestAudioBytes;

  const audioTracksMap = new Map();
  for (const a of sortedAudio) {
    const langKey = `${a.language || 'default'}|${a.formatNote || ''}`;
    if (!audioTracksMap.has(langKey)) {
      audioTracksMap.set(langKey, {
        formatId: a.formatId,
        language: a.language || 'default',
        label: a.formatNote || (a.language ? a.language.toUpperCase() : 'Varsayılan Ses'),
        acodec: a.acodec,
        ext: a.ext,
        abr: a.abr || a.tbr,
        sizeBytes: a.sizeBytes,
      });
    }
  }
  const audioTracks = [...audioTracksMap.values()];

  const resMap = new Map();
  for (const v of videoStreams) {
    if (!v.height || v.height < 144) continue;
    if (!resMap.has(v.height)) {
      resMap.set(v.height, {
        height: v.height,
        label: v.height >= 2160 ? `${v.height}p 4K` : v.height >= 1440 ? `${v.height}p 2K` : `${v.height}p`,
        maxFps: v.fps || 30,
        has60fps: (v.fps || 0) >= 48,
        has30fps: (v.fps || 30) <= 35,
        hasHdr: v.isHdr,
        codecs: new Set(),
        sizesByCodec: {},
        bestVideoBytes: 0,
      });
    }
    const entry = resMap.get(v.height);
    entry.maxFps = Math.max(entry.maxFps, v.fps || 30);
    if ((v.fps || 0) >= 48) entry.has60fps = true;
    if ((v.fps || 30) <= 35) entry.has30fps = true;
    if (v.isHdr) entry.hasHdr = true;
    if (['avc', 'vp9', 'av1'].includes(v.vcodec)) {
      entry.codecs.add(v.vcodec);
      if (v.sizeBytes && (!entry.sizesByCodec[v.vcodec] || v.sizeBytes > entry.sizesByCodec[v.vcodec])) {
        entry.sizesByCodec[v.vcodec] = v.sizeBytes;
      }
    }
    if (v.sizeBytes && v.sizeBytes > entry.bestVideoBytes) {
      entry.bestVideoBytes = v.sizeBytes;
    }
  }

  const resolutions = [...resMap.values()]
    .sort((a, b) => b.height - a.height)
    .map((r) => ({
      height: r.height,
      label: r.label,
      maxFps: r.maxFps,
      has60fps: r.has60fps,
      has30fps: r.has30fps,
      hasHdr: r.hasHdr,
      codecs: [...r.codecs],
      sizesByCodec: r.sizesByCodec,
      estimatedVideoBytes: r.bestVideoBytes || null,
      estimatedTotalBytes: r.bestVideoBytes ? r.bestVideoBytes + bestM4aBytes : null,
    }));

  const chapters = Array.isArray(raw.chapters)
    ? raw.chapters.map((c) => ({
        title: c.title || 'Bölüm',
        startTime: Number(c.start_time) || 0,
        endTime: Number(c.end_time) || duration,
      }))
    : [];

  rawFormats.sort((a, b) => {
    if (a.hasVideo !== b.hasVideo) return a.hasVideo ? -1 : 1;
    if ((b.height || 0) !== (a.height || 0)) return (b.height || 0) - (a.height || 0);
    if ((b.fps || 0) !== (a.fps || 0)) return (b.fps || 0) - (a.fps || 0);
    return (b.tbr || b.abr || 0) - (a.tbr || a.abr || 0);
  });

  return {
    type: 'video',
    extractor: raw.extractor_key || raw.extractor || 'Web',
    id: raw.id || '',
    title: raw.title || 'Adsız Medya',
    channel: raw.channel || raw.uploader || raw.extractor_key || 'Bilinmeyen Kaynak',
    channelUrl: raw.channel_url || raw.uploader_url || null,
    duration,
    durationFormatted: formatTimecode(duration),
    viewCount: Number.isFinite(raw.view_count) ? raw.view_count : null,
    likeCount: Number.isFinite(raw.like_count) ? raw.like_count : null,
    uploadDate: raw.upload_date || null,
    thumbnail: pickBestThumbnail(raw),
    webpageUrl: raw.webpage_url || raw.original_url || '',
    isLive: Boolean(raw.is_live),
    wasLive: Boolean(raw.was_live),
    resolutions,
    audioTracks,
    bestAudioBytes: bestAudioBytes || null,
    subtitles: parseSubtitlesMap(raw.subtitles, raw.automatic_captions),
    chapters,
    rawFormats,
  };
}

export function buildFormatSelector(config) {
  if (config.useRawFormats) {
    if (config.rawVideoFormatId && config.rawAudioFormatId) {
      return `${config.rawVideoFormatId}+${config.rawAudioFormatId}`;
    }
    return config.rawVideoFormatId || config.rawAudioFormatId || 'bestvideo+bestaudio/best';
  }

  if (config.mode === 'audio') {
    return config.audioTrackId || 'bestaudio/best';
  }

  const h = config.resolution !== 'best' ? `[height<=${config.resolution}]` : '';
  const fpsFilter = config.fps === '30' ? '[fps<=30]' : config.fps === '60' ? '[fps>30]' : '';
  const codecFilter =
    config.videoCodec === 'avc'
      ? '[vcodec^=avc1]'
      : config.videoCodec === 'vp9'
        ? '[vcodec^=vp9]'
        : config.videoCodec === 'av1'
          ? '[vcodec^=av01]'
          : '';

  if (config.mode === 'video_only') {
    const chain = [];
    if (codecFilter && fpsFilter) chain.push(`bestvideo${h}${codecFilter}${fpsFilter}`);
    if (codecFilter) chain.push(`bestvideo${h}${codecFilter}`);
    if (fpsFilter) chain.push(`bestvideo${h}${fpsFilter}`);
    chain.push(`bestvideo${h}`);
    if (h) chain.push('bestvideo');
    return [...new Set(chain)].join('/');
  }

  const preferredAudio = config.audioTrackId
    ? config.audioTrackId
    : config.container === 'mp4'
      ? 'bestaudio[ext=m4a]'
      : config.container === 'webm'
        ? 'bestaudio[ext=webm]'
        : 'bestaudio';

  const audioFallback = config.audioTrackId ? config.audioTrackId : 'bestaudio';
  const isWebmAutoCodec = config.container === 'webm' && config.videoCodec === 'auto';
  const webmVideoFilter = isWebmAutoCodec ? '[ext=webm]' : '';

  const chain = [];
  if (codecFilter && fpsFilter) {
    chain.push(`bestvideo${h}${codecFilter}${fpsFilter}+${preferredAudio}`);
    if (preferredAudio !== audioFallback) {
      chain.push(`bestvideo${h}${codecFilter}${fpsFilter}+${audioFallback}`);
    }
  }
  if (codecFilter) {
    chain.push(`bestvideo${h}${codecFilter}+${preferredAudio}`);
    if (preferredAudio !== audioFallback) {
      chain.push(`bestvideo${h}${codecFilter}+${audioFallback}`);
    }
  }
  if (fpsFilter) {
    chain.push(`bestvideo${h}${webmVideoFilter}${fpsFilter}+${preferredAudio}`);
    if (preferredAudio !== audioFallback) {
      chain.push(`bestvideo${h}${fpsFilter}+${audioFallback}`);
    }
  }
  if (webmVideoFilter) {
    chain.push(`bestvideo${h}${webmVideoFilter}+${preferredAudio}`);
  }
  chain.push(`bestvideo${h}+${preferredAudio}`);
  if (preferredAudio !== audioFallback) {
    chain.push(`bestvideo${h}+${audioFallback}`);
  }
  chain.push(`best${h}`);
  if (h) chain.push('best');

  return [...new Set(chain)].join('/');
}

export function buildDownloadArgs(
  config,
  { outputDir, ffmpegLocation, cookieFilePath = null, hlsFragmentThreads = 8 }
) {
  const args = [
    '--no-playlist',
    '--no-simulate',
    '--newline',
    '--no-color',
    '--js-runtimes',
    'node',
    '-N',
    String(Math.max(1, Math.min(16, Number(hlsFragmentThreads) || 8))),
    '--progress-template',
    'download:PROG|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
    '--print',
    'after_move:FINAL_FILE:%(filepath)s',
  ];

  if (ffmpegLocation) {
    args.push('--ffmpeg-location', ffmpegLocation);
  }

  if (config.speedLimitKbps && config.speedLimitKbps > 0) {
    args.push('--limit-rate', `${config.speedLimitKbps}K`);
  }

  // Forwarded headers from Brave extension
  if (config.headers?.referer) {
    args.push('--add-header', `Referer:${config.headers.referer}`);
  }
  if (config.headers?.userAgent) {
    args.push('--user-agent', config.headers.userAgent);
  }

  if (cookieFilePath) {
    args.push('--cookies', cookieFilePath);
  } else if (config.cookiesFromBrowser && config.cookiesFromBrowser !== 'none') {
    args.push('--cookies-from-browser', config.cookiesFromBrowser);
  }

  const baseFilename = sanitizeFilename(config.customFilename || '');
  const outTemplate = baseFilename
    ? path.join(outputDir, `${baseFilename}.%(ext)s`)
    : path.join(outputDir, '%(title).120B [%(id)s].%(ext)s');
  args.push('-o', outTemplate);

  args.push('-f', buildFormatSelector(config));

  if (config.mode === 'audio') {
    args.push('-x', '--audio-format', config.audioFormat);
    const isLossless = config.audioFormat === 'flac' || config.audioFormat === 'wav';
    if (!isLossless) {
      args.push('--audio-quality', config.audioBitrate === 'best' ? '0' : `${config.audioBitrate}K`);
    }
  } else if (config.mode === 'video') {
    if (!config.useRawFormats) {
      if (config.container === 'webm' && config.videoCodec === 'avc') {
        args.push('--recode-video', 'webm');
      } else {
        args.push('--merge-output-format', config.container);
      }
    } else if (config.rawVideoFormatId && config.rawAudioFormatId) {
      args.push('--merge-output-format', config.container);
    }
  } else if (config.mode === 'video_only') {
    if (!config.useRawFormats) {
      if (config.container === 'webm' && config.videoCodec === 'avc') {
        args.push('--recode-video', 'webm');
      } else {
        args.push('--remux-video', config.container);
      }
    }
  }

  if (config.trimStart !== null || config.trimEnd !== null) {
    const startStr = config.trimStart !== null ? formatTimecode(config.trimStart) : '00:00';
    const endStr = config.trimEnd !== null ? formatTimecode(config.trimEnd) : 'inf';
    args.push('--download-sections', `*${startStr}-${endStr}`);
    if (config.forceKeyframes) {
      args.push('--force-keyframes-at-cuts');
    }
  }

  if (config.subtitleMode !== 'none' && config.subtitleLangs.length > 0) {
    args.push('--write-subs');
    if (config.includeAutoSubs) {
      args.push('--write-auto-subs');
    }
    args.push('--sub-langs', config.subtitleLangs.join(','));
    if (config.subtitleMode === 'embed' && config.mode !== 'audio') {
      args.push('--embed-subs');
      if (config.container === 'mp4') {
        args.push('--convert-subs', 'srt');
      }
    } else {
      args.push('--convert-subs', config.subtitleFormat);
    }
  }

  if (config.embedMetadata) {
    args.push('--embed-metadata');
  }
  if (config.embedChapters && config.mode !== 'audio') {
    args.push('--embed-chapters');
  }
  if (config.embedThumbnail) {
    const thumbUnsupported =
      (config.mode === 'audio' && config.audioFormat === 'wav') ||
      (config.mode !== 'audio' && config.container === 'webm');
    if (!thumbUnsupported) {
      args.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
    }
  }

  if (config.sponsorBlockRemove.length > 0) {
    args.push('--sponsorblock-remove', config.sponsorBlockRemove.join(','));
  }

  args.push('--', config.url);
  return args;
}

export async function analyzeUrl(
  url,
  { cookiesFromBrowser = 'none', playlistMode = false, headers = {} } = {}
) {
  const { ytdlpPath, ffmpegLocation } = resolveBinaries();
  const cookieFile = writeTempNetscapeCookies(headers?.cookies);

  const args = ['--dump-single-json', '--no-warnings', '--js-runtimes', 'node'];

  if (playlistMode) {
    args.push('--flat-playlist', '--playlist-end', '50');
  } else {
    args.push('--no-playlist');
  }

  if (ffmpegLocation) args.push('--ffmpeg-location', ffmpegLocation);
  if (headers?.referer) args.push('--add-header', `Referer:${headers.referer}`);
  if (headers?.userAgent) args.push('--user-agent', headers.userAgent);

  if (cookieFile) {
    args.push('--cookies', cookieFile);
  } else if (cookiesFromBrowser && cookiesFromBrowser !== 'none') {
    args.push('--cookies-from-browser', cookiesFromBrowser);
  }

  args.push('--', url);

  let stdout;
  try {
    const res = await execFileAsync(ytdlpPath, args, {
      env: buildChildEnv(),
      maxBuffer: 50 * 1024 * 1024,
      timeout: 45_000,
      windowsHide: true,
    });
    stdout = res.stdout;
  } catch (err) {
    const rawMsg = (err.stderr || err.message || '').trim();
    throw new Error(humanizeYtDlpError(rawMsg));
  } finally {
    safeUnlink(cookieFile);
  }

  const parsed = JSON.parse(stdout);
  if (playlistMode || parsed._type === 'playlist') {
    const entries = Array.isArray(parsed.entries)
      ? parsed.entries
          .filter((e) => e && (e.id || e.url))
          .map((e, idx) => ({
            index: idx + 1,
            id: e.id || String(idx + 1),
            title: e.title || `Video ${idx + 1}`,
            channel: e.channel || e.uploader || parsed.uploader || '',
            duration: Number.isFinite(e.duration) ? e.duration : null,
            durationFormatted: Number.isFinite(e.duration) ? formatTimecode(e.duration) : '',
            url: e.url?.startsWith('http') ? e.url : `https://www.youtube.com/watch?v=${e.id}`,
            thumbnail: e.thumbnails?.[0]?.url || (e.id ? `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg` : ''),
          }))
      : [];

    return {
      type: 'playlist',
      id: parsed.id || '',
      title: parsed.title || 'Oynatma Listesi',
      channel: parsed.channel || parsed.uploader || '',
      count: entries.length,
      entries,
    };
  }

  return parseVideoInfo(parsed);
}

export function humanizeYtDlpError(rawStderr) {
  if (!rawStderr) return 'Bağlantı analizi sırasında bilinmeyen bir hata oluştu.';
  const lower = rawStderr.toLowerCase();
  if (lower.includes('drm') || lower.includes('widevine') || lower.includes('encrypted')) {
    return 'Bu içerik DRM korumalı olduğu için indirilemez. Yalnızca DRM’siz akışlar ve dosyalar desteklenir.';
  }
  if (lower.includes('private video')) {
    return 'Bu video gizli (Private). İndirmek için Brave eklentisiyle sayfadan gönderin veya çerez ayarlarını seçin.';
  }
  if (lower.includes('sign in to confirm your age') || lower.includes('age-restricted')) {
    return 'Bu video yaş kısıtlamalı. Brave eklentisiyle oturum açık sekmeden gönderin.';
  }
  if (lower.includes('video unavailable') || lower.includes('this video is unavailable')) {
    return 'Video erişilemiyor veya kaldırılmış.';
  }
  if (lower.includes('members-only') || lower.includes('join this channel')) {
    return 'Bu içerik yalnızca üyelere açık.';
  }
  if (lower.includes('sign in to confirm you') || lower.includes('not a bot')) {
    return 'Platform bot doğrulaması istedi. Brave eklentisiyle sayfadan göndermeyi deneyin.';
  }
  if (lower.includes('unable to extract') || lower.includes('unsupported url')) {
    return 'Bu sayfada desteklenen bir medya akışı bulunamadı. Direkt dosya linki ise "Dosya Olarak İndir" seçeneğini deneyin.';
  }
  if (lower.includes('could not copy') || lower.includes('dpapi')) {
    return 'Windows çerez kilidi nedeniyle tarayıcı veritabanı doğrudan okunamadı. Brave eklentimiz üzerinden göndererek çerezleri otomatik iletebilirsiniz.';
  }
  const errorLine = rawStderr
    .split(/\r?\n/)
    .find((line) => line.includes('ERROR:'))
    ?.replace(/^.*ERROR:\s*/, '');
  return errorLine || rawStderr.slice(0, 280);
}
