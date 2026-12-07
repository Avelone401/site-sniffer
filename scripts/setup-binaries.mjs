import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const BIN_DIR = path.join(ROOT_DIR, 'bin');
const isWin = process.platform === 'win32';
const force = process.argv.includes('--force');

const YTDLP_NAME = isWin ? 'yt-dlp.exe' : 'yt-dlp';
const YTDLP_URL = isWin
  ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
  : process.platform === 'darwin'
    ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos'
    : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

fs.mkdirSync(BIN_DIR, { recursive: true });

async function ensureYtDlp() {
  const target = path.join(BIN_DIR, YTDLP_NAME);
  if (!force && fs.existsSync(target) && fs.statSync(target).size > 1_000_000) {
    console.log(`[setup] yt-dlp already present at ${target}`);
    return target;
  }

  console.log(`[setup] Downloading latest ${YTDLP_NAME} from GitHub Releases...`);
  const res = await fetch(YTDLP_URL, {
    redirect: 'follow',
    headers: { 'User-Agent': 'yt-studio-downloader/1.0' },
  });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download yt-dlp (${res.status} ${res.statusText})`);
  }

  const tmpPath = `${target}.tmp`;
  const out = fs.createWriteStream(tmpPath);
  await pipeline(Readable.fromWeb(res.body), out);

  if (!isWin) {
    fs.chmodSync(tmpPath, 0o755);
  }
  fs.renameSync(tmpPath, target);
  console.log(`[setup] Saved ${target}`);
  return target;
}

async function copyStaticBinary(moduleName, targetName, extractPath) {
  const target = path.join(BIN_DIR, targetName);
  if (!force && fs.existsSync(target) && fs.statSync(target).size > 1_000_000) {
    console.log(`[setup] ${targetName} already present at ${target}`);
    return target;
  }

  const mod = await import(moduleName);
  const srcPath = extractPath(mod);
  if (!srcPath || !fs.existsSync(srcPath)) {
    throw new Error(`Could not locate binary from ${moduleName}`);
  }

  fs.copyFileSync(srcPath, target);
  if (!isWin) {
    fs.chmodSync(target, 0o755);
  }
  console.log(`[setup] Copied ${targetName} from ${moduleName}`);
  return target;
}

function readVersion(binPath, args) {
  try {
    const out = execFileSync(binPath, args, { encoding: 'utf8', timeout: 15000 });
    return out.split(/\r?\n/)[0]?.trim() || 'ok';
  } catch (err) {
    return `ERROR: ${err.message}`;
  }
}

async function main() {
  const ytdlpPath = await ensureYtDlp();
  const ffmpegPath = await copyStaticBinary(
    'ffmpeg-static',
    isWin ? 'ffmpeg.exe' : 'ffmpeg',
    (m) => m.default
  );
  const ffprobePath = await copyStaticBinary(
    'ffprobe-static',
    isWin ? 'ffprobe.exe' : 'ffprobe',
    (m) => m.default?.path || m.path
  );

  console.log('[setup] Verifying binaries:');
  console.log(`  yt-dlp  : ${readVersion(ytdlpPath, ['--version'])}`);
  console.log(`  ffmpeg  : ${readVersion(ffmpegPath, ['-version'])}`);
  console.log(`  ffprobe : ${readVersion(ffprobePath, ['-version'])}`);
  console.log(`  node    : ${process.version}`);
}

main().catch((err) => {
  console.error('[setup] Failed:', err.message);
  process.exitCode = 1;
});
