import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { spawn, execFile } from 'node:child_process';
import { buildChildEnv, DOWNLOADS_DIR, resolveBinaries } from './binaries.mjs';
import {
  detectCategory,
  getCategoryMeta,
  resolveUniqueFilePath,
  revealInFileManager,
} from './categories.mjs';
import { MultiSegmentDownloadTask } from './http-engine.mjs';
import { loadServerSettings } from './settings.mjs';
import {
  buildDownloadArgs,
  humanizeYtDlpError,
  safeUnlink,
  writeTempNetscapeCookies,
} from './ytdlp.mjs';

const HISTORY_FILE = path.join(DOWNLOADS_DIR, 'history.json');
const MAX_HISTORY_ITEMS = 80;
const MAX_LOG_LINES = 80;

fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });

export function parseProgressLine(line) {
  if (!line.startsWith('PROG|')) return null;
  const parts = line.split('|');
  if (parts.length < 8) return null;

  const [, status, downloadedRaw, totalRaw, estimateRaw, percentRaw, speedRaw, etaRaw] = parts;
  const downloadedBytes = Number(downloadedRaw);
  const totalBytes = Number(totalRaw) || Number(estimateRaw) || null;
  const percentMatch = percentRaw.match(/([\d.]+)/);
  const percent = percentMatch
    ? Math.min(100, Math.max(0, Number(percentMatch[1])))
    : totalBytes && Number.isFinite(downloadedBytes)
      ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 1000) / 10)
      : null;

  const speedStr = speedRaw && speedRaw !== 'NA' ? speedRaw.trim() : null;
  return {
    status: status || 'downloading',
    downloadedBytes: Number.isFinite(downloadedBytes) ? downloadedBytes : null,
    totalBytes: Number.isFinite(totalBytes) ? totalBytes : null,
    percent,
    speed: speedStr,
    speedBps: parseSpeedStringToBps(speedStr),
    eta: etaRaw && etaRaw !== 'NA' ? etaRaw.trim() : null,
  };
}

function parseSpeedStringToBps(str) {
  if (!str) return 0;
  const m = str.match(/([\d.]+)\s*(KiB|MiB|GiB|KB|MB|GB|B)\/s/i);
  if (!m) return 0;
  const val = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (unit.startsWith('g')) return Math.round(val * 1024 * 1024 * 1024);
  if (unit.startsWith('m')) return Math.round(val * 1024 * 1024);
  if (unit.startsWith('k')) return Math.round(val * 1024);
  return Math.round(val);
}

function summarizeConfig(config) {
  if (config.engine === 'http') {
    const conns = config.connections || 8;
    return `HTTP · ${conns} Parça`;
  }
  if (config.useRawFormats) {
    const ids = [config.rawVideoFormatId, config.rawAudioFormatId].filter(Boolean).join('+');
    return `Ham Akış (${ids})`;
  }
  if (config.mode === 'audio') {
    const br =
      config.audioFormat === 'flac' || config.audioFormat === 'wav'
        ? 'Kayıpsız'
        : config.audioBitrate === 'best'
          ? 'En İyi'
          : `${config.audioBitrate}k`;
    return `${config.audioFormat.toUpperCase()} · ${br}`;
  }
  const res = config.resolution === 'best' ? 'En İyi' : `${config.resolution}p`;
  const kind = config.mode === 'video_only' ? 'Sadece Video' : config.container.toUpperCase();
  const codec = config.videoCodec !== 'auto' ? ` · ${config.videoCodec.toUpperCase()}` : '';
  return `${res} · ${kind}${codec}`;
}

function stripSecretsFromConfig(config) {
  if (!config) return config;
  const copy = { ...config };
  if (copy.headers) {
    copy.headers = {
      referer: copy.headers.referer || undefined,
      userAgent: copy.headers.userAgent || undefined,
    };
  }
  return copy;
}

export class JobManager {
  constructor() {
    this.jobs = new Map();
    this.activeRunners = new Map(); // id -> { kind: 'ytdlp'|'http', child?, task?, cookieFile? }
    this.runtimeHeaders = new Map(); // id -> ephemeral headers/cookies (never written to disk!)
    this.emitters = new Map();
    this.globalEmitter = new EventEmitter();
    this.loadHistory();
  }

  loadHistory() {
    try {
      if (!fs.existsSync(HISTORY_FILE)) return;
      const raw = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
      if (!Array.isArray(raw)) return;
      for (const item of raw) {
        if (!item?.id) continue;
        if (item.status === 'queued' || item.status === 'downloading' || item.status === 'processing') {
          if (item.engine === 'http' && item.httpState && fs.existsSync(path.join(item.workDir || item.outputDir, 'download.part'))) {
            item.status = 'paused';
            item.phase = 'Duraklatıldı (sunucu yeniden başlatıldı)';
          } else {
            item.status = 'failed';
            item.phase = 'Sunucu yeniden başlatıldığı için kesildi';
            item.error = 'İşlem sunucu kapandığı için yarıda kaldı.';
          }
        }
        if (item.finalFilePath && !fs.existsSync(item.finalFilePath)) {
          item.fileMissing = true;
        }
        this.jobs.set(item.id, item);
      }
    } catch {
      // ignore corrupt history
    }
  }

  saveHistory() {
    try {
      const list = [...this.jobs.values()]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, MAX_HISTORY_ITEMS)
        .map((j) => ({
          ...j,
          config: stripSecretsFromConfig(j.config),
        }));
      fs.writeFileSync(HISTORY_FILE, JSON.stringify(list, null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }

  getGlobalStats() {
    let activeCount = 0;
    let queuedCount = 0;
    let completedCount = 0;
    let totalSpeedBps = 0;
    for (const j of this.jobs.values()) {
      if (j.status === 'downloading' || j.status === 'processing') {
        activeCount++;
        totalSpeedBps += j.speedBps || 0;
      } else if (j.status === 'queued') {
        queuedCount++;
      } else if (j.status === 'completed') {
        completedCount++;
      }
    }
    return { activeCount, queuedCount, completedCount, totalSpeedBps };
  }

  serializeJob(job) {
    const catMeta = getCategoryMeta(job.category || 'other');
    return {
      id: job.id,
      engine: job.engine || 'media',
      url: job.url,
      title: job.title,
      thumbnail: job.thumbnail,
      category: catMeta.id,
      categoryLabel: catMeta.label,
      configSummary: job.configSummary,
      mode: job.config?.mode || 'video',
      connections: job.config?.connections || null,
      supportsRanges: Boolean(job.supportsRanges),
      segments: job.segments || [],
      status: job.status,
      phase: job.phase,
      percent: job.percent,
      speed: job.speed,
      speedBps: job.speedBps || 0,
      eta: job.eta,
      downloadedBytes: job.downloadedBytes,
      totalBytes: job.totalBytes,
      filename: job.filename,
      savedDir: job.finalFilePath ? path.dirname(job.finalFilePath) : null,
      fileSizeBytes: job.fileSizeBytes,
      fileMissing: Boolean(job.fileMissing),
      extraFiles: (job.extraFiles || []).map(({ name, sizeBytes }) => ({ name, sizeBytes })),
      error: job.error,
      commandPreview: job.commandPreview,
      logs: job.logs || [],
      createdAt: job.createdAt,
      completedAt: job.completedAt,
    };
  }

  listJobs() {
    return [...this.jobs.values()]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((j) => this.serializeJob(j));
  }

  getJob(id) {
    return this.jobs.get(id) || null;
  }

  getEmitter(id) {
    if (!this.emitters.has(id)) {
      this.emitters.set(id, new EventEmitter());
    }
    return this.emitters.get(id);
  }

  emitUpdate(job) {
    const serialized = this.serializeJob(job);
    this.emitters.get(job.id)?.emit('update', serialized);
    this.globalEmitter.emit('update', {
      type: 'job',
      job: serialized,
      stats: this.getGlobalStats(),
    });
  }

  appendLog(job, line) {
    if (!line) return;
    job.logs.push(line);
    if (job.logs.length > MAX_LOG_LINES) {
      job.logs.splice(0, job.logs.length - MAX_LOG_LINES);
    }
  }

  resolveTargetDir(categoryId) {
    const settings = loadServerSettings();
    const base = settings.saveDir;
    if (settings.categorizeByType) {
      const cat = getCategoryMeta(categoryId);
      const dir = path.join(base, cat.folder);
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    }
    fs.mkdirSync(base, { recursive: true });
    return base;
  }

  createAndStartJob(config) {
    const id = crypto.randomBytes(6).toString('hex');
    const workDir = path.join(DOWNLOADS_DIR, 'work', id);
    fs.mkdirSync(workDir, { recursive: true });

    const isHttp = config.engine === 'http';
    const initialCategory = isHttp
      ? config.category && config.category !== 'auto'
        ? config.category
        : detectCategory(config.customFilename || config.url)
      : detectCategory('', '', config.mode);

    if (config.headers && Object.keys(config.headers).length > 0) {
      this.runtimeHeaders.set(id, config.headers);
    }

    const job = {
      id,
      engine: isHttp ? 'http' : 'media',
      url: config.url,
      title: config.title || config.customFilename || new URL(config.url).pathname.split('/').pop() || 'İndirme',
      thumbnail: config.thumbnail || null,
      category: initialCategory,
      config: stripSecretsFromConfig(config),
      configSummary: summarizeConfig(config),
      workDir,
      outputDir: workDir,
      status: 'queued',
      phase: 'Sırada bekliyor...',
      percent: 0,
      speed: null,
      speedBps: 0,
      eta: null,
      downloadedBytes: 0,
      totalBytes: null,
      supportsRanges: false,
      segments: [],
      httpState: null,
      filename: config.customFilename || null,
      finalFilePath: null,
      fileSizeBytes: null,
      fileMissing: false,
      extraFiles: [],
      error: null,
      commandPreview: isHttp ? `HTTP Multi-Segment (${config.connections || 8} bağlantı) → ${config.url}` : '',
      logs: [],
      createdAt: new Date().toISOString(),
      completedAt: null,
    };

    this.jobs.set(id, job);
    this.saveHistory();
    this.emitUpdate(job);
    this.drainQueue();
    return this.serializeJob(job);
  }

  drainQueue() {
    const { maxConcurrent } = loadServerSettings();
    if (this.activeRunners.size >= maxConcurrent) return;

    const queued = [...this.jobs.values()]
      .filter((j) => j.status === 'queued')
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    for (const job of queued) {
      if (this.activeRunners.size >= maxConcurrent) break;
      if (job.engine === 'http') {
        this.startHttpJob(job);
      } else {
        this.startMediaJob(job);
      }
    }
  }

  startHttpJob(job) {
    const settings = loadServerSettings();
    const headers = this.runtimeHeaders.get(job.id) || job.config?.headers || {};
    const targetDir = this.resolveTargetDir(job.category);

    job.status = 'downloading';
    job.phase = 'Bağlantı kuruluyor...';
    job.error = null;
    this.emitUpdate(job);

    const task = new MultiSegmentDownloadTask({
      url: job.url,
      workDir: job.workDir,
      targetDir,
      customFilename: job.config?.customFilename || '',
      connections: job.config?.connections || settings.defaultConnections,
      headers,
      existingState: job.httpState || null,
      getSpeedLimitBytesPerSec: () => {
        const jobKbps = job.config?.speedLimitKbps || 0;
        const globalKbps = loadServerSettings().speedLimitKbps || 0;
        const activeCount = Math.max(1, this.activeRunners.size);
        const effKbps =
          jobKbps > 0 && globalKbps > 0
            ? Math.min(jobKbps, Math.round(globalKbps / activeCount))
            : jobKbps > 0
              ? jobKbps
              : globalKbps > 0
                ? Math.round(globalKbps / activeCount)
                : 0;
        return effKbps > 0 ? effKbps * 1024 : 0;
      },
      onLog: (line) => {
        this.appendLog(job, line);
      },
      onProgress: (p) => {
        if (job.status !== 'downloading') return;
        job.filename = p.filename || job.filename;
        job.title = job.title === 'İndirme' && p.filename ? p.filename : job.title;
        if (!job.config?.category || job.config.category === 'auto') {
          job.category = p.category || job.category;
        }
        job.supportsRanges = p.supportsRanges;
        job.downloadedBytes = p.downloadedBytes;
        job.totalBytes = p.totalBytes;
        job.percent = p.percent;
        job.speed = p.speed;
        job.speedBps = p.speedBps;
        job.eta = p.eta;
        job.segments = p.segments;
        job.phase = `${p.segments.length} parça ile indiriliyor...`;
        this.emitUpdate(job);
      },
    });

    this.activeRunners.set(job.id, { kind: 'http', task });

    task
      .run()
      .then((result) => {
        this.activeRunners.delete(job.id);
        if (result.status === 'paused') {
          job.status = 'paused';
          job.phase = 'Duraklatıldı';
          job.speed = null;
          job.speedBps = 0;
          job.eta = null;
          job.httpState = result.state;
        } else if (result.status === 'cancelled') {
          job.status = 'cancelled';
          job.phase = 'İptal edildi';
          job.speed = null;
          job.speedBps = 0;
          job.eta = null;
          this.cleanupDir(job.workDir);
        } else if (result.status === 'completed') {
          // Move into final category directory if category updated after probe
          const desiredDir = this.resolveTargetDir(
            job.config?.category && job.config.category !== 'auto' ? job.config.category : result.category
          );
          let finalPath = result.finalFilePath;
          if (path.dirname(finalPath) !== desiredDir) {
            const moved = resolveUniqueFilePath(desiredDir, path.basename(finalPath));
            try {
              fs.renameSync(finalPath, moved);
              finalPath = moved;
            } catch {
              // keep original location if rename across devices fails
            }
          }
          job.status = 'completed';
          job.phase = 'Tamamlandı';
          job.percent = 100;
          job.speed = null;
          job.speedBps = 0;
          job.eta = null;
          job.finalFilePath = finalPath;
          job.filename = path.basename(finalPath);
          job.fileSizeBytes = result.fileSizeBytes;
          job.httpState = null;
          job.completedAt = new Date().toISOString();
          this.runtimeHeaders.delete(job.id);
          this.cleanupDir(job.workDir);
        }
        this.saveHistory();
        this.emitUpdate(job);
        this.drainQueue();
      })
      .catch((err) => {
        this.activeRunners.delete(job.id);
        if (job.status === 'cancelled' || job.status === 'paused') {
          this.saveHistory();
          this.emitUpdate(job);
          this.drainQueue();
          return;
        }
        job.status = 'failed';
        job.phase = 'Hata oluştu';
        job.speed = null;
        job.speedBps = 0;
        job.eta = null;
        job.error = err.message || 'HTTP indirme hatası.';
        if (task.state) job.httpState = task.state;
        this.saveHistory();
        this.emitUpdate(job);
        this.drainQueue();
      });
  }

  startMediaJob(job) {
    const settings = loadServerSettings();
    const { ytdlpPath, ffmpegLocation } = resolveBinaries();
    const headers = this.runtimeHeaders.get(job.id) || job.config?.headers || {};
    const cookieFile = writeTempNetscapeCookies(headers?.cookies);

    const effectiveSpeedLimit = job.config?.speedLimitKbps || settings.speedLimitKbps || 0;
    const args = buildDownloadArgs(
      { ...job.config, headers, speedLimitKbps: effectiveSpeedLimit },
      {
        outputDir: job.workDir,
        ffmpegLocation,
        cookieFilePath: cookieFile,
        hlsFragmentThreads: settings.hlsFragmentThreads,
      }
    );

    job.status = 'downloading';
    job.phase = 'Akış hazırlanıyor...';
    job.error = null;
    job.commandPreview = `yt-dlp ${args
      .filter(
        (a) =>
          !a.startsWith('download:PROG|') &&
          !a.startsWith('after_move:FINAL_FILE:') &&
          a !== cookieFile
      )
      .join(' ')}`;
    this.emitUpdate(job);

    const child = spawn(ytdlpPath, args, {
      env: buildChildEnv(),
      windowsHide: true,
    });
    this.activeRunners.set(job.id, { kind: 'ytdlp', child, cookieFile });

    let stdoutBuf = '';
    let stderrBuf = '';
    let allStderr = '';

    const handleLine = (line, isStderr = false) => {
      const trimmed = line.trim();
      if (!trimmed) return;

      if (trimmed.startsWith('PROG|')) {
        const prog = parseProgressLine(trimmed);
        if (prog) {
          job.status = 'downloading';
          if (prog.percent !== null) job.percent = prog.percent;
          job.speed = prog.speed;
          job.speedBps = prog.speedBps;
          job.eta = prog.eta;
          job.downloadedBytes = prog.downloadedBytes;
          job.totalBytes = prog.totalBytes;
          job.phase = prog.status === 'finished' ? 'Akış tamamlandı, işleniyor...' : 'İndiriliyor...';
          this.emitUpdate(job);
        }
        return;
      }

      if (trimmed.startsWith('FINAL_FILE:')) {
        const filePath = trimmed.slice('FINAL_FILE:'.length).trim();
        if (filePath) {
          job.finalFilePath = filePath;
          job.filename = path.basename(filePath);
        }
        return;
      }

      this.appendLog(job, trimmed);
      if (isStderr) allStderr += `${trimmed}\n`;

      if (trimmed.includes('[Merger]') || trimmed.includes('Merging formats')) {
        job.status = 'processing';
        job.phase = 'FFmpeg ile video ve ses birleştiriliyor...';
        job.percent = 99;
        this.emitUpdate(job);
      } else if (trimmed.includes('[ExtractAudio]')) {
        job.status = 'processing';
        job.phase = 'Ses dönüştürülüyor...';
        job.percent = 99;
        this.emitUpdate(job);
      } else if (trimmed.includes('[EmbedThumbnail]') || trimmed.includes('[ThumbnailsConvertor]')) {
        job.status = 'processing';
        job.phase = 'Kapak görseli gömülüyor...';
        this.emitUpdate(job);
      } else if (trimmed.includes('[EmbedSubtitle]')) {
        job.status = 'processing';
        job.phase = 'Altyazılar gömülüyor...';
        this.emitUpdate(job);
      } else if (trimmed.includes('[ModifyChapters]') || trimmed.includes('[SponsorBlock]')) {
        job.status = 'processing';
        job.phase = 'SponsorBlock & bölümler işleniyor...';
        this.emitUpdate(job);
      } else if (trimmed.includes('[VideoRemuxer]') || trimmed.includes('[VideoConvertor]')) {
        job.status = 'processing';
        job.phase = 'Video kapsayıcısı dönüştürülüyor...';
        this.emitUpdate(job);
      } else if (trimmed.includes('[download] Destination:')) {
        job.status = 'downloading';
        job.phase = 'Akış indiriliyor...';
        this.emitUpdate(job);
      }
    };

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const l of lines) handleLine(l, false);
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const lines = stderrBuf.split(/\r?\n/);
      stderrBuf = lines.pop() || '';
      for (const l of lines) handleLine(l, true);
    });

    child.on('error', (err) => {
      safeUnlink(cookieFile);
      this.activeRunners.delete(job.id);
      if (job.status === 'cancelled') return;
      job.status = 'failed';
      job.phase = 'Başlatılamadı';
      job.speed = null;
      job.speedBps = 0;
      job.error = `yt-dlp çalıştırılamadı: ${err.message}`;
      this.saveHistory();
      this.emitUpdate(job);
      this.drainQueue();
    });

    child.on('close', (code) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf, false);
      if (stderrBuf.trim()) handleLine(stderrBuf, true);
      safeUnlink(cookieFile);
      this.activeRunners.delete(job.id);

      if (job.status === 'cancelled') {
        this.cleanupDir(job.workDir);
        this.saveHistory();
        this.emitUpdate(job);
        this.drainQueue();
        return;
      }

      if (code === 0) {
        this.finalizeMediaOutputFiles(job);
        if (job.finalFilePath && fs.existsSync(job.finalFilePath)) {
          job.status = 'completed';
          job.phase = 'Tamamlandı';
          job.percent = 100;
          job.speed = null;
          job.speedBps = 0;
          job.eta = null;
          job.fileSizeBytes = fs.statSync(job.finalFilePath).size;
          job.completedAt = new Date().toISOString();
          this.runtimeHeaders.delete(job.id);
        } else {
          job.status = 'failed';
          job.phase = 'Çıktı dosyası bulunamadı';
          job.error = 'İndirme tamamlandı ancak çıktı dosyası diske yazılamadı.';
        }
      } else {
        job.status = 'failed';
        job.phase = 'Hata oluştu';
        job.speed = null;
        job.speedBps = 0;
        job.error = humanizeYtDlpError(allStderr || job.logs.slice(-6).join('\n'));
      }

      this.saveHistory();
      this.emitUpdate(job);
      this.drainQueue();
    });
  }

  finalizeMediaOutputFiles(job) {
    if (!fs.existsSync(job.workDir)) return;
    const files = fs
      .readdirSync(job.workDir)
      .map((name) => {
        const full = path.join(job.workDir, name);
        const stat = fs.statSync(full);
        return { name, full, size: stat.size, isFile: stat.isFile() };
      })
      .filter((f) => f.isFile && !f.name.endsWith('.part') && !f.name.endsWith('.ytdl'));

    const subExts = new Set(['.srt', '.vtt', '.ass', '.lrc']);
    let pickedMain = job.finalFilePath && fs.existsSync(job.finalFilePath) ? job.finalFilePath : null;
    if (!pickedMain) {
      const mediaFiles = files
        .filter((f) => !subExts.has(path.extname(f.name).toLowerCase()))
        .sort((a, b) => b.size - a.size);
      pickedMain = mediaFiles[0]?.full || files[0]?.full || null;
    }

    if (!pickedMain) return;

    const category = detectCategory(path.basename(pickedMain), '', job.config?.mode);
    job.category = category;
    const targetDir = this.resolveTargetDir(category);

    const destMain = resolveUniqueFilePath(targetDir, path.basename(pickedMain));
    this.moveFileSafe(pickedMain, destMain);
    job.finalFilePath = destMain;
    job.filename = path.basename(destMain);

    const extraFiles = [];
    for (const f of files) {
      if (f.full === pickedMain) continue;
      if (subExts.has(path.extname(f.name).toLowerCase()) && fs.existsSync(f.full)) {
        const destSub = resolveUniqueFilePath(targetDir, f.name);
        this.moveFileSafe(f.full, destSub);
        extraFiles.push({ name: path.basename(destSub), fullPath: destSub, sizeBytes: f.size });
      }
    }
    job.extraFiles = extraFiles;
    this.cleanupDir(job.workDir);
  }

  moveFileSafe(src, dest) {
    try {
      fs.renameSync(src, dest);
    } catch {
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
    }
  }

  pauseJob(id) {
    const job = this.jobs.get(id);
    if (!job) return null;
    if (job.engine !== 'http') {
      throw new Error('Duraklat/Devam Et yalnızca HTTP dosya indirmelerinde desteklenir.');
    }
    const runner = this.activeRunners.get(id);
    if (runner?.task) {
      runner.task.pause();
    } else if (job.status === 'queued') {
      job.status = 'paused';
      job.phase = 'Duraklatıldı';
      this.saveHistory();
      this.emitUpdate(job);
    }
    return this.serializeJob(job);
  }

  resumeJob(id) {
    const job = this.jobs.get(id);
    if (!job) return null;
    if (job.status !== 'paused' && job.status !== 'failed') {
      return this.serializeJob(job);
    }
    job.status = 'queued';
    job.phase = 'Devam etmek için sırada...';
    job.error = null;
    this.saveHistory();
    this.emitUpdate(job);
    this.drainQueue();
    return this.serializeJob(job);
  }

  refreshJobUrl(id, newUrl, headers = {}) {
    const job = this.jobs.get(id);
    if (!job) return null;
    job.url = newUrl;
    if (job.config) job.config.url = newUrl;
    if (headers && Object.keys(headers).length > 0) {
      this.runtimeHeaders.set(id, headers);
    }
    this.appendLog(job, `Bağlantı yenilendi: ${newUrl}`);
    return this.resumeJob(id);
  }

  pauseAll() {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.engine === 'http' && (job.status === 'downloading' || job.status === 'queued')) {
        this.pauseJob(job.id);
        count++;
      }
    }
    return count;
  }

  resumeAll() {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.status === 'paused') {
        this.resumeJob(job.id);
        count++;
      }
    }
    return count;
  }

  cancelJob(id) {
    const job = this.jobs.get(id);
    if (!job) return null;

    job.status = 'cancelled';
    job.phase = 'İptal edildi';
    job.speed = null;
    job.speedBps = 0;
    job.eta = null;

    const runner = this.activeRunners.get(id);
    if (runner?.task) {
      runner.task.cancel();
    } else if (runner?.child?.pid) {
      if (process.platform === 'win32') {
        execFile('taskkill', ['/PID', String(runner.child.pid), '/T', '/F'], { windowsHide: true }, () => {
          this.cleanupDir(job.workDir);
        });
      } else {
        runner.child.kill('SIGTERM');
      }
      safeUnlink(runner.cookieFile);
      this.activeRunners.delete(id);
    }

    this.saveHistory();
    this.emitUpdate(job);
    this.drainQueue();
    return this.serializeJob(job);
  }

  revealJobFile(id) {
    const job = this.jobs.get(id);
    if (!job || !job.finalFilePath || !fs.existsSync(job.finalFilePath)) {
      throw new Error('Dosya diskte bulunamadı.');
    }
    revealInFileManager(job.finalFilePath);
    return { revealed: true, path: job.finalFilePath };
  }

  deleteJob(id, deleteDiskFile = false) {
    const job = this.jobs.get(id);
    if (!job) return false;
    if (this.activeRunners.has(id)) {
      this.cancelJob(id);
    }
    this.cleanupDir(job.workDir);
    if (deleteDiskFile && job.finalFilePath && fs.existsSync(job.finalFilePath)) {
      safeUnlink(job.finalFilePath);
    }
    this.runtimeHeaders.delete(id);
    this.jobs.delete(id);
    this.emitters.delete(id);
    this.saveHistory();
    this.globalEmitter.emit('update', { type: 'deleted', id, stats: this.getGlobalStats() });
    return true;
  }

  clearFinished() {
    let removed = 0;
    for (const [id, job] of this.jobs.entries()) {
      if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
        this.cleanupDir(job.workDir);
        this.runtimeHeaders.delete(id);
        this.jobs.delete(id);
        this.emitters.delete(id);
        removed++;
      }
    }
    this.saveHistory();
    this.globalEmitter.emit('update', { type: 'cleared', stats: this.getGlobalStats() });
    return removed;
  }

  cleanupDir(dirPath) {
    try {
      if (dirPath && dirPath.startsWith(DOWNLOADS_DIR) && fs.existsSync(dirPath)) {
        fs.rmSync(dirPath, { recursive: true, force: true });
      }
    } catch {
      // ignore locked temp files on Windows
    }
  }
}
