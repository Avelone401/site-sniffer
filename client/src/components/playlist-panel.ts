import { escapeHtml } from '../api';
import type { PlaylistAnalysis, PlaylistEntry } from '../types';

export interface PlaylistCallbacks {
  onSelectVideo: (entry: PlaylistEntry) => void;
  onQuickDownload: (entry: PlaylistEntry) => void;
}

export function renderPlaylistPanel(
  container: HTMLElement,
  playlist: PlaylistAnalysis,
  callbacks: PlaylistCallbacks
): void {
  container.innerHTML = `
    <div class="playlist-header">
      <div>
        <h2 id="playlist-heading">${escapeHtml(playlist.title)}</h2>
        <p class="field-hint">${escapeHtml(playlist.channel ? `${playlist.channel} · ` : '')}${playlist.count} video listelendi (en fazla ilk 50)</p>
      </div>
    </div>
    <ul class="playlist-list" role="list">
      ${playlist.entries
        .map(
          (entry, idx) => `
        <li class="playlist-item">
          <div class="playlist-item-top">
            <img class="playlist-thumb" src="${escapeHtml(entry.thumbnail)}" alt="" loading="lazy" />
            <div>
              <div class="playlist-item-title">${entry.index}. ${escapeHtml(entry.title)}</div>
              <div class="playlist-item-meta mono">
                ${escapeHtml(entry.channel)}${entry.durationFormatted ? ` · ${escapeHtml(entry.durationFormatted)}` : ''}
              </div>
            </div>
          </div>
          <div class="playlist-item-actions">
            <button type="button" class="btn btn-primary btn-sm" data-pl-action="inspect" data-idx="${idx}">
              Kalite Seç &amp; Yapılandır
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-pl-action="quick" data-idx="${idx}">
              Hızlı MP4 İndir
            </button>
          </div>
        </li>`
        )
        .join('')}
    </ul>
  `;

  container.onclick = (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pl-action]');
    if (!btn) return;
    const entry = playlist.entries[Number(btn.dataset.idx)];
    if (!entry) return;
    if (btn.dataset.plAction === 'inspect') {
      callbacks.onSelectVideo(entry);
    } else if (btn.dataset.plAction === 'quick') {
      callbacks.onQuickDownload(entry);
    }
  };
}
