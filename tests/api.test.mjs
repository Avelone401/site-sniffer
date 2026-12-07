import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ROOT_DIR } from '../server/binaries.mjs';
import { createApp } from '../server/index.mjs';
import { encodeNativeMessage, handleHostMessage } from '../native-host/site-sniffer-host.mjs';
import { computeExtensionIdFromKey } from '../scripts/install-native-host.mjs';

describe('Express Site Sniffer API & Extension artifacts', () => {
  let server;
  let baseUrl;
  let shutdownCalled = false;

  before(async () => {
    const app = createApp({
      onShutdown: () => {
        shutdownCalled = true;
      },
    });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('reports all local engines healthy at GET /api/health', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ready, true);
    assert.equal(data.httpEngine.ok, true);
    assert.equal(data.ytdlp.ok, true);
    assert.equal(data.ffmpeg.ok, true);
    assert.equal(data.ffprobe.ok, true);
    assert.equal(data.node.ok, true);
  });

  it('serves built Site Sniffer frontend at GET /', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('Site Sniffer'));
  });

  it('blocks SSRF / private IP URLs on analyze, downloads, and thumbnail', async () => {
    const aRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://192.168.1.1/admin' }),
    });
    assert.equal(aRes.status, 400);

    const dRes = await fetch(`${baseUrl}/api/downloads/http`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data' }),
    });
    assert.equal(dRes.status, 400);

    const tRes = await fetch(`${baseUrl}/api/thumbnail?url=${encodeURIComponent('http://127.0.0.1:3456/api/health')}`);
    assert.equal(tRes.status, 400);
  });

  it('supports Brave extension CORS and secure handoff token flow', async () => {
    const res = await fetch(`${baseUrl}/api/handoff`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://abcdefghijklmnop',
      },
      body: JSON.stringify({
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Demo',
        headers: { referer: 'https://www.youtube.com/', cookie: 'session=abc' },
      }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), 'chrome-extension://abcdefghijklmnop');
    const created = await res.json();
    assert.ok(created.token);

    const readRes = await fetch(`${baseUrl}/api/handoff/${created.token}`);
    assert.equal(readRes.status, 200);
    const payload = await readRes.json();
    assert.equal(payload.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(payload.hasHeaders, true);
    assert.equal('headers' in payload, false, 'Sensitive cookies must not leak back in GET handoff');
  });

  it('has valid Manifest V3 Brave extension with exact PNG icon dimensions', () => {
    const extDir = path.join(ROOT_DIR, 'extension');
    const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.manifest_version, 3);
    assert.ok(manifest.background?.service_worker);
    assert.ok(manifest.action?.default_popup);
    assert.ok(manifest.side_panel?.default_path);
    assert.ok(manifest.permissions.includes('tabs'));
    assert.ok(manifest.permissions.includes('nativeMessaging'));
    assert.ok(manifest.permissions.includes('sidePanel'));
    assert.ok(manifest.key, 'Fixed public key required for stable Native Messaging Extension ID');

    const derivedId = computeExtensionIdFromKey(manifest.key);
    assert.match(derivedId, /^[a-p]{32}$/);
    assert.ok(fs.existsSync(path.join(extDir, manifest.side_panel.default_path)));

    const bgSrc = fs.readFileSync(path.join(extDir, 'background.js'), 'utf8');
    assert.equal(
      /chrome\.tabs\.query\s*\(\s*\{\s*url\s*:[^}]*serverUrl/.test(bgSrc),
      false,
      'chrome.tabs.query({ url }) must not use port-bearing serverUrl match patterns'
    );

    for (const [sizeStr, relPath] of Object.entries(manifest.icons)) {
      const fullPath = path.join(extDir, relPath);
      assert.ok(fs.existsSync(fullPath), `Missing icon: ${relPath}`);
      const buf = fs.readFileSync(fullPath);
      // Verify PNG signature & IHDR dimensions
      assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      assert.equal(w, Number(sizeStr));
      assert.equal(h, Number(sizeStr));
    }
  });

  it('guards POST /api/shutdown against untrusted cross-site origins and accepts extension/control calls', async () => {
    shutdownCalled = false;
    const blocked = await fetch(`${baseUrl}/api/shutdown`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blocked.status, 403);
    assert.equal(shutdownCalled, false);

    const allowed = await fetch(`${baseUrl}/api/shutdown`, {
      method: 'POST',
      headers: {
        Origin: 'chrome-extension://pcnnggkffbaolpdcoomgmbbpdfkalneg',
        'X-Site-Sniffer-Control': '1',
      },
    });
    assert.equal(allowed.status, 200);
    const data = await allowed.json();
    assert.equal(data.ok, true);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(shutdownCalled, true);
  });

  it('encodes Native Messaging frames and responds to ping cleanly', async () => {
    const reply = await handleHostMessage({ action: 'ping' });
    assert.equal(reply.ok, true);
    assert.equal(reply.host, 'com.sitesniffer.host');

    const frame = encodeNativeMessage(reply);
    const len = frame.readUInt32LE(0);
    assert.equal(len, frame.length - 4);
    assert.deepEqual(JSON.parse(frame.subarray(4).toString('utf8')), reply);
  });
});
