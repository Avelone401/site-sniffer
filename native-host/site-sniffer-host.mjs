import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const PID_FILE = path.join(ROOT_DIR, 'downloads', 'server.pid');
const SERVER_PORT = Number(process.env.PORT || 3456);
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;
export const HOST_NAME = 'com.sitesniffer.host';

export function encodeNativeMessage(obj) {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length, 0);
  return Buffer.concat([header, payload]);
}

function writeNativeMessage(obj) {
  process.stdout.write(encodeNativeMessage(obj));
}

async function isServerAlive(timeoutMs = 900) {
  try {
    const res = await fetch(`${SERVER_URL}/api/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readStoredPid() {
  try {
    const raw = fs.readFileSync(PID_FILE, 'utf8').trim();
    const pid = Number(raw);
    return Number.isInteger(pid) && pid > 1 ? pid : null;
  } catch {
    return null;
  }
}

function removePidFile() {
  try {
    if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
  } catch {
    // ignore
  }
}

async function startServerSilent() {
  if (await isServerAlive(600)) {
    return { ok: true, running: true, alreadyRunning: true, url: SERVER_URL };
  }

  const serverScript = path.join(ROOT_DIR, 'server', 'index.mjs');
  if (!fs.existsSync(serverScript)) {
    return { ok: false, running: false, error: 'Sunucu dosyası (server/index.mjs) bulunamadı.' };
  }

  fs.mkdirSync(path.join(ROOT_DIR, 'downloads'), { recursive: true });

  const child = spawn(process.execPath, [serverScript], {
    cwd: ROOT_DIR,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      PORT: String(SERVER_PORT),
      HOST: '127.0.0.1',
      SITE_SNIFFER_HEADLESS: '1',
    },
  });
  child.unref();

  if (child.pid) {
    try {
      fs.writeFileSync(PID_FILE, String(child.pid), 'utf8');
    } catch {
      // ignore
    }
  }

  const deadline = Date.now() + 9000;
  while (Date.now() < deadline) {
    if (await isServerAlive(500)) {
      return { ok: true, running: true, pid: child.pid, url: SERVER_URL };
    }
    await sleep(150);
  }

  return {
    ok: false,
    running: false,
    error: 'Site Sniffer motoru başlatılamadı (zaman aşımı).',
  };
}

async function stopServerSilent() {
  if (await isServerAlive(600)) {
    try {
      await fetch(`${SERVER_URL}/api/shutdown`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Site-Sniffer-Control': '1',
        },
        signal: AbortSignal.timeout(1500),
      });
    } catch {
      // server may close connection immediately while shutting down
    }

    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      if (!(await isServerAlive(350))) {
        removePidFile();
        return { ok: true, running: false };
      }
      await sleep(120);
    }
  }

  // Fallback: terminate tracked PID if port is still occupied
  const pid = readStoredPid();
  if (pid) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // already exited
    }
    removePidFile();
  }

  const stillAlive = await isServerAlive(400);
  return { ok: !stillAlive, running: stillAlive };
}

export async function handleHostMessage(msg) {
  const action = msg?.action || '';
  if (action === 'ping') {
    return { ok: true, host: HOST_NAME, version: '1.0.0', rootDir: ROOT_DIR, url: SERVER_URL };
  }
  if (action === 'status') {
    const running = await isServerAlive(800);
    return { ok: true, running, url: SERVER_URL };
  }
  if (action === 'start') {
    return await startServerSilent();
  }
  if (action === 'stop') {
    return await stopServerSilent();
  }
  return { ok: false, error: `Bilinmeyen komut: ${String(action)}` };
}

function runStdioLoop() {
  let buffer = Buffer.alloc(0);
  let processing = Promise.resolve();

  process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4) {
      const msgLen = buffer.readUInt32LE(0);
      if (msgLen > 1024 * 1024) {
        process.exit(1);
      }
      if (buffer.length < 4 + msgLen) break;

      const raw = buffer.subarray(4, 4 + msgLen).toString('utf8');
      buffer = buffer.subarray(4 + msgLen);

      processing = processing.then(async () => {
        try {
          const parsed = JSON.parse(raw);
          const reply = await handleHostMessage(parsed);
          writeNativeMessage(reply);
        } catch (err) {
          writeNativeMessage({ ok: false, error: err?.message || 'Geçersiz istek.' });
        }
      });
    }
  });

  process.stdin.on('end', () => {
    void processing.finally(() => process.exit(0));
  });
}

const entryArg = process.argv[1] || '';
if (
  entryArg &&
  (import.meta.url === `file:///${entryArg.replace(/\\/g, '/')}` ||
    entryArg.endsWith('site-sniffer-host.mjs'))
) {
  runStdioLoop();
}
