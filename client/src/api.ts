import type {
  AnalyzeResponse,
  CookiesBrowser,
  DownloadConfigState,
  DownloadJob,
  GlobalStats,
  HealthResponse,
  ServerSettings,
  VideoAnalysis,
} from './types';

export function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  const fixed = val >= 100 || i === 0 ? 0 : val >= 10 ? 1 : 2;
  return `${val.toFixed(fixed)} ${units[i]}`;
}

export function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return '0 KB/s';
  return `${formatBytes(bps)}/s`;
}

export function formatViews(views: number | null | undefined): string {
  if (!views || !Number.isFinite(views)) return '';
  return new Intl.NumberFormat('tr-TR', { notation: 'compact', maximumFractionDigits: 1 }).format(views) + ' görüntüleme';
}

export function formatUploadDate(yyyymmdd: string | null | undefined): string {
  if (!yyyymmdd || yyyymmdd.length !== 8) return '';
  const y = Number(yyyymmdd.slice(0, 4));
  const m = Number(yyyymmdd.slice(4, 6)) - 1;
  const d = Number(yyyymmdd.slice(6, 8));
  const dt = new Date(y, m, d);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('tr-TR', { year: 'numeric', month: 'short', day: 'numeric' }).format(dt);
}

export function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function isValidHttpUrl(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function estimateConfigBytes(video: VideoAnalysis, cfg: DownloadConfigState): number | null {
  if (cfg.useRawFormats) {
    const v = video.rawFormats.find((f) => f.formatId === cfg.rawVideoFormatId);
    const a = video.rawFormats.find((f) => f.formatId === cfg.rawAudioFormatId);
    const sum = (v?.sizeBytes || 0) + (a?.sizeBytes || 0);
    return sum > 0 ? sum : null;
  }

  if (cfg.mode === 'audio') {
    if (cfg.audioFormat === 'wav' && video.duration > 0) return Math.round(video.duration * 176_400);
    if (cfg.audioFormat === 'flac' && video.duration > 0) return Math.round(video.duration * 110_000);
    if (cfg.audioBitrate !== 'best' && video.duration > 0) {
      return Math.round((Number(cfg.audioBitrate) * 1000 * video.duration) / 8);
    }
    return video.bestAudioBytes;
  }

  const chosenRes =
    cfg.resolution === 'best'
      ? video.resolutions[0]
      : video.resolutions.find((r) => String(r.height) === cfg.resolution) || video.resolutions[0];
  if (!chosenRes) return null;

  let videoBytes = chosenRes.estimatedVideoBytes;
  if (cfg.videoCodec !== 'auto' && chosenRes.sizesByCodec[cfg.videoCodec]) {
    videoBytes = chosenRes.sizesByCodec[cfg.videoCodec];
  }
  if (!videoBytes) return null;
  if (cfg.mode === 'video_only') return videoBytes;

  const selectedAudio = cfg.audioTrackId
    ? video.audioTracks.find((t) => t.formatId === cfg.audioTrackId)?.sizeBytes
    : video.bestAudioBytes;

  return videoBytes + (selectedAudio || 0);
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Sunucu hatası (${res.status})`);
  }
  return data as T;
}

export function fetchHealth(refresh = false): Promise<HealthResponse> {
  return requestJson<HealthResponse>(refresh ? '/api/health?refresh=1' : '/api/health');
}

export function fetchServerSettings(): Promise<{ settings: ServerSettings; extensionDir: string }> {
  return requestJson('/api/settings');
}

export function saveServerSettings(patch: Partial<ServerSettings>): Promise<{ settings: ServerSettings }> {
  return requestJson('/api/settings', { method: 'PUT', body: JSON.stringify(patch) });
}

export function triggerYtDlpUpdate(): Promise<{ output: string; status: HealthResponse }> {
  return requestJson('/api/update-ytdlp', { method: 'POST' });
}

export function shutdownServer(): Promise<{ ok: boolean; stopping: boolean }> {
  return requestJson('/api/shutdown', {
    method: 'POST',
    headers: { 'X-Site-Sniffer-Control': '1' },
  });
}

export function fetchHandoff(token: string): Promise<{
  url: string;
  title: string;
  forceEngine: 'auto' | 'http' | 'media';
  hasHeaders: boolean;
  token: string;
}> {
  return requestJson(`/api/handoff/${encodeURIComponent(token)}`);
}

export function analyzeUrlApi(
  url: string,
  options: {
    cookiesFromBrowser: CookiesBrowser;
    playlistMode?: boolean;
    forceEngine?: 'auto' | 'http' | 'media';
    handoffToken?: string | null;
  }
): Promise<AnalyzeResponse> {
  return requestJson<AnalyzeResponse>('/api/analyze', {
    method: 'POST',
    body: JSON.stringify({
      url,
      cookiesFromBrowser: options.cookiesFromBrowser,
      playlistMode: Boolean(options.playlistMode),
      forceEngine: options.forceEngine || 'auto',
      handoffToken: options.handoffToken || undefined,
    }),
  });
}

export function fetchDownloads(): Promise<{ jobs: DownloadJob[]; stats: GlobalStats }> {
  return requestJson('/api/downloads');
}

export function startDownload(payload: Record<string, unknown>): Promise<{ job: DownloadJob }> {
  return requestJson('/api/downloads', { method: 'POST', body: JSON.stringify(payload) });
}

export function startBatchDownload(payload: Record<string, unknown>): Promise<{ jobs: DownloadJob[]; errors: Array<{ url: string; error: string }> }> {
  return requestJson('/api/downloads/batch', { method: 'POST', body: JSON.stringify(payload) });
}

export function pauseDownload(id: string): Promise<{ job: DownloadJob }> {
  return requestJson(`/api/downloads/${encodeURIComponent(id)}/pause`, { method: 'POST' });
}

export function resumeDownload(id: string): Promise<{ job: DownloadJob }> {
  return requestJson(`/api/downloads/${encodeURIComponent(id)}/resume`, { method: 'POST' });
}

export function refreshDownloadUrl(id: string, url: string): Promise<{ job: DownloadJob }> {
  return requestJson(`/api/downloads/${encodeURIComponent(id)}/refresh-url`, {
    method: 'POST',
    body: JSON.stringify({ url }),
  });
}

export function revealDownload(id: string): Promise<{ revealed: boolean; path: string }> {
  return requestJson(`/api/downloads/${encodeURIComponent(id)}/reveal`, { method: 'POST' });
}

export function cancelDownload(id: string): Promise<{ job: DownloadJob }> {
  return requestJson(`/api/downloads/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
}

export function pauseAllDownloads(): Promise<{ paused: number }> {
  return requestJson('/api/downloads/pause-all', { method: 'POST' });
}

export function resumeAllDownloads(): Promise<{ resumed: number }> {
  return requestJson('/api/downloads/resume-all', { method: 'POST' });
}

export function deleteDownload(id: string): Promise<{ deleted: boolean }> {
  return requestJson(`/api/downloads/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function clearFinishedDownloads(): Promise<{ removed: number }> {
  return requestJson('/api/downloads', { method: 'DELETE' });
}

export function subscribeGlobalEvents(
  onMessage: (event: { type: string; job?: DownloadJob; jobs?: DownloadJob[]; id?: string; stats?: GlobalStats }) => void
): () => void {
  const es = new EventSource('/api/events');
  es.onmessage = (ev) => {
    try {
      onMessage(JSON.parse(ev.data));
    } catch {
      // ignore malformed
    }
  };
  return () => es.close();
}

export function triggerBrowserFileDownload(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
}
