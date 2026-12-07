import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildDownloadArgs, buildFormatSelector, parseVideoInfo } from '../server/ytdlp.mjs';
import { parseProgressLine } from '../server/jobs.mjs';
import { validateDownloadConfig } from '../server/validation.mjs';

describe('parseVideoInfo', () => {
  it('groups resolutions, codecs, HDR, audio tracks, subtitles, and chapters while filtering storyboards', () => {
    const mockRaw = {
      id: 'test1234567',
      title: 'Demo 4K Video',
      channel: 'Test Channel',
      duration: 120,
      view_count: 50000,
      upload_date: '20261201',
      thumbnails: [{ url: 'https://i.ytimg.com/vi/test1234567/maxresdefault.jpg', width: 1280, height: 720 }],
      chapters: [{ title: 'Intro', start_time: 0, end_time: 30 }],
      subtitles: { tr: [{ name: 'Turkish' }], en: [{ name: 'English' }] },
      automatic_captions: { de: [{ name: 'German' }], en: [{ name: 'English' }] },
      formats: [
        { format_id: 'sb0', ext: 'mhtml', vcodec: 'none', acodec: 'none' },
        { format_id: '315', ext: 'webm', vcodec: 'vp9.2', acodec: 'none', height: 2160, width: 3840, fps: 60, dynamic_range: 'HDR10', filesize: 180_000_000 },
        { format_id: '399', ext: 'mp4', vcodec: 'av01.0.08M.08', acodec: 'none', height: 1080, width: 1920, fps: 60, filesize: 40_000_000 },
        { format_id: '137', ext: 'mp4', vcodec: 'avc1.640028', acodec: 'none', height: 1080, width: 1920, fps: 30, filesize: 55_000_000 },
        { format_id: '251', ext: 'webm', vcodec: 'none', acodec: 'opus', abr: 160, language: 'en', format_note: 'English original', filesize: 2_400_000 },
        { format_id: '140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128, language: 'tr', format_note: 'Turkish dubbed', filesize: 1_900_000 },
      ],
    };

    const parsed = parseVideoInfo(mockRaw);
    assert.equal(parsed.resolutions.length, 2);
    assert.equal(parsed.resolutions[0].height, 2160);
    assert.equal(parsed.resolutions[0].hasHdr, true);
    assert.equal(parsed.resolutions[0].has60fps, true);
    assert.deepEqual(parsed.resolutions[1].codecs.sort(), ['av1', 'avc']);
    assert.equal(parsed.audioTracks.length, 2);
    assert.equal(parsed.subtitles[0].code, 'tr');
    assert.equal(parsed.subtitles.some((s) => s.code === 'de' && s.isAuto), true);
    assert.equal(parsed.chapters.length, 1);
    assert.equal(parsed.rawFormats.some((f) => f.formatId === 'sb0'), false);
  });
});

describe('buildDownloadArgs & buildFormatSelector', () => {
  it('builds safe full-featured video MP4 args with trim, subs, thumbnail, and SponsorBlock', () => {
    const { config } = validateDownloadConfig({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      mode: 'video',
      resolution: '1080',
      videoCodec: 'avc',
      container: 'mp4',
      trimStart: '00:10',
      trimEnd: '00:40',
      forceKeyframes: true,
      subtitleMode: 'embed',
      subtitleLangs: ['tr', 'en'],
      embedThumbnail: true,
      embedMetadata: true,
      embedChapters: true,
      sponsorBlockRemove: ['sponsor', 'intro'],
      customFilename: 'My Clean Clip',
    });

    const args = buildDownloadArgs(config, { outputDir: 'C:\\tmp\\dl', ffmpegLocation: 'C:\\bin' });
    assert.ok(args.includes('--no-simulate'));
    assert.ok(args.includes('--js-runtimes'));
    assert.ok(args.includes('node'));
    assert.ok(args.includes('--merge-output-format'));
    assert.ok(args.includes('mp4'));
    assert.ok(args.includes('--download-sections'));
    assert.ok(args.includes('*00:10-00:40'));
    assert.ok(args.includes('--force-keyframes-at-cuts'));
    assert.ok(args.includes('--embed-subs'));
    assert.ok(args.includes('--embed-thumbnail'));
    assert.ok(args.includes('--convert-thumbnails'));
    assert.ok(args.includes('--sponsorblock-remove'));
    assert.equal(args[args.length - 2], '--');
    assert.equal(args[args.length - 1], 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('builds lossless FLAC audio args without lossy bitrate flags', () => {
    const { config } = validateDownloadConfig({
      url: 'https://youtu.be/dQw4w9WgXcQ',
      mode: 'audio',
      audioFormat: 'flac',
      audioBitrate: '320',
    });
    const args = buildDownloadArgs(config, { outputDir: '/tmp/dl', ffmpegLocation: '/bin' });
    assert.ok(args.includes('-x'));
    assert.ok(args.includes('flac'));
    assert.equal(args.includes('--audio-quality'), false);
  });

  it('supports expert raw format IDs', () => {
    const { config } = validateDownloadConfig({
      url: 'https://youtu.be/dQw4w9WgXcQ',
      useRawFormats: true,
      rawVideoFormatId: '313',
      rawAudioFormatId: '251',
      container: 'mkv',
    });
    assert.equal(buildFormatSelector(config), '313+251');
  });

  it('recodes H.264 when WebM container is explicitly requested', () => {
    const { config } = validateDownloadConfig({
      url: 'https://youtu.be/dQw4w9WgXcQ',
      mode: 'video',
      videoCodec: 'avc',
      container: 'webm',
    });
    const args = buildDownloadArgs(config, { outputDir: '/tmp/dl', ffmpegLocation: '/bin' });
    assert.ok(args.includes('--recode-video'));
    assert.ok(args.includes('webm'));
  });
});

describe('parseProgressLine', () => {
  it('parses custom yt-dlp progress template lines', () => {
    const parsed = parseProgressLine('PROG|downloading|5242880|10485760|10485760| 50.0%| 4.20MiB/s|00:01');
    assert.equal(parsed.percent, 50);
    assert.equal(parsed.downloadedBytes, 5242880);
    assert.equal(parsed.totalBytes, 10485760);
    assert.equal(parsed.speed, '4.20MiB/s');
    assert.equal(parsed.eta, '00:01');
  });
});
