import type { DownloadConfigState, VideoAnalysis } from '../types';

export interface PresetDefinition {
  id: string;
  label: string;
  apply: (cfg: DownloadConfigState, video: VideoAnalysis) => DownloadConfigState;
}

export const SPONSORBLOCK_CATEGORIES = [
  { id: 'sponsor', label: 'Sponsor' },
  { id: 'intro', label: 'Intro / Açılış' },
  { id: 'outro', label: 'Outro / Kapanış' },
  { id: 'selfpromo', label: 'Kendi Tanıtımı' },
  { id: 'interaction', label: 'Abone/Beğen Hatırlatması' },
  { id: 'music_offtopic', label: 'Müzik Dışı Bölüm' },
  { id: 'preview', label: 'Önizleme / Özet' },
  { id: 'filler', label: 'Dolgu / Gereksiz' },
] as const;

export function createDefaultConfig(video: VideoAnalysis): DownloadConfigState {
  const defaultRes = video.resolutions.find((r) => r.height === 1080)
    ? '1080'
    : video.resolutions[0]
      ? String(video.resolutions[0].height)
      : 'best';

  return {
    mode: 'video',
    resolution: defaultRes,
    fps: 'auto',
    videoCodec: 'auto',
    container: 'mp4',
    audioFormat: 'mp3',
    audioBitrate: '320',
    audioTrackId: '',
    useRawFormats: false,
    rawVideoFormatId: '',
    rawAudioFormatId: '',
    trimStart: '',
    trimEnd: '',
    forceKeyframes: false,
    subtitleMode: 'none',
    subtitleLangs: [],
    subtitleFormat: 'srt',
    includeAutoSubs: false,
    embedThumbnail: true,
    embedMetadata: true,
    embedChapters: true,
    sponsorBlockRemove: [],
    customFilename: '',
  };
}

function pickNearestRes(video: VideoAnalysis, maxHeight: number): string {
  const match = video.resolutions.find((r) => r.height <= maxHeight);
  return match ? String(match.height) : video.resolutions[0] ? String(video.resolutions[0].height) : 'best';
}

export const QUICK_PRESETS: PresetDefinition[] = [
  {
    id: 'best-mp4',
    label: 'En İyi MP4',
    apply: (cfg, video) => ({
      ...cfg,
      useRawFormats: false,
      mode: 'video',
      resolution: video.resolutions[0] ? String(video.resolutions[0].height) : 'best',
      container: 'mp4',
      videoCodec: 'auto',
      fps: 'auto',
    }),
  },
  {
    id: '1080-compat',
    label: '1080p MP4 (Uyumlu)',
    apply: (cfg, video) => ({
      ...cfg,
      useRawFormats: false,
      mode: 'video',
      resolution: pickNearestRes(video, 1080),
      container: 'mp4',
      videoCodec: 'avc',
      fps: 'auto',
    }),
  },
  {
    id: 'max-mkv',
    label: '4K / Maks MKV',
    apply: (cfg, video) => ({
      ...cfg,
      useRawFormats: false,
      mode: 'video',
      resolution: video.resolutions[0] ? String(video.resolutions[0].height) : 'best',
      container: 'mkv',
      videoCodec: 'auto',
      fps: 'auto',
    }),
  },
  {
    id: 'mp3-320',
    label: 'MP3 320 kbps',
    apply: (cfg) => ({
      ...cfg,
      useRawFormats: false,
      mode: 'audio',
      audioFormat: 'mp3',
      audioBitrate: '320',
      embedThumbnail: true,
    }),
  },
  {
    id: 'flac',
    label: 'FLAC Kayıpsız',
    apply: (cfg) => ({
      ...cfg,
      useRawFormats: false,
      mode: 'audio',
      audioFormat: 'flac',
      audioBitrate: 'best',
      embedThumbnail: true,
    }),
  },
  {
    id: 'light-720',
    label: '720p Hafif',
    apply: (cfg, video) => ({
      ...cfg,
      useRawFormats: false,
      mode: 'video',
      resolution: pickNearestRes(video, 720),
      container: 'mp4',
      videoCodec: 'avc',
      fps: '30',
    }),
  },
];
