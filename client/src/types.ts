export type DownloadMode = 'video' | 'audio' | 'video_only';
export type VideoCodecPref = 'auto' | 'avc' | 'vp9' | 'av1';
export type ContainerFormat = 'mp4' | 'mkv' | 'webm';
export type FpsPref = 'auto' | '60' | '30';
export type AudioFormat = 'mp3' | 'm4a' | 'opus' | 'flac' | 'wav';
export type AudioBitrate = 'best' | '320' | '256' | '192' | '128' | '96';
export type SubtitleMode = 'none' | 'embed' | 'separate';
export type SubtitleFormat = 'srt' | 'vtt' | 'ass';
export type CookiesBrowser = 'none' | 'chrome' | 'edge' | 'firefox' | 'brave' | 'opera';
export type FileCategory = 'auto' | 'video' | 'audio' | 'compressed' | 'programs' | 'documents' | 'images' | 'other';

export interface ResolutionOption {
  height: number;
  label: string;
  maxFps: number;
  has60fps: boolean;
  has30fps: boolean;
  hasHdr: boolean;
  codecs: string[];
  sizesByCodec: Record<string, number>;
  estimatedVideoBytes: number | null;
  estimatedTotalBytes: number | null;
}

export interface AudioTrackOption {
  formatId: string;
  language: string;
  label: string;
  acodec: string;
  ext: string;
  abr: number | null;
  sizeBytes: number | null;
}

export interface SubtitleOption {
  code: string;
  name: string;
  isAuto: boolean;
}

export interface ChapterInfo {
  title: string;
  startTime: number;
  endTime: number;
}

export interface RawFormatInfo {
  formatId: string;
  ext: string;
  hasVideo: boolean;
  hasAudio: boolean;
  height: number | null;
  width: number | null;
  fps: number | null;
  vcodec: string;
  acodec: string;
  vbr: number | null;
  abr: number | null;
  tbr: number | null;
  dynamicRange: string;
  isHdr: boolean;
  sizeBytes: number | null;
  language: string | null;
  formatNote: string;
}

export interface VideoAnalysis {
  type: 'video';
  extractor?: string;
  id: string;
  title: string;
  channel: string;
  channelUrl: string | null;
  duration: number;
  durationFormatted: string;
  viewCount: number | null;
  likeCount: number | null;
  uploadDate: string | null;
  thumbnail: string | null;
  webpageUrl: string;
  sourceUrl: string;
  isLive: boolean;
  wasLive: boolean;
  hasPlaylist: boolean;
  playlistId: string | null;
  resolutions: ResolutionOption[];
  audioTracks: AudioTrackOption[];
  bestAudioBytes: number | null;
  subtitles: SubtitleOption[];
  chapters: ChapterInfo[];
  rawFormats: RawFormatInfo[];
}

export interface FileAnalysis {
  type: 'file';
  url: string;
  sourceUrl: string;
  filename: string;
  contentType: string;
  totalBytes: number | null;
  supportsRanges: boolean;
  isHtml: boolean;
  category: FileCategory;
  status: number;
}

export interface PlaylistEntry {
  index: number;
  id: string;
  title: string;
  channel: string;
  duration: number | null;
  durationFormatted: string;
  url: string;
  thumbnail: string;
}

export interface PlaylistAnalysis {
  type: 'playlist';
  id: string;
  title: string;
  channel: string;
  count: number;
  sourceUrl: string;
  entries: PlaylistEntry[];
}

export type AnalyzeResponse = VideoAnalysis | PlaylistAnalysis | FileAnalysis;

export interface DownloadConfigState {
  mode: DownloadMode;
  resolution: string;
  fps: FpsPref;
  videoCodec: VideoCodecPref;
  container: ContainerFormat;
  audioFormat: AudioFormat;
  audioBitrate: AudioBitrate;
  audioTrackId: string;
  useRawFormats: boolean;
  rawVideoFormatId: string;
  rawAudioFormatId: string;
  trimStart: string;
  trimEnd: string;
  forceKeyframes: boolean;
  subtitleMode: SubtitleMode;
  subtitleLangs: string[];
  subtitleFormat: SubtitleFormat;
  includeAutoSubs: boolean;
  embedThumbnail: boolean;
  embedMetadata: boolean;
  embedChapters: boolean;
  sponsorBlockRemove: string[];
  customFilename: string;
}

export interface SegmentProgress {
  index: number;
  pct: number;
  status: string;
}

export interface DownloadJob {
  id: string;
  engine: 'http' | 'media';
  url: string;
  title: string;
  thumbnail: string | null;
  category: FileCategory;
  categoryLabel: string;
  configSummary: string;
  mode: DownloadMode;
  connections: number | null;
  supportsRanges: boolean;
  segments: SegmentProgress[];
  status: 'queued' | 'downloading' | 'processing' | 'paused' | 'completed' | 'failed' | 'cancelled';
  phase: string;
  percent: number;
  speed: string | null;
  speedBps: number;
  eta: string | null;
  downloadedBytes: number | null;
  totalBytes: number | null;
  filename: string | null;
  savedDir: string | null;
  fileSizeBytes: number | null;
  fileMissing: boolean;
  extraFiles: Array<{ name: string; sizeBytes: number }>;
  error: string | null;
  commandPreview: string;
  logs: string[];
  createdAt: string;
  completedAt: string | null;
}

export interface GlobalStats {
  activeCount: number;
  queuedCount: number;
  completedCount: number;
  totalSpeedBps: number;
}

export interface BinaryToolStatus {
  ok: boolean;
  version: string | null;
  path: string;
  error?: string;
}

export interface HealthResponse {
  ready: boolean;
  ytdlp: BinaryToolStatus;
  ffmpeg: BinaryToolStatus;
  ffprobe: BinaryToolStatus;
  node: BinaryToolStatus;
  httpEngine?: BinaryToolStatus;
  extensionDir?: string;
  checkedAt: string;
}

export interface ServerSettings {
  saveDir: string;
  categorizeByType: boolean;
  defaultConnections: number;
  maxConcurrent: number;
  speedLimitKbps: number;
  hlsFragmentThreads: number;
}

export interface UserPreferences {
  cookiesFromBrowser: CookiesBrowser;
  autoSaveToBrowser: boolean;
}
