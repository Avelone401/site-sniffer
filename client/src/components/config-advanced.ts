import { escapeHtml, formatBytes, formatSeconds } from '../api';
import type { DownloadConfigState, VideoAnalysis } from '../types';
import { SPONSORBLOCK_CATEGORIES } from './config-defaults';

export function renderAdvancedAccordions(
  video: VideoAnalysis,
  cfg: DownloadConfigState,
  openDetails: Set<string>
): string {
  const isAudioMode = cfg.mode === 'audio';
  const trimSummary =
    cfg.trimStart || cfg.trimEnd ? `${cfg.trimStart || '00:00'} – ${cfg.trimEnd || 'Son'}` : '';
  const subSummary =
    cfg.subtitleMode !== 'none' && cfg.subtitleLangs.length
      ? `${cfg.subtitleMode === 'embed' ? 'Gömülü' : cfg.subtitleFormat.toUpperCase()} (${cfg.subtitleLangs.length})`
      : '';
  const metaCount =
    (cfg.embedThumbnail ? 1 : 0) +
    (cfg.embedMetadata ? 1 : 0) +
    (cfg.embedChapters && !isAudioMode ? 1 : 0) +
    cfg.sponsorBlockRemove.length;
  const rawSummary = cfg.useRawFormats
    ? [cfg.rawVideoFormatId, cfg.rawAudioFormatId].filter(Boolean).join('+') || 'Aktif'
    : '';

  return `
    <div class="accordion-group">
      <details class="accordion-item" data-panel="trim" ${openDetails.has('trim') ? 'open' : ''}>
        <summary>
          <span>Zaman Aralığı Kesme (Klip / Trim)</span>
          ${trimSummary ? `<span class="summary-badge mono">${escapeHtml(trimSummary)}</span>` : ''}
        </summary>
        <div class="accordion-body">
          <div class="controls-row">
            <div class="field-col">
              <label for="trim-start" class="field-label">Başlangıç (dd:ss veya ss:dd:ss)</label>
              <input id="trim-start" name="trimStart" type="text" class="text-input mono" placeholder="00:00" value="${escapeHtml(cfg.trimStart)}" />
            </div>
            <div class="field-col">
              <label for="trim-end" class="field-label">Bitiş (boş bırakılırsa sonuna kadar)</label>
              <input id="trim-end" name="trimEnd" type="text" class="text-input mono" placeholder="${escapeHtml(video.durationFormatted || '05:00')}" value="${escapeHtml(cfg.trimEnd)}" />
            </div>
          </div>
          <label class="check-row">
            <input type="checkbox" name="forceKeyframes" ${cfg.forceKeyframes ? 'checked' : ''} />
            <span>Kare hassas kesim (tam saniyesinde keser, yeniden kodlama nedeniyle biraz daha uzun sürer)</span>
          </label>
          ${
            video.chapters.length > 0
              ? `
            <div class="field-col">
              <span class="field-label">Bölümlerden Hızlı Seç</span>
              <div class="chip-list">
                ${video.chapters
                  .map(
                    (ch, idx) => `
                  <button type="button" class="chapter-chip" data-chapter-idx="${idx}">
                    <span class="mono">${formatSeconds(ch.startTime)}</span>
                    <span>${escapeHtml(ch.title)}</span>
                  </button>`
                  )
                  .join('')}
              </div>
            </div>
          `
              : ''
          }
        </div>
      </details>

      <details class="accordion-item" data-panel="subs" ${openDetails.has('subs') ? 'open' : ''}>
        <summary>
          <span>Altyazılar (${video.subtitles.length} dil mevcut)</span>
          ${subSummary ? `<span class="summary-badge">${escapeHtml(subSummary)}</span>` : ''}
        </summary>
        <div class="accordion-body">
          ${
            video.subtitles.length === 0
              ? `<p class="field-hint">Bu video için YouTube üzerinde altyazı bulunamadı.</p>`
              : `
            <div class="controls-row">
              <div class="field-col">
                <label for="sub-mode-select" class="field-label">Altyazı Modu</label>
                <select id="sub-mode-select" name="subtitleMode">
                  <option value="none" ${cfg.subtitleMode === 'none' ? 'selected' : ''}>Altyazı indirme</option>
                  ${!isAudioMode ? `<option value="embed" ${cfg.subtitleMode === 'embed' ? 'selected' : ''}>Videonun içine göm (Embed)</option>` : ''}
                  <option value="separate" ${cfg.subtitleMode === 'separate' ? 'selected' : ''}>Ayrı altyazı dosyası olarak indir</option>
                </select>
              </div>
              <div class="field-col">
                <label for="sub-format-select" class="field-label">Altyazı Formatı</label>
                <select id="sub-format-select" name="subtitleFormat" ${cfg.subtitleMode === 'none' ? 'disabled' : ''}>
                  <option value="srt" ${cfg.subtitleFormat === 'srt' ? 'selected' : ''}>SRT (Evrensel)</option>
                  <option value="vtt" ${cfg.subtitleFormat === 'vtt' ? 'selected' : ''}>WebVTT (.vtt)</option>
                  <option value="ass" ${cfg.subtitleFormat === 'ass' ? 'selected' : ''}>ASS (.ass)</option>
                </select>
              </div>
            </div>

            ${
              cfg.subtitleMode !== 'none'
                ? `
              <label class="check-row">
                <input type="checkbox" name="includeAutoSubs" ${cfg.includeAutoSubs ? 'checked' : ''} />
                <span>Otomatik oluşturulan altyazıları da dahil et</span>
              </label>
              <div class="field-col">
                <span class="field-label">Diller (en fazla 5 dil seçebilirsiniz)</span>
                <div class="sub-lang-list">
                  ${video.subtitles
                    .filter((s) => cfg.includeAutoSubs || !s.isAuto)
                    .slice(0, 60)
                    .map(
                      (s) => `
                    <label class="check-row">
                      <input type="checkbox" name="subtitleLang" value="${escapeHtml(s.code)}" ${cfg.subtitleLangs.includes(s.code) ? 'checked' : ''} />
                      <span>${escapeHtml(s.name)} ${s.isAuto ? '<span class="field-hint">(Oto)</span>' : ''}</span>
                    </label>`
                    )
                    .join('')}
                </div>
              </div>
            `
                : ''
            }
          `
          }
        </div>
      </details>

      <details class="accordion-item" data-panel="meta" ${openDetails.has('meta') ? 'open' : ''}>
        <summary>
          <span>Metadata, Kapak &amp; SponsorBlock</span>
          ${metaCount > 0 ? `<span class="summary-badge">${metaCount} aktif</span>` : ''}
        </summary>
        <div class="accordion-body">
          <div class="check-grid">
            <label class="check-row">
              <input type="checkbox" name="embedThumbnail" ${cfg.embedThumbnail ? 'checked' : ''} />
              <span>Kapak görselini (Thumbnail) dosyaya göm</span>
            </label>
            <label class="check-row">
              <input type="checkbox" name="embedMetadata" ${cfg.embedMetadata ? 'checked' : ''} />
              <span>Başlık / kanal bilgilerini (Metadata) göm</span>
            </label>
            ${
              !isAudioMode
                ? `
              <label class="check-row">
                <input type="checkbox" name="embedChapters" ${cfg.embedChapters ? 'checked' : ''} />
                <span>Video bölümlerini (Chapters) göm</span>
              </label>
            `
                : ''
            }
          </div>

          <fieldset class="config-fieldset">
            <legend>SponsorBlock — İstenmeyen bölümleri otomatik çıkar</legend>
            <div class="check-grid">
              ${SPONSORBLOCK_CATEGORIES.map(
                (sb) => `
                <label class="check-row">
                  <input type="checkbox" name="sponsorBlock" value="${sb.id}" ${cfg.sponsorBlockRemove.includes(sb.id) ? 'checked' : ''} />
                  <span>${sb.label}</span>
                </label>`
              ).join('')}
            </div>
          </fieldset>
        </div>
      </details>

      <details class="accordion-item" data-panel="filename" ${openDetails.has('filename') ? 'open' : ''}>
        <summary>
          <span>Özel Dosya Adı</span>
          ${cfg.customFilename ? `<span class="summary-badge">Özel ad</span>` : ''}
        </summary>
        <div class="accordion-body">
          <div class="field-col">
            <label for="custom-filename" class="field-label">Dosya adı (uzantı otomatik eklenir)</label>
            <span id="filename-hint" class="field-hint">Boş bırakırsanız video başlığı otomatik kullanılır.</span>
            <input
              id="custom-filename"
              name="customFilename"
              type="text"
              class="text-input"
              maxlength="140"
              placeholder="${escapeHtml(video.title)}"
              value="${escapeHtml(cfg.customFilename)}"
              aria-describedby="filename-hint"
            />
          </div>
        </div>
      </details>

      <details class="accordion-item" data-panel="raw" ${openDetails.has('raw') ? 'open' : ''}>
        <summary>
          <span>Uzman: Ham Akış Seçici (${video.rawFormats.length} akış)</span>
          ${rawSummary ? `<span class="summary-badge mono">${escapeHtml(rawSummary)}</span>` : ''}
        </summary>
        <div class="accordion-body">
          <label class="check-row">
            <input type="checkbox" name="useRawFormats" ${cfg.useRawFormats ? 'checked' : ''} />
            <span>Üstteki kalite ayarları yerine aşağıdan manuel Video/Ses akış ID'si seç</span>
          </label>
          ${
            cfg.useRawFormats
              ? `
            <div class="table-scroll">
              <table class="data-table">
                <caption>yt-dlp ham akış listesi — bir video ve/veya bir ses satırı seçebilirsiniz</caption>
                <thead>
                  <tr>
                    <th scope="col">Seç</th>
                    <th scope="col">ID</th>
                    <th scope="col">Tür</th>
                    <th scope="col">Kalite</th>
                    <th scope="col">Codec</th>
                    <th scope="col">Bit Hızı</th>
                    <th scope="col">Boyut</th>
                  </tr>
                </thead>
                <tbody>
                  ${video.rawFormats
                    .slice(0, 45)
                    .map((f) => {
                      const kind = f.hasVideo && f.hasAudio ? 'Birleşik' : f.hasVideo ? 'Video' : 'Ses';
                      const radioName = f.hasVideo ? 'rawVideoFormatId' : 'rawAudioFormatId';
                      const checked = f.hasVideo
                        ? cfg.rawVideoFormatId === f.formatId
                        : cfg.rawAudioFormatId === f.formatId;
                      const qual = f.hasVideo
                        ? `${f.height}p${f.fps ? ` ${f.fps}fps` : ''}${f.isHdr ? ' HDR' : ''}`
                        : f.formatNote || f.language || 'Ses';
                      const codec = f.hasVideo ? f.vcodec.toUpperCase() : f.acodec.toUpperCase();
                      const br = f.vbr || f.abr || f.tbr;
                      return `
                      <tr>
                        <td>
                          <input
                            type="radio"
                            name="${radioName}"
                            value="${escapeHtml(f.formatId)}"
                            aria-label="Akış ${escapeHtml(f.formatId)} (${kind} ${escapeHtml(qual)})"
                            ${checked ? 'checked' : ''}
                          />
                        </td>
                        <td class="mono">${escapeHtml(f.formatId)}</td>
                        <td><span class="tag">${kind}</span></td>
                        <td>${escapeHtml(qual)}</td>
                        <td class="mono">${escapeHtml(codec)} · ${escapeHtml(f.ext)}</td>
                        <td class="mono">${br ? `${br}k` : '—'}</td>
                        <td class="mono">${formatBytes(f.sizeBytes)}</td>
                      </tr>`;
                    })
                    .join('')}
                </tbody>
              </table>
            </div>
          `
              : `<p class="field-hint">Belirli bir yt-dlp format ID'si (ör. 313+251) seçmek için yukarıdaki kutuyu işaretleyin.</p>`
          }
        </div>
      </details>
    </div>
  `;
}
