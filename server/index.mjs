import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';

dns.setDefaultResultOrder('ipv4first');
import { DOWNLOADS_DIR, getBinaryStatus, ROOT_DIR, updateYtDlp } from './binaries.mjs';
import { probeHttpUrl } from './http-engine.mjs';
import { JobManager } from './jobs.mjs';
import { loadServerSettings, updateServerSettings } from './settings.mjs';
import {
  sanitizeForwardedHeaders,
  validateDownloadConfig,
  validateHttpDownloadConfig,
  validatePublicHttpUrl,
  validateThumbnailUrl,
} from './validation.mjs';
import { analyzeUrl } from './ytdlp.mjs';

export function createApp({ onShutdown } = {}) {
  const app = express();
  const jobs = new JobManager();
  const handoffStore = new Map(); // token -> { url, title, headers, modeHint, createdAt }

  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  // Allow local Brave/Chrome extension requests to communicate with localhost API
  app.use((req, res, next) => {
    const origin = req.headers.origin || '';
    if (
      origin.startsWith('chrome-extension://') ||
      origin.startsWith('moz-extension://') ||
      origin === 'http://127.0.0.1:3456' ||
      origin === 'http://localhost:3456' ||
      origin === 'http://localhost:5173'
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Site-Sniffer-Control');
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  // Health & binary readiness
  app.get('/api/health', async (req, res) => {
    try {
      const force = req.query.refresh === '1';
      const status = await getBinaryStatus(force);
      res.json({
        ...status,
        httpEngine: { ok: true, version: 'Multi-Segment (1–16x)', path: 'built-in' },
        extensionDir: path.join(ROOT_DIR, 'extension'),
      });
    } catch (err) {
      res.status(500).json({ ready: false, error: err.message });
    }
  });

  // Server IDM settings
  app.get('/api/settings', (_req, res) => {
    res.json({
      settings: loadServerSettings(),
      extensionDir: path.join(ROOT_DIR, 'extension'),
    });
  });

  app.put('/api/settings', (req, res) => {
    try {
      const updated = updateServerSettings(req.body || {});
      jobs.drainQueue();
      res.json({ settings: updated });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // Update yt-dlp
  app.post('/api/update-ytdlp', async (_req, res) => {
    try {
      const result = await updateYtDlp();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: `yt-dlp güncellenemedi: ${err.message}` });
    }
  });

  // Graceful browser-triggered shutdown (loopback + trusted origin or native-host header only)
  app.post('/api/shutdown', (req, res) => {
    const ip = req.socket?.remoteAddress || '';
    const isLoopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    const origin = req.headers.origin || '';
    const hasControlHeader = req.headers['x-site-sniffer-control'] === '1';
    const isTrustedOrigin =
      origin.startsWith('chrome-extension://') ||
      origin.startsWith('moz-extension://') ||
      origin === 'http://127.0.0.1:3456' ||
      origin === 'http://localhost:3456' ||
      origin === 'http://localhost:5173';

    if (!isLoopback || (!isTrustedOrigin && !hasControlHeader)) {
      return res.status(403).json({ error: 'Yetkisiz kapatma isteği.' });
    }

    res.json({ ok: true, stopping: true });

    if (typeof onShutdown === 'function') {
      setTimeout(() => onShutdown(), 30);
    }
  });

  // Extension Handoff (stores cookies/headers safely in memory, passes short token in URL)
  app.post('/api/handoff', (req, res) => {
    const check = validatePublicHttpUrl(req.body?.url);
    if (!check.valid) return res.status(400).json({ error: check.error });

    // Prune expired handoffs (> 5 min)
    const now = Date.now();
    for (const [k, v] of handoffStore.entries()) {
      if (now - v.createdAt > 5 * 60_000) handoffStore.delete(k);
    }

    const token = crypto.randomBytes(8).toString('hex');
    handoffStore.set(token, {
      url: check.normalizedUrl,
      title: typeof req.body?.title === 'string' ? req.body.title.slice(0, 200) : '',
      headers: sanitizeForwardedHeaders(req.body?.headers),
      forceEngine: req.body?.forceEngine === 'http' || req.body?.forceEngine === 'media' ? req.body.forceEngine : 'auto',
      createdAt: now,
    });
    res.json({ token, studioUrl: `http://127.0.0.1:${process.env.PORT || 3456}/?handoff=${token}` });
  });

  app.get('/api/handoff/:token', (req, res) => {
    const entry = handoffStore.get(req.params.token);
    if (!entry) return res.status(404).json({ error: 'Aktarım süresi dolmuş.' });
    // Keep token readable once for inspection; headers stay server-side if needed
    res.json({
      url: entry.url,
      title: entry.title,
      forceEngine: entry.forceEngine,
      hasHeaders: Object.keys(entry.headers).length > 0,
      token: req.params.token,
    });
  });

  // Universal smart analyze (YouTube, 1800+ media sites, HLS/DASH streams, OR direct files!)
  app.post('/api/analyze', async (req, res) => {
    try {
      const check = validatePublicHttpUrl(req.body?.url);
      if (!check.valid) {
        return res.status(400).json({ error: check.error });
      }

      const handoffHeaders = req.body?.handoffToken ? handoffStore.get(req.body.handoffToken)?.headers : null;
      const headers = handoffHeaders || sanitizeForwardedHeaders(req.body?.headers);
      const cookiesFromBrowser = typeof req.body?.cookiesFromBrowser === 'string' ? req.body.cookiesFromBrowser : 'none';
      const playlistMode = Boolean(req.body?.playlistMode || check.isPlaylistOnly);
      const forceEngine = req.body?.forceEngine || 'auto';

      // Direct file probe path
      if (forceEngine === 'http' || (forceEngine === 'auto' && check.kindHint === 'file')) {
        const probe = await probeHttpUrl(check.normalizedUrl, headers);
        if (!probe.isHtml || forceEngine === 'http') {
          return res.json(probe);
        }
      }

      // Unknown host/path: fast probe to distinguish binary download vs media webpage
      if (forceEngine === 'auto' && check.kindHint === 'unknown') {
        try {
          const probe = await probeHttpUrl(check.normalizedUrl, headers);
          if (!probe.isHtml && probe.contentType !== 'text/plain') {
            return res.json(probe);
          }
        } catch {
          // fall through to yt-dlp
        }
      }

      // Media / Stream analysis via yt-dlp
      const data = await analyzeUrl(check.normalizedUrl, { cookiesFromBrowser, playlistMode, headers });
      res.json({
        ...data,
        hasPlaylist: check.hasPlaylist,
        playlistId: check.playlistId,
        sourceUrl: check.normalizedUrl,
      });
    } catch (err) {
      res.status(422).json({ error: err.message });
    }
  });

  // Download thumbnail safely
  app.get('/api/thumbnail', async (req, res) => {
    const safeUrl = validateThumbnailUrl(req.query.url);
    if (!safeUrl) {
      return res.status(400).json({ error: 'Geçersiz kapak görseli bağlantısı.' });
    }
    try {
      const upstream = await fetch(safeUrl);
      if (!upstream.ok) return res.status(502).json({ error: 'Kapak görseli indirilemedi.' });
      const contentType = upstream.headers.get('content-type') || 'image/jpeg';
      const ext = contentType.includes('webp') ? 'webp' : contentType.includes('png') ? 'png' : 'jpg';
      const name = String(req.query.name || 'thumbnail').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${name}.${ext}"`);
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Global real-time SSE feed (live queue updates + extension pushes + speed stats)
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const send = (payload) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
    send({ type: 'snapshot', jobs: jobs.listJobs(), stats: jobs.getGlobalStats() });

    const onUpdate = (payload) => send(payload);
    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
    jobs.globalEmitter.on('update', onUpdate);

    req.on('close', () => {
      clearInterval(heartbeat);
      jobs.globalEmitter.off('update', onUpdate);
    });
  });

  // List jobs + global stats
  app.get('/api/downloads', (_req, res) => {
    res.json({ jobs: jobs.listJobs(), stats: jobs.getGlobalStats() });
  });

  const createDownloadHandler = (forceHttp) => (req, res) => {
    const body = forceHttp ? { ...(req.body || {}), engine: 'http' } : { ...(req.body || {}) };
    if (body.handoffToken && handoffStore.has(body.handoffToken)) {
      body.headers = handoffStore.get(body.handoffToken).headers;
    }
    const validated = forceHttp
      ? validateHttpDownloadConfig(body, loadServerSettings())
      : validateDownloadConfig(body, loadServerSettings());
    if (!validated.valid) return res.status(400).json({ error: validated.error });
    res.status(201).json({ job: jobs.createAndStartJob(validated.config) });
  };

  // Start media or HTTP download job
  app.post('/api/downloads', createDownloadHandler(false));
  app.post('/api/downloads/http', createDownloadHandler(true));

  // Batch URL import
  app.post('/api/downloads/batch', (req, res) => {
    const rawUrls = Array.isArray(req.body?.urls) ? req.body.urls.slice(0, 50) : [];
    if (rawUrls.length === 0) {
      return res.status(400).json({ error: 'En az bir geçerli bağlantı girin.' });
    }
    const defaults = loadServerSettings();
    const created = [];
    const errors = [];
    const engineChoice = req.body?.engine || 'auto';

    for (const raw of rawUrls) {
      const check = validatePublicHttpUrl(raw);
      if (!check.valid) {
        errors.push({ url: raw, error: check.error });
        continue;
      }
      const useHttp = engineChoice === 'http' || (engineChoice === 'auto' && check.kindHint === 'file');
      const payload = useHttp
        ? {
            engine: 'http',
            url: check.normalizedUrl,
            connections: req.body?.connections || defaults.defaultConnections,
            category: req.body?.category || 'auto',
          }
        : {
            engine: 'media',
            url: check.normalizedUrl,
            mode: req.body?.mode || 'video',
            resolution: req.body?.resolution || '1080',
            container: req.body?.container || 'mp4',
            audioFormat: req.body?.audioFormat || 'mp3',
            audioBitrate: req.body?.audioBitrate || '320',
            embedThumbnail: true,
            embedMetadata: true,
            cookiesFromBrowser: req.body?.cookiesFromBrowser || 'none',
          };

      const validated = validateDownloadConfig(payload, defaults);
      if (validated.valid) {
        created.push(jobs.createAndStartJob(validated.config));
      } else {
        errors.push({ url: raw, error: validated.error });
      }
    }

    res.status(201).json({ jobs: created, errors });
  });

  // Bulk pause / resume
  app.post('/api/downloads/pause-all', (_req, res) => {
    res.json({ paused: jobs.pauseAll() });
  });

  app.post('/api/downloads/resume-all', (_req, res) => {
    res.json({ resumed: jobs.resumeAll() });
  });

  // Job lifecycle actions
  app.post('/api/downloads/:id/pause', (req, res) => {
    try {
      const updated = jobs.pauseJob(req.params.id);
      if (!updated) return res.status(404).json({ error: 'Görev bulunamadı.' });
      res.json({ job: updated });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/downloads/:id/resume', (req, res) => {
    const updated = jobs.resumeJob(req.params.id);
    if (!updated) return res.status(404).json({ error: 'Görev bulunamadı.' });
    res.json({ job: updated });
  });

  app.post('/api/downloads/:id/refresh-url', (req, res) => {
    const check = validatePublicHttpUrl(req.body?.url);
    if (!check.valid) return res.status(400).json({ error: check.error });
    const updated = jobs.refreshJobUrl(
      req.params.id,
      check.normalizedUrl,
      sanitizeForwardedHeaders(req.body?.headers)
    );
    if (!updated) return res.status(404).json({ error: 'Görev bulunamadı.' });
    res.json({ job: updated });
  });

  app.post('/api/downloads/:id/cancel', (req, res) => {
    const updated = jobs.cancelJob(req.params.id);
    if (!updated) return res.status(404).json({ error: 'İndirme görevi bulunamadı.' });
    res.json({ job: updated });
  });

  app.post('/api/downloads/:id/reveal', (req, res) => {
    try {
      const result = jobs.revealJobFile(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err.message });
    }
  });

  app.delete('/api/downloads/:id', (req, res) => {
    const deleteFile = req.query.deleteFile === '1';
    const ok = jobs.deleteJob(req.params.id, deleteFile);
    if (!ok) return res.status(404).json({ error: 'İndirme görevi bulunamadı.' });
    res.json({ deleted: true });
  });

  app.delete('/api/downloads', (_req, res) => {
    res.json({ removed: jobs.clearFinished() });
  });

  // Stream completed file to browser
  app.get('/api/downloads/:id/file', (req, res) => {
    const job = jobs.getJob(req.params.id);
    if (!job || !job.finalFilePath || !fs.existsSync(job.finalFilePath)) {
      return res.status(404).json({ error: 'İndirilen dosya diskte bulunamadı.' });
    }
    const stat = fs.statSync(job.finalFilePath);
    const filename = job.filename || path.basename(job.finalFilePath);
    const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
    const encoded = encodeURIComponent(filename);

    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`
    );
    fs.createReadStream(job.finalFilePath).pipe(res);
  });

  // Download sidecar subtitle file
  app.get('/api/downloads/:id/extra/:name', (req, res) => {
    const job = jobs.getJob(req.params.id);
    if (!job) return res.status(404).json({ error: 'Görev bulunamadı.' });
    const safeName = path.basename(req.params.name);
    const match = (job.extraFiles || []).find((f) => f.name === safeName);
    const target = match?.fullPath || path.resolve(job.workDir, safeName);
    if (!target || !fs.existsSync(target)) {
      return res.status(404).json({ error: 'Dosya bulunamadı.' });
    }
    const encoded = encodeURIComponent(safeName);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encoded}`);
    fs.createReadStream(target).pipe(res);
  });

  // Serve built frontend
  const distDir = path.join(ROOT_DIR, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const entryArg = process.argv[1] || '';
if (
  entryArg &&
  (import.meta.url === `file:///${entryArg.replace(/\\/g, '/')}` ||
    entryArg.endsWith('server\\index.mjs') ||
    entryArg.endsWith('server/index.mjs'))
) {
  const port = Number(process.env.PORT || 3456);
  const host = process.env.HOST || '127.0.0.1';
  const pidFile = path.join(DOWNLOADS_DIR, 'server.pid');
  let server;

  const cleanupPid = () => {
    try {
      if (fs.existsSync(pidFile)) fs.unlinkSync(pidFile);
    } catch {
      // ignore
    }
  };

  const gracefulExit = () => {
    cleanupPid();
    if (server) {
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 600).unref();
    } else {
      process.exit(0);
    }
  };

  const app = createApp({ onShutdown: gracefulExit });
  server = app.listen(port, host, () => {
    try {
      fs.mkdirSync(DOWNLOADS_DIR, { recursive: true });
      fs.writeFileSync(pidFile, String(process.pid), 'utf8');
    } catch {
      // ignore
    }
    console.log(`Site Sniffer listening at http://${host}:${port}`);
  });

  process.on('SIGINT', gracefulExit);
  process.on('SIGTERM', gracefulExit);
  process.on('exit', cleanupPid);
}
