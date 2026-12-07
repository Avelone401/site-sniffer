import { escapeHtml, formatBytes } from '../api';
import type { FileAnalysis, FileCategory } from '../types';

export interface FilePanelCallbacks {
  onStartDownload: (payload: {
    url: string;
    customFilename: string;
    connections: number;
    speedLimitKbps: number;
    category: FileCategory;
  }) => Promise<void>;
  onTryMediaEngine: () => void;
}

const CATEGORY_OPTIONS: Array<{ id: FileCategory; label: string }> = [
  { id: 'auto', label: 'Otomatik Algıla' },
  { id: 'video', label: 'Videolar' },
  { id: 'audio', label: 'Müzik' },
  { id: 'compressed', label: 'Sıkıştırılmış' },
  { id: 'programs', label: 'Programlar' },
  { id: 'documents', label: 'Belgeler' },
  { id: 'images', label: 'Görseller' },
  { id: 'other', label: 'Diğer' },
];

export function renderFilePanel(
  container: HTMLElement,
  file: FileAnalysis,
  defaultConnections: number,
  callbacks: FilePanelCallbacks
): void {
  const effectiveConns = file.supportsRanges ? defaultConnections : 1;

  container.innerHTML = `
    <form id="http-file-form" class="config-form" style="border:0;padding:0;background:transparent">
      <div class="file-header">
        <div class="file-title-wrap">
          <span class="empty-kicker">Direkt Dosya · Çok Parçalı HTTP Motoru</span>
          <h2>${escapeHtml(file.filename)}</h2>
          <div class="preview-badges">
            <span class="tag tag-accent mono">${file.totalBytes ? formatBytes(file.totalBytes) : 'Boyut bilinmiyor'}</span>
            <span class="tag ${file.supportsRanges ? 'tag-success' : 'tag-warning'}">
              ${file.supportsRanges ? 'Duraklat / Devam Et & Çok Parçalı Destekli' : 'Tek Bağlantılı Sunucu'}
            </span>
            <span class="tag mono">${escapeHtml(file.contentType)}</span>
          </div>
        </div>
        <button type="button" id="try-media-engine-btn" class="btn btn-ghost btn-sm">
          Medya Motoru (yt-dlp) ile Dene
        </button>
      </div>

      <div class="controls-row">
        <div class="field-col">
          <label for="file-custom-name" class="field-label">Dosya Adı</label>
          <input id="file-custom-name" name="customFilename" type="text" class="text-input" value="${escapeHtml(file.filename)}" maxlength="140" />
        </div>

        <div class="field-col">
          <label for="file-category-select" class="field-label">Kategori Klasörü</label>
          <select id="file-category-select" name="category">
            ${CATEGORY_OPTIONS.map(
              (c) =>
                `<option value="${c.id}" ${c.id === file.category ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
            ).join('')}
          </select>
        </div>
      </div>

      <div class="controls-row">
        <fieldset class="config-fieldset" ${!file.supportsRanges ? 'disabled' : ''}>
          <legend>Paralel Bağlantı (Parça Sayısı)</legend>
          <div class="radio-grid cols-5">
            ${[1, 4, 8, 12, 16]
              .map(
                (n) => `
              <label class="choice-pill">
                <input type="radio" name="connections" value="${n}" ${n === effectiveConns ? 'checked' : ''} />
                <span class="choice-main mono">${n}x</span>
              </label>`
              )
              .join('')}
          </div>
        </fieldset>

        <div class="field-col">
          <label for="file-speed-limit" class="field-label">Bu Görev İçin Hız Sınırı</label>
          <select id="file-speed-limit" name="speedLimitKbps">
            <option value="0">Global ayarı kullan / Sınırsız</option>
            <option value="512">512 KB/s</option>
            <option value="1024">1 MB/s</option>
            <option value="2048">2 MB/s</option>
            <option value="5120">5 MB/s</option>
            <option value="10240">10 MB/s</option>
            <option value="25600">25 MB/s</option>
          </select>
        </div>
      </div>

      <div class="config-footer">
        <div class="config-footer-info">
          <span class="config-footer-spec">${escapeHtml(file.filename)}</span>
          <span class="config-footer-est mono">
            ${file.supportsRanges ? `${effectiveConns} paralel parça ile hızlandırılır` : 'Tek bağlantı ile indirilir'}
          </span>
        </div>
        <button type="submit" id="start-http-btn" class="btn btn-primary btn-lg">
          <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M10 3v10m0 0l-4-4m4 4l4-4M4 16h12" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <span>İndirmeyi Başlat</span>
        </button>
      </div>
    </form>
  `;

  const form = container.querySelector<HTMLFormElement>('#http-file-form')!;
  const submitBtn = container.querySelector<HTMLButtonElement>('#start-http-btn')!;
  const estEl = container.querySelector<HTMLElement>('.config-footer-est');

  container.querySelector('#try-media-engine-btn')?.addEventListener('click', callbacks.onTryMediaEngine);

  form.addEventListener('change', (e) => {
    const target = e.target as HTMLInputElement | null;
    if (target?.name === 'connections' && estEl) {
      estEl.textContent = `${target.value} paralel parça ile hızlandırılır`;
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    submitBtn.disabled = true;
    const fd = new FormData(form);
    try {
      await callbacks.onStartDownload({
        url: file.url,
        customFilename: String(fd.get('customFilename') || file.filename).trim(),
        connections: Number(fd.get('connections') || effectiveConns),
        speedLimitKbps: Number(fd.get('speedLimitKbps') || 0),
        category: (fd.get('category') as FileCategory) || file.category || 'auto',
      });
    } finally {
      submitBtn.disabled = false;
    }
  });
}
