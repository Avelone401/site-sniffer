import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  detectCategory,
  extensionFromMime,
  parseContentDispositionFilename,
  resolveUniqueFilePath,
} from './categories.mjs';
import { sanitizeFilename } from './validation.mjs';

const MIN_MULTI_SEGMENT_BYTES = 512 * 1024; // 512 KB
const MAX_SEGMENT_RETRIES = 4;

export function humanizeNetworkError(err) {
  const code = err?.cause?.code || err?.code || '';
  const name = err?.name || '';
  if (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'ETIMEDOUT'
  ) {
    return 'Hedef sunucuya bağlanılamadı (zaman aşımı). Bağlantıyı kontrol edin veya birkaç saniye sonra tekrar deneyin.';
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return 'Sunucu adresi bulunamadı (DNS hatası). Bağlantının doğru olduğundan emin olun.';
  }
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET') {
    return 'Hedef sunucu bağlantıyı reddetti veya kapattı.';
  }
  if (code === 'CERT_HAS_EXPIRED' || code === 'DEPTH_ZERO_SELF_SIGNED_CERT') {
    return 'Hedef sunucunun SSL/TLS sertifikası doğrulanamadı.';
  }
  if (err?.message === 'fetch failed') {
    return 'Hedef sunucuya ulaşılamadı. İnternet bağlantınızı veya linkin erişilebilirliğini kontrol edin.';
  }
  return err?.message || 'Bağlantı incelenirken beklenmeyen bir ağ hatası oluştu.';
}

export function buildRequestHeaders(forwarded = {}, extra = {}) {
  const headers = {
    'User-Agent':
      forwarded.userAgent ||
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
    Accept: '*/*',
    ...extra,
  };
  if (forwarded.referer) headers.Referer = forwarded.referer;
  if (forwarded.cookie) headers.Cookie = forwarded.cookie;
  return headers;
}

function filenameFromUrl(urlStr, contentType = '') {
  try {
    const parsed = new URL(urlStr);
    const rawSeg = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
    const cleaned = sanitizeFilename(rawSeg);
    if (cleaned) {
      if (!path.extname(cleaned)) {
        const ext = extensionFromMime(contentType);
        return ext ? `${cleaned}${ext}` : cleaned;
      }
      return cleaned;
    }
  } catch {
    // fallback below
  }
  const ext = extensionFromMime(contentType) || '.bin';
  return `download${ext}`;
}

export async function probeHttpUrl(url, forwardedHeaders = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

  const parseMeta = (res, probeMethod) => {
    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    const disp = res.headers.get('content-disposition') || '';
    const acceptRangesHeader = (res.headers.get('accept-ranges') || '').toLowerCase();
    const contentRange = res.headers.get('content-range') || '';

    let totalBytes = null;
    if (contentRange) {
      const m = contentRange.match(/\/(\d+)$/);
      if (m) totalBytes = Number(m[1]);
    }
    if (!totalBytes) {
      const cl = Number(res.headers.get('content-length'));
      if (Number.isFinite(cl) && cl > 0 && probeMethod !== 'range0') totalBytes = cl;
    }

    const supportsRanges =
      res.status === 206 || acceptRangesHeader.includes('bytes') || Boolean(contentRange);

    const rawDispName = parseContentDispositionFilename(disp);
    const filename = sanitizeFilename(rawDispName || '') || filenameFromUrl(res.url || url, contentType);
    const mimeBase = contentType.split(';')[0].trim().toLowerCase();
    const isHtml = mimeBase === 'text/html' && !disp.toLowerCase().includes('attachment');
    const category = detectCategory(filename, contentType);

    return {
      type: 'file',
      url: res.url || url,
      sourceUrl: url,
      filename,
      contentType: mimeBase,
      totalBytes,
      supportsRanges,
      isHtml,
      category,
      status: res.status,
    };
  };

  try {
    // First try lightweight HEAD
    let res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      headers: buildRequestHeaders(forwardedHeaders),
      signal: controller.signal,
    });

    if (res.ok) {
      const meta = parseMeta(res, 'head');
      if (meta.totalBytes && meta.supportsRanges) {
        return meta;
      }
      // If HEAD didn't advertise ranges/size, verify with a 1-byte Range GET
      if (!meta.isHtml) {
        const rangeRes = await fetch(meta.url, {
          method: 'GET',
          redirect: 'follow',
          headers: buildRequestHeaders(forwardedHeaders, { Range: 'bytes=0-0' }),
          signal: controller.signal,
        });
        rangeRes.body?.cancel?.().catch(() => {});
        if (rangeRes.status === 206 || rangeRes.ok) {
          const rangeMeta = parseMeta(rangeRes, rangeRes.status === 206 ? 'range0' : 'get');
          return {
            ...meta,
            ...rangeMeta,
            filename: meta.filename || rangeMeta.filename,
            totalBytes: rangeMeta.totalBytes || meta.totalBytes,
          };
        }
      }
      return meta;
    }

    // Some CDNs block HEAD (403/405) — fall back to Range GET 0-0
    res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: buildRequestHeaders(forwardedHeaders, { Range: 'bytes=0-0' }),
      signal: controller.signal,
    });
    res.body?.cancel?.().catch(() => {});
    if (!res.ok && res.status !== 206) {
      throw new Error(`Sunucu HTTP ${res.status} hatası döndürdü.`);
    }
    return parseMeta(res, res.status === 206 ? 'range0' : 'get');
  } catch (err) {
    throw new Error(humanizeNetworkError(err));
  } finally {
    clearTimeout(timeout);
  }
}

export function createSegments(totalBytes, connections) {
  if (!totalBytes || totalBytes < MIN_MULTI_SEGMENT_BYTES || connections <= 1) {
    return [
      {
        index: 0,
        start: 0,
        end: totalBytes ? totalBytes - 1 : -1,
        downloaded: 0,
        status: 'pending',
      },
    ];
  }

  const count = Math.min(16, Math.max(1, connections));
  const chunkSize = Math.ceil(totalBytes / count);
  const segments = [];
  for (let i = 0; i < count; i++) {
    const start = i * chunkSize;
    if (start >= totalBytes) break;
    const end = Math.min(totalBytes - 1, start + chunkSize - 1);
    segments.push({ index: i, start, end, downloaded: 0, status: 'pending' });
  }
  return segments;
}

class TokenBucketLimiter {
  constructor(getLimitBytesPerSec) {
    this.getLimit = getLimitBytesPerSec;
    this.tokens = 0;
    this.lastRefill = Date.now();
  }

  async consume(bytes, signal) {
    const limit = this.getLimit();
    if (!limit || limit <= 0) return;

    while (!signal.aborted) {
      const now = Date.now();
      const elapsedSec = Math.max(0, (now - this.lastRefill) / 1000);
      this.lastRefill = now;
      this.tokens = Math.min(limit, this.tokens + elapsedSec * limit);

      if (this.tokens >= bytes) {
        this.tokens -= bytes;
        return;
      }

      const needed = bytes - this.tokens;
      const waitMs = Math.min(250, Math.max(15, Math.ceil((needed / limit) * 1000)));
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, waitMs);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
      });
    }
  }
}

function formatSpeedBps(bps) {
  if (!Number.isFinite(bps) || bps <= 0) return null;
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

function formatEtaSec(sec) {
  if (!Number.isFinite(sec) || sec < 0 || sec > 86400 * 7) return null;
  const total = Math.ceil(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export class MultiSegmentDownloadTask {
  constructor({
    url,
    workDir,
    targetDir,
    customFilename,
    connections,
    headers,
    getSpeedLimitBytesPerSec,
    existingState,
    onProgress,
    onLog,
  }) {
    this.url = url;
    this.workDir = workDir;
    this.targetDir = targetDir;
    this.customFilename = customFilename;
    this.connections = connections;
    this.headers = headers || {};
    this.getSpeedLimitBytesPerSec = getSpeedLimitBytesPerSec;
    this.existingState = existingState || null;
    this.onProgress = onProgress;
    this.onLog = onLog;

    this.controller = new AbortController();
    this.stateFile = path.join(workDir, 'http-state.json');
    this.partFile = path.join(workDir, 'download.part');
    this.state = null;
    this.paused = false;
    this.cancelled = false;
    this.limiter = new TokenBucketLimiter(this.getSpeedLimitBytesPerSec);
  }

  pause() {
    this.paused = true;
    this.controller.abort();
  }

  cancel() {
    this.cancelled = true;
    this.controller.abort();
  }

  persistStateSync() {
    if (!this.state) return;
    try {
      fs.mkdirSync(this.workDir, { recursive: true });
      fs.writeFileSync(this.stateFile, JSON.stringify(this.state, null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }

  async run() {
    fs.mkdirSync(this.workDir, { recursive: true });

    // Load or initialize state
    if (this.existingState && fs.existsSync(this.partFile)) {
      this.state = {
        ...this.existingState,
        url: this.url, // allow link refresh while keeping segments
      };
      this.onLog?.(`Duraklatılan indirme kaldığı yerden devam ettiriliyor (${this.state.segments.length} parça).`);
    } else if (fs.existsSync(this.stateFile) && fs.existsSync(this.partFile)) {
      const saved = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      this.state = { ...saved, url: this.url };
      this.onLog?.(`Önceki parça durumu yüklendi (${this.state.segments.length} parça).`);
    } else {
      this.onLog?.(`Bağlantı inceleniyor: ${this.url}`);
      const meta = await probeHttpUrl(this.url, this.headers);
      let finalName = this.customFilename || meta.filename;
      if (this.customFilename && !path.extname(this.customFilename)) {
        const origExt = path.extname(meta.filename) || extensionFromMime(meta.contentType);
        if (origExt) finalName = `${this.customFilename}${origExt}`;
      }
      const useSegments = meta.supportsRanges && meta.totalBytes && meta.totalBytes >= MIN_MULTI_SEGMENT_BYTES;
      const segments = createSegments(meta.totalBytes, useSegments ? this.connections : 1);

      this.state = {
        url: meta.url,
        filename: finalName,
        contentType: meta.contentType,
        category: meta.category,
        totalBytes: meta.totalBytes,
        supportsRanges: meta.supportsRanges,
        segments,
      };
      this.persistStateSync();
      this.onLog?.(
        `Dosya: ${finalName} | Boyut: ${meta.totalBytes || 'Bilinmiyor'} B | Range: ${meta.supportsRanges ? 'Evet' : 'Hayır'} | Parça: ${segments.length}`
      );
    }

    const fh = await fsp.open(this.partFile, fs.existsSync(this.partFile) ? 'r+' : 'w+');
    let lastEmit = 0;
    let lastBytes = this.totalDownloaded();
    let lastSpeedTime = Date.now();
    let smoothedBps = 0;

    const emitSnapshot = (force = false) => {
      const now = Date.now();
      if (!force && now - lastEmit < 180) return;
      const downloaded = this.totalDownloaded();
      const dt = (now - lastSpeedTime) / 1000;
      if (dt >= 0.4) {
        const instantBps = Math.max(0, (downloaded - lastBytes) / dt);
        smoothedBps = smoothedBps > 0 ? smoothedBps * 0.65 + instantBps * 0.35 : instantBps;
        lastBytes = downloaded;
        lastSpeedTime = now;
      }
      lastEmit = now;

      const total = this.state.totalBytes;
      const percent = total && total > 0 ? Math.min(100, Math.round((downloaded / total) * 1000) / 10) : 0;
      const remaining = total && smoothedBps > 0 ? Math.max(0, (total - downloaded) / smoothedBps) : null;

      this.onProgress?.({
        filename: this.state.filename,
        category: this.state.category,
        supportsRanges: this.state.supportsRanges,
        downloadedBytes: downloaded,
        totalBytes: total,
        percent,
        speedBps: Math.round(smoothedBps),
        speed: formatSpeedBps(smoothedBps),
        eta: formatEtaSec(remaining),
        segments: this.state.segments.map((s) => {
          const segTotal = s.end >= 0 ? s.end - s.start + 1 : total || 0;
          const pct = segTotal > 0 ? Math.min(100, Math.round((s.downloaded / segTotal) * 100)) : 0;
          return { index: s.index, pct, status: s.status };
        }),
      });
    };

    const persistInterval = setInterval(() => this.persistStateSync(), 1500);

    try {
      emitSnapshot(true);
      await Promise.all(
        this.state.segments.map((seg) => this.downloadSegment(seg, fh, () => emitSnapshot(false)))
      );
      await fh.sync();
      emitSnapshot(true);
    } finally {
      clearInterval(persistInterval);
      await fh.close();
      this.persistStateSync();
    }

    if (this.cancelled) return { status: 'cancelled' };
    if (this.paused) return { status: 'paused', state: this.state };

    // Finalize atomically into target folder
    const finalPath = resolveUniqueFilePath(this.targetDir, this.state.filename);
    try {
      fs.renameSync(this.partFile, finalPath);
    } catch {
      // Cross-device move fallback (e.g. different Windows drive)
      fs.copyFileSync(this.partFile, finalPath);
      fs.unlinkSync(this.partFile);
    }
    try {
      if (fs.existsSync(this.stateFile)) fs.unlinkSync(this.stateFile);
    } catch {
      // ignore
    }

    const stat = fs.statSync(finalPath);
    return {
      status: 'completed',
      finalFilePath: finalPath,
      filename: path.basename(finalPath),
      fileSizeBytes: stat.size,
      category: this.state.category,
    };
  }

  totalDownloaded() {
    return this.state.segments.reduce((sum, s) => sum + s.downloaded, 0);
  }

  async downloadSegment(seg, fh, onChunk) {
    const segLength = seg.end >= 0 ? seg.end - seg.start + 1 : null;
    if (segLength !== null && seg.downloaded >= segLength) {
      seg.status = 'done';
      return;
    }

    for (let attempt = 1; attempt <= MAX_SEGMENT_RETRIES; attempt++) {
      if (this.controller.signal.aborted) {
        seg.status = this.paused ? 'paused' : 'cancelled';
        return;
      }

      seg.status = 'active';
      const rangeStart = seg.start + seg.downloaded;
      const extraHeaders = {};
      if (seg.end >= 0 && this.state.supportsRanges) {
        extraHeaders.Range = `bytes=${rangeStart}-${seg.end}`;
      } else if (seg.downloaded > 0 && this.state.supportsRanges) {
        extraHeaders.Range = `bytes=${rangeStart}-`;
      } else {
        // Non-range server: must restart from 0
        seg.downloaded = 0;
      }

      try {
        const res = await fetch(this.state.url, {
          method: 'GET',
          redirect: 'follow',
          headers: buildRequestHeaders(this.headers, extraHeaders),
          signal: this.controller.signal,
        });

        if (res.status === 416) {
          seg.status = 'done';
          return;
        }
        if (!res.ok && res.status !== 206) {
          throw new Error(`Parça #${seg.index + 1} HTTP ${res.status} döndürdü`);
        }

        // If server ignored Range and returned 200 for a multi-segment download, fail fast on seg > 0
        if (extraHeaders.Range && res.status === 200 && seg.index > 0) {
          throw new Error('Sunucu parçalı (Range) indirmeyi reddetti.');
        }

        const reader = res.body?.getReader();
        if (!reader) throw new Error('Yanıt gövdesi okunamadı.');

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          await this.limiter.consume(value.byteLength, this.controller.signal);
          if (this.controller.signal.aborted) {
            await reader.cancel().catch(() => {});
            seg.status = this.paused ? 'paused' : 'cancelled';
            return;
          }

          let buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          if (segLength !== null && seg.downloaded + buf.length > segLength) {
            buf = buf.subarray(0, segLength - seg.downloaded);
          }

          const writePos = seg.start + seg.downloaded;
          await fh.write(buf, 0, buf.length, writePos);
          seg.downloaded += buf.length;
          onChunk();

          if (segLength !== null && seg.downloaded >= segLength) {
            await reader.cancel().catch(() => {});
            break;
          }
        }

        if (segLength !== null && seg.downloaded < segLength) {
          throw new Error(`Parça #${seg.index + 1} erken kapandı (${seg.downloaded}/${segLength} B)`);
        }

        seg.status = 'done';
        return;
      } catch (err) {
        if (this.controller.signal.aborted) {
          seg.status = this.paused ? 'paused' : 'cancelled';
          return;
        }
        seg.status = 'retrying';
        this.onLog?.(`Parça #${seg.index + 1} hata (deneme ${attempt}/${MAX_SEGMENT_RETRIES}): ${err.message}`);
        if (attempt >= MAX_SEGMENT_RETRIES) {
          seg.status = 'error';
          throw err;
        }
        await new Promise((r) => setTimeout(r, 700 * attempt));
      }
    }
  }
}
