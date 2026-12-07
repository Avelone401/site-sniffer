import { escapeHtml, estimateConfigBytes, formatBytes, formatUploadDate, formatViews } from '../api';
import type { DownloadConfigState, VideoAnalysis } from '../types';

function describeMode(cfg: DownloadConfigState): string {
  if (cfg.useRawFormats) return 'Uzman Ham Akış';
  if (cfg.mode === 'audio') return 'Sadece Ses';
  if (cfg.mode === 'video_only') return 'Sadece Video';
  return 'Video + Ses';
}

function describeOutputFormat(cfg: DownloadConfigState): string {
  if (cfg.useRawFormats) {
    const ids = [cfg.rawVideoFormatId, cfg.rawAudioFormatId].filter(Boolean).join(' + ');
    return ids || 'Seçilmedi';
  }
  if (cfg.mode === 'audio') {
    const br =
      cfg.audioFormat === 'flac' || cfg.audioFormat === 'wav'
        ? 'Kayıpsız'
        : cfg.audioBitrate === 'best'
          ? 'En İyi'
          : `${cfg.audioBitrate} kbps`;
    return `${cfg.audioFormat.toUpperCase()} · ${br}`;
  }
  const res = cfg.resolution === 'best' ? 'En Yüksek' : `${cfg.resolution}p`;
  const codec = cfg.videoCodec === 'auto' ? 'Oto Codec' : cfg.videoCodec.toUpperCase();
  return `${res} · ${cfg.container.toUpperCase()} · ${codec}`;
}

export function renderVideoPreview(
  container: HTMLElement,
  video: VideoAnalysis,
  cfg: DownloadConfigState,
  onOpenPlaylist: () => void
): void {
  const maxRes = video.resolutions[0];
  const hasHdr = video.resolutions.some((r) => r.hasHdr);
  const has60 = video.resolutions.some((r) => r.has60fps);
  const safeThumbParam = video.thumbnail
    ? `/api/thumbnail?url=${encodeURIComponent(video.thumbnail)}&name=${encodeURIComponent(video.id || 'thumbnail')}`
    : '';

  container.innerHTML = `
    <article class="card">
      <div class="thumb-frame">
        ${
          video.thumbnail
            ? `<img src="${escapeHtml(video.thumbnail)}" alt="${escapeHtml(video.title)} video kapak görseli" loading="eager" />`
            : ''
        }
        ${
          video.isLive
            ? `<span class="thumb-duration">CANLI</span>`
            : video.durationFormatted
              ? `<span class="thumb-duration">${escapeHtml(video.durationFormatted)}</span>`
              : ''
        }
      </div>
      <div class="preview-body">
        <h2 class="preview-title">${escapeHtml(video.title)}</h2>
        <div class="preview-meta">
          <span>${escapeHtml(video.channel)}</span>
          ${video.viewCount ? `<span>· ${escapeHtml(formatViews(video.viewCount))}</span>` : ''}
          ${video.uploadDate ? `<span>· ${escapeHtml(formatUploadDate(video.uploadDate))}</span>` : ''}
        </div>
        <div class="preview-badges">
          ${maxRes ? `<span class="tag tag-accent">Maks. ${escapeHtml(maxRes.label)}</span>` : ''}
          ${has60 ? `<span class="tag">60 FPS</span>` : ''}
          ${hasHdr ? `<span class="tag tag-warning">HDR</span>` : ''}
          ${video.chapters.length > 0 ? `<span class="tag">${video.chapters.length} Bölüm</span>` : ''}
          ${video.subtitles.length > 0 ? `<span class="tag">${video.subtitles.length} Altyazı</span>` : ''}
          ${video.audioTracks.length > 1 ? `<span class="tag">${video.audioTracks.length} Ses Kanalı</span>` : ''}
        </div>
        <div class="preview-actions">
          ${
            safeThumbParam
              ? `<a href="${safeThumbParam}" download class="btn btn-secondary btn-sm">Kapağı İndir</a>`
              : ''
          }
          ${
            video.webpageUrl
              ? `<a href="${escapeHtml(video.webpageUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">YouTube'da Aç</a>`
              : ''
          }
          ${
            video.hasPlaylist
              ? `<button type="button" id="switch-playlist-btn" class="btn btn-ghost btn-sm">Oynatma Listesini Aç</button>`
              : ''
          }
        </div>
      </div>
    </article>

    <div class="summary-box" id="live-summary-box"></div>
  `;

  container.querySelector('#switch-playlist-btn')?.addEventListener('click', onOpenPlaylist);
  updatePreviewSummary(container, video, cfg);
}

export function updatePreviewSummary(
  container: HTMLElement,
  video: VideoAnalysis,
  cfg: DownloadConfigState
): void {
  const box = container.querySelector('#live-summary-box');
  if (!box) return;

  const estBytes = estimateConfigBytes(video, cfg);
  const trimText =
    cfg.trimStart || cfg.trimEnd
      ? `${cfg.trimStart || '00:00'} – ${cfg.trimEnd || video.durationFormatted || 'Son'}`
      : 'Tam video';

  const extras: string[] = [];
  if (cfg.embedThumbnail) extras.push('Kapak');
  if (cfg.embedMetadata) extras.push('Metadata');
  if (cfg.embedChapters && cfg.mode !== 'audio') extras.push('Bölümler');
  if (cfg.subtitleMode !== 'none' && cfg.subtitleLangs.length > 0) {
    extras.push(`Altyazı (${cfg.subtitleLangs.join(', ')})`);
  }
  if (cfg.sponsorBlockRemove.length > 0) {
    extras.push(`SponsorBlock (${cfg.sponsorBlockRemove.length})`);
  }

  box.innerHTML = `
    <span class="summary-box-title">Seçili Yapılandırma Özeti</span>
    <dl class="summary-dl">
      <dt>Mod</dt>
      <dd>${escapeHtml(describeMode(cfg))}</dd>
      <dt>Çıktı</dt>
      <dd>${escapeHtml(describeOutputFormat(cfg))}</dd>
      <dt>Tahmini Boyut</dt>
      <dd class="mono">${estBytes ? `~${escapeHtml(formatBytes(estBytes))}` : 'Hesaplanamıyor'}</dd>
      <dt>Aralık</dt>
      <dd class="mono">${escapeHtml(trimText)}</dd>
      <dt>Ekstralar</dt>
      <dd>${escapeHtml(extras.length ? extras.join(', ') : 'Yok')}</dd>
    </dl>
  `;
}
