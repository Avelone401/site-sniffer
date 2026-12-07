import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimecode,
  isPrivateOrLoopbackHost,
  parseTimecode,
  sanitizeFilename,
  validateDownloadConfig,
  validateHttpDownloadConfig,
  validatePublicHttpUrl,
  validateThumbnailUrl,
  validateYouTubeUrl,
} from '../server/validation.mjs';
import { detectCategory, parseContentDispositionFilename } from '../server/categories.mjs';

describe('validatePublicHttpUrl & SSRF protection', () => {
  it('classifies media sites, streams, and direct files accurately', () => {
    const yt = validatePublicHttpUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(yt.valid, true);
    assert.equal(yt.kindHint, 'media');
    assert.equal(yt.isYouTube, true);

    const x = validatePublicHttpUrl('https://x.com/user/status/12345');
    assert.equal(x.valid, true);
    assert.equal(x.kindHint, 'media');

    const hls = validatePublicHttpUrl('https://cdn.example.org/video/master.m3u8');
    assert.equal(hls.valid, true);
    assert.equal(hls.kindHint, 'stream');

    const zip = validatePublicHttpUrl('https://releases.example.org/app-v2.zip');
    assert.equal(zip.valid, true);
    assert.equal(zip.kindHint, 'file');
  });

  it('blocks private IP ranges, loopback, metadata IPs, and non-HTTP schemes', () => {
    const blocked = [
      'http://127.0.0.1:3456/api/health',
      'http://localhost:8080/secret',
      'http://192.168.1.1/admin',
      'http://10.0.0.5/internal',
      'http://169.254.169.254/latest/meta-data',
      'http://172.16.0.10/private',
      'file:///C:/Windows/win.ini',
      'ftp://example.com/file.zip',
      '--exec "calc.exe"',
    ];
    for (const u of blocked) {
      assert.equal(validatePublicHttpUrl(u).valid, false, `Expected blocked: ${u}`);
    }
    assert.equal(isPrivateOrLoopbackHost('192.168.0.1'), true);
    assert.equal(isPrivateOrLoopbackHost('8.8.8.8'), false);
  });
});

describe('validateYouTubeUrl', () => {
  it('accepts watch, short, shorts, music, live, and playlist URLs', () => {
    const cases = [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ?t=42',
      'https://www.youtube.com/shorts/abc123XYZ',
      'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVM',
      'https://www.youtube.com/live/xyz987',
    ];
    for (const url of cases) {
      const res = validateYouTubeUrl(url);
      assert.equal(res.valid, true);
      assert.ok(res.videoId);
    }

    const plOnly = validateYouTubeUrl('https://www.youtube.com/playlist?list=PL123456');
    assert.equal(plOnly.valid, true);
    assert.equal(plOnly.isPlaylistOnly, true);
  });
});

describe('categories & Content-Disposition parsing', () => {
  it('maps extensions and MIME types to IDM categories', () => {
    assert.equal(detectCategory('ubuntu.iso'), 'compressed');
    assert.equal(detectCategory('setup.exe'), 'programs');
    assert.equal(detectCategory('song.flac'), 'audio');
    assert.equal(detectCategory('report.pdf'), 'documents');
    assert.equal(detectCategory('movie.mkv'), 'video');
    assert.equal(detectCategory('photo.png'), 'images');
  });

  it('parses RFC 5987 UTF-8 filenames', () => {
    assert.equal(
      parseContentDispositionFilename("attachment; filename*=UTF-8''T%C3%BCrk%C3%A7e%20Dosya.zip"),
      'Türkçe Dosya.zip'
    );
    assert.equal(parseContentDispositionFilename('attachment; filename="archive.tar.gz"'), 'archive.tar.gz');
  });
});

describe('validateThumbnailUrl, timecodes, filenames & download configs', () => {
  it('allows only safe HTTPS thumbnail hosts', () => {
    assert.ok(validateThumbnailUrl('https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg'));
    assert.equal(validateThumbnailUrl('http://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'), null);
    assert.equal(validateThumbnailUrl('https://localhost/secret.jpg'), null);
  });

  it('parses and formats timecodes accurately', () => {
    assert.equal(parseTimecode('01:30'), 90);
    assert.equal(parseTimecode('1:02:03.5'), 3723.5);
    assert.ok(Number.isNaN(parseTimecode('01:75')));
    assert.equal(formatTimecode(3723), '01:02:03');
  });

  it('sanitizes unsafe Windows filenames', () => {
    assert.equal(sanitizeFilename('My: Video / Test?* "2026"'), 'My Video Test 2026');
    assert.equal(sanitizeFilename('CON'), 'CON_video');
  });

  it('clamps HTTP download connections and validates configs', () => {
    const httpRes = validateHttpDownloadConfig({
      url: 'https://cdn.example.org/file.zip',
      connections: 99,
      speedLimitKbps: 2048,
      category: 'compressed',
    });
    assert.equal(httpRes.valid, true);
    assert.equal(httpRes.config.connections, 16);
    assert.equal(httpRes.config.speedLimitKbps, 2048);

    const badTrim = validateDownloadConfig({
      url: 'https://youtu.be/dQw4w9WgXcQ',
      trimStart: '02:00',
      trimEnd: '01:00',
    });
    assert.equal(badTrim.valid, false);
  });
});
