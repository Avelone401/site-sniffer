import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MultiSegmentDownloadTask, probeHttpUrl } from '../server/http-engine.mjs';

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

describe('MultiSegmentDownloadTask (8-segment Range, Pause/Resume & Link Refresh)', () => {
  const payload = crypto.randomBytes(2 * 1024 * 1024 + 13_579); // ~2.01 MB deterministic random bytes
  const expectedHash = sha256(payload);
  let fileServer;
  let serverUrl;
  let tempRoot;

  before(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'site-sniffer-http-test-'));

    fileServer = http.createServer((req, res) => {
      const urlPath = req.url || '/';
      if (urlPath === '/expired.zip') {
        res.writeHead(403);
        res.end('Link expired');
        return;
      }

      const slowMode = urlPath.includes('slow=1');
      const headers = {
        'Content-Type': 'application/zip',
        'Accept-Ranges': 'bytes',
        'Content-Disposition': 'attachment; filename="sample-archive.zip"',
      };

      if (req.method === 'HEAD') {
        res.writeHead(200, { ...headers, 'Content-Length': String(payload.length) });
        res.end();
        return;
      }

      const range = req.headers.range;
      let start = 0;
      let end = payload.length - 1;
      let status = 200;

      if (range) {
        const m = range.match(/bytes=(\d+)-(\d*)/);
        if (m) {
          start = Number(m[1]);
          end = m[2] ? Math.min(payload.length - 1, Number(m[2])) : payload.length - 1;
          status = 206;
          headers['Content-Range'] = `bytes ${start}-${end}/${payload.length}`;
        }
      }

      const slice = payload.subarray(start, end + 1);
      res.writeHead(status, { ...headers, 'Content-Length': String(slice.length) });

      if (!slowMode) {
        res.end(slice);
        return;
      }

      // Stream in 16KB chunks every 15ms so pause can interrupt cleanly mid-flight
      let offset = 0;
      const timer = setInterval(() => {
        if (res.destroyed) {
          clearInterval(timer);
          return;
        }
        const chunk = slice.subarray(offset, offset + 16_384);
        offset += chunk.length;
        res.write(chunk);
        if (offset >= slice.length) {
          clearInterval(timer);
          res.end();
        }
      }, 15);
      req.on('close', () => clearInterval(timer));
    });

    await new Promise((resolve) => {
      fileServer.listen(0, '127.0.0.1', () => {
        serverUrl = `http://127.0.0.1:${fileServer.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => fileServer.close(resolve));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('probes file metadata, size, filename, and Range support', async () => {
    const meta = await probeHttpUrl(`${serverUrl}/download?id=1`);
    assert.equal(meta.filename, 'sample-archive.zip');
    assert.equal(meta.totalBytes, payload.length);
    assert.equal(meta.supportsRanges, true);
    assert.equal(meta.category, 'compressed');
  });

  it('downloads 8 parallel segments and produces byte-for-byte identical SHA-256', async () => {
    const workDir = path.join(tempRoot, 'work-1');
    const targetDir = path.join(tempRoot, 'out-1');
    let maxSegmentsSeen = 0;

    const task = new MultiSegmentDownloadTask({
      url: `${serverUrl}/archive.zip`,
      workDir,
      targetDir,
      customFilename: '',
      connections: 8,
      headers: {},
      getSpeedLimitBytesPerSec: () => 0,
      onProgress: (p) => {
        maxSegmentsSeen = Math.max(maxSegmentsSeen, p.segments.length);
      },
    });

    const result = await task.run();
    assert.equal(result.status, 'completed');
    assert.equal(maxSegmentsSeen, 8);
    assert.equal(result.fileSizeBytes, payload.length);

    const diskBytes = fs.readFileSync(result.finalFilePath);
    assert.equal(sha256(diskBytes), expectedHash);
  });

  it('pauses mid-download, refreshes URL, resumes from exact byte offsets, and matches SHA-256', async () => {
    const workDir = path.join(tempRoot, 'work-2');
    const targetDir = path.join(tempRoot, 'out-2');

    const task1 = new MultiSegmentDownloadTask({
      url: `${serverUrl}/archive.zip?slow=1`,
      workDir,
      targetDir,
      customFilename: 'resumed-test.zip',
      connections: 4,
      headers: {},
      getSpeedLimitBytesPerSec: () => 0,
      onProgress: (p) => {
        if (p.percent >= 20) task1.pause();
      },
    });

    const paused = await task1.run();
    assert.equal(paused.status, 'paused');
    const partialBytes = paused.state.segments.reduce((s, seg) => s + seg.downloaded, 0);
    assert.ok(partialBytes > 0 && partialBytes < payload.length, `Expected partial bytes, got ${partialBytes}`);

    // Resume using a refreshed URL (fast endpoint)
    const task2 = new MultiSegmentDownloadTask({
      url: `${serverUrl}/refreshed-archive.zip`,
      workDir,
      targetDir,
      customFilename: 'resumed-test.zip',
      connections: 4,
      headers: {},
      existingState: paused.state,
      getSpeedLimitBytesPerSec: () => 0,
    });

    const completed = await task2.run();
    assert.equal(completed.status, 'completed');
    assert.equal(completed.filename, 'resumed-test.zip');
    assert.equal(sha256(fs.readFileSync(completed.finalFilePath)), expectedHash);
  });
});
