import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.dirname + '/');

export const ROOT_DIR = path.resolve(import.meta.dirname, '..');
export const BIN_DIR = path.join(ROOT_DIR, 'bin');
export const DOWNLOADS_DIR = path.join(ROOT_DIR, 'downloads');

const isWin = process.platform === 'win32';
let cachedStatus = null;
let cachedAt = 0;
let inFlightStatus = null;
const STATUS_TTL_MS = 300_000;

function existsNonEmpty(filePath) {
  try {
    return Boolean(filePath && fs.existsSync(filePath) && fs.statSync(filePath).size > 0);
  } catch {
    return false;
  }
}

export function resolveBinaries() {
  const localYtDlp = path.join(BIN_DIR, isWin ? 'yt-dlp.exe' : 'yt-dlp');
  const localFfmpeg = path.join(BIN_DIR, isWin ? 'ffmpeg.exe' : 'ffmpeg');
  const localFfprobe = path.join(BIN_DIR, isWin ? 'ffprobe.exe' : 'ffprobe');

  let ffmpegPath = existsNonEmpty(localFfmpeg) ? localFfmpeg : null;
  if (!ffmpegPath) {
    try {
      const staticPath = require('ffmpeg-static');
      if (existsNonEmpty(staticPath)) ffmpegPath = staticPath;
    } catch {
      // fallback to PATH
    }
  }

  let ffprobePath = existsNonEmpty(localFfprobe) ? localFfprobe : null;
  if (!ffprobePath) {
    try {
      const staticMod = require('ffprobe-static');
      if (existsNonEmpty(staticMod?.path)) ffprobePath = staticMod.path;
    } catch {
      // fallback to PATH
    }
  }

  const ytdlpPath = existsNonEmpty(localYtDlp) ? localYtDlp : 'yt-dlp';
  const ffmpegLocation =
    existsNonEmpty(localFfmpeg) && existsNonEmpty(localFfprobe)
      ? BIN_DIR
      : ffmpegPath || null;

  return {
    ytdlpPath,
    ffmpegPath: ffmpegPath || 'ffmpeg',
    ffprobePath: ffprobePath || 'ffprobe',
    ffmpegLocation,
    nodePath: process.execPath,
    binDir: BIN_DIR,
  };
}

function formatShortVersion(rawLine) {
  if (!rawLine) return 'ok';
  const ffMatch = rawLine.match(/^(?:ffmpeg|ffprobe)\s+version\s+([^\s]+)/i);
  if (ffMatch) return ffMatch[1];
  return rawLine.slice(0, 40);
}

async function probeVersion(cmd, args) {
  try {
    const { stdout } = await execFileAsync(cmd, args, {
      timeout: 25_000,
      windowsHide: true,
    });
    const firstLine = stdout.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() || 'ok';
    return { ok: true, version: formatShortVersion(firstLine), path: cmd };
  } catch (err) {
    return { ok: false, version: null, path: cmd, error: err.message };
  }
}

export async function getBinaryStatus(forceRefresh = false) {
  if (!forceRefresh && cachedStatus && Date.now() - cachedAt < STATUS_TTL_MS) {
    return cachedStatus;
  }
  if (!forceRefresh && inFlightStatus) {
    return inFlightStatus;
  }

  const runProbe = async () => {
    const bins = resolveBinaries();
    const [ytdlp, ffmpeg, ffprobe] = await Promise.all([
      probeVersion(bins.ytdlpPath, ['--version']),
      probeVersion(bins.ffmpegPath, ['-version']),
      probeVersion(bins.ffprobePath, ['-version']),
    ]);

    const result = {
      ready: ytdlp.ok && ffmpeg.ok,
      ytdlp,
      ffmpeg,
      ffprobe,
      node: { ok: true, version: process.version, path: bins.nodePath },
      checkedAt: new Date().toISOString(),
    };
    if (result.ready || !cachedStatus) {
      cachedStatus = result;
      cachedAt = Date.now();
    }
    return cachedStatus;
  };

  inFlightStatus = runProbe().finally(() => {
    inFlightStatus = null;
  });
  return inFlightStatus;
}

export function invalidateBinaryCache() {
  cachedStatus = null;
  cachedAt = 0;
}

export async function updateYtDlp() {
  const { ytdlpPath } = resolveBinaries();
  const { stdout, stderr } = await execFileAsync(ytdlpPath, ['-U'], {
    timeout: 90_000,
    windowsHide: true,
  });
  invalidateBinaryCache();
  const status = await getBinaryStatus(true);
  return {
    output: [stdout, stderr].filter(Boolean).join('\n').trim(),
    status,
  };
}

export function buildChildEnv() {
  const nodeDir = path.dirname(process.execPath);
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') || 'PATH';
  const currentPath = process.env[pathKey] || '';
  const mergedPath = [BIN_DIR, nodeDir, currentPath].filter(Boolean).join(path.delimiter);
  return {
    ...process.env,
    [pathKey]: mergedPath,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
  };
}
