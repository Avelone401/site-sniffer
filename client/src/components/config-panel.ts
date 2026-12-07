import { escapeHtml, estimateConfigBytes, formatBytes, formatSeconds } from '../api';
import type {
  AudioBitrate,
  AudioFormat,
  ContainerFormat,
  DownloadConfigState,
  DownloadMode,
  FpsPref,
  SubtitleFormat,
  SubtitleMode,
  VideoAnalysis,
  VideoCodecPref,
} from '../types';
import { renderAdvancedAccordions } from './config-advanced';
import { QUICK_PRESETS } from './config-defaults';

export interface ConfigPanelCallbacks {
  onChange: (cfg: DownloadConfigState) => void;
  onSubmit: (cfg: DownloadConfigState) => void;
}

const AUDIO_FORMATS: Array<{ id: AudioFormat; label: string; sub: string }> = [
  { id: 'mp3', label: 'MP3', sub: 'Evrensel' },
  { id: 'm4a', label: 'M4A', sub: 'AAC' },
  { id: 'opus', label: 'OPUS', sub: 'Verimli' },
  { id: 'flac', label: 'FLAC', sub: 'Kayıpsız' },
  { id: 'wav', label: 'WAV', sub: 'PCM' },
];

const AUDIO_BITRATES: Array<{ id: AudioBitrate; label: string }> = [
  { id: 'best', label: 'En İyi' },
  { id: '320', label: '320 kbps' },
  { id: '256', label: '256 kbps' },
  { id: '192', label: '192 kbps' },
  { id: '128', label: '128 kbps' },
  { id: '96', label: '96 kbps' },
];

const CODEC_LABELS: Array<{ id: VideoCodecPref; label: string; sub: string }> = [
  { id: 'auto', label: 'Otomatik', sub: 'En iyi akış' },
  { id: 'avc', label: 'H.264', sub: 'Maks. uyum' },
  { id: 'vp9', label: 'VP9', sub: 'Dengeli' },
  { id: 'av1', label: 'AV1', sub: 'En küçük boyut' },
];

export function mountConfigPanel(
  container: HTMLElement,
  video: VideoAnalysis,
  initialConfig: DownloadConfigState,
  callbacks: ConfigPanelCallbacks
): { setBusy: (busy: boolean) => void; getConfig: () => DownloadConfigState } {
  let cfg: DownloadConfigState = { ...initialConfig };
  let activePresetId: string | null = null;
  let isSubmitting = false;

  const getSelectedResObj = () =>
    cfg.resolution === 'best'
      ? video.resolutions[0]
      : video.resolutions.find((r) => String(r.height) === cfg.resolution) || video.resolutions[0];

  const renderFormMarkup = () => {
    const selectedRes = getSelectedResObj();
    const availableCodecs = new Set(selectedRes?.codecs || []);
    const isAudioMode = cfg.mode === 'audio';
    const isLosslessAudio = cfg.audioFormat === 'flac' || cfg.audioFormat === 'wav';
    const estBytes = estimateConfigBytes(video, cfg);

    const openDetails = new Set<string>();
    container.querySelectorAll<HTMLDetailsElement>('details[data-panel]').forEach((d) => {
      if (d.open && d.dataset.panel) openDetails.add(d.dataset.panel);
    });

    const footerSpec = cfg.useRawFormats
      ? `Ham Akış (${[cfg.rawVideoFormatId, cfg.rawAudioFormatId].filter(Boolean).join(' + ') || 'Seçin'})`
      : isAudioMode
        ? `${cfg.audioFormat.toUpperCase()} · ${isLosslessAudio ? 'Kayıpsız' : cfg.audioBitrate === 'best' ? 'En İyi' : `${cfg.audioBitrate} kbps`}`
        : `${cfg.resolution === 'best' ? 'En Yüksek' : `${cfg.resolution}p`} · ${cfg.container.toUpperCase()}${cfg.videoCodec !== 'auto' ? ` · ${cfg.videoCodec.toUpperCase()}` : ''}`;

    container.innerHTML = `
      <form id="download-config-form" class="config-form" novalidate>
        <div class="preset-strip" role="group" aria-label="Hızlı ön ayarlar">
          <span class="preset-label">Hızlı Ayar:</span>
          ${QUICK_PRESETS.map(
            (p) => `
            <button
              type="button"
              class="preset-chip"
              data-preset="${p.id}"
              aria-pressed="${activePresetId === p.id ? 'true' : 'false'}"
            >${escapeHtml(p.label)}</button>`
          ).join('')}
        </div>

        <fieldset class="config-fieldset">
          <legend>İndirme Modu</legend>
          <div class="radio-grid cols-3">
            ${(
              [
                { id: 'video', label: 'Video + Ses', sub: 'Birleştirilmiş' },
                { id: 'audio', label: 'Sadece Ses', sub: 'MP3 / FLAC / M4A' },
                { id: 'video_only', label: 'Sadece Video', sub: 'Sessiz ham akış' },
              ] as Array<{ id: DownloadMode; label: string; sub: string }>
            )
              .map(
                (m) => `
              <label class="choice-pill">
                <input type="radio" name="mode" value="${m.id}" ${cfg.mode === m.id ? 'checked' : ''} />
                <span class="choice-main">${m.label}</span>
                <span class="choice-sub">${m.sub}</span>
              </label>`
              )
              .join('')}
          </div>
        </fieldset>

        ${
          !isAudioMode
            ? `
          <fieldset class="config-fieldset" ${cfg.useRawFormats ? 'disabled' : ''}>
            <legend>Çözünürlük (Mevcut Gerçek Akışlar)</legend>
            <div class="res-grid">
              <label class="choice-pill">
                <input type="radio" name="resolution" value="best" ${cfg.resolution === 'best' ? 'checked' : ''} />
                <span class="choice-main">En İyi</span>
                <span class="choice-sub">${video.resolutions[0] ? escapeHtml(video.resolutions[0].label) : 'Otomatik'}</span>
              </label>
              ${video.resolutions
                .map((r) => {
                  const est = cfg.mode === 'video_only' ? r.estimatedVideoBytes : r.estimatedTotalBytes;
                  const meta = [
                    r.has60fps ? `${r.maxFps}fps` : '',
                    r.hasHdr ? 'HDR' : '',
                    est ? `~${formatBytes(est)}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return `
                  <label class="choice-pill">
                    <input type="radio" name="resolution" value="${r.height}" ${cfg.resolution === String(r.height) ? 'checked' : ''} />
                    <span class="choice-main">${escapeHtml(r.label)}</span>
                    <span class="choice-sub">${escapeHtml(meta || 'Standart')}</span>
                  </label>`;
                })
                .join('')}
            </div>
          </fieldset>

          <div class="controls-row">
            <fieldset class="config-fieldset" ${cfg.useRawFormats ? 'disabled' : ''}>
              <legend>Kapsayıcı (Format)</legend>
              <div class="radio-grid cols-3">
                ${(['mp4', 'mkv', 'webm'] as ContainerFormat[])
                  .map(
                    (c) => `
                  <label class="choice-pill">
                    <input type="radio" name="container" value="${c}" ${cfg.container === c ? 'checked' : ''} />
                    <span class="choice-main">${c.toUpperCase()}</span>
                  </label>`
                  )
                  .join('')}
              </div>
            </fieldset>

            <fieldset class="config-fieldset" ${cfg.useRawFormats ? 'disabled' : ''}>
              <legend>Kare Hızı (FPS)</legend>
              <div class="radio-grid cols-3">
                ${(
                  [
                    { id: 'auto', label: 'Maks.' },
                    { id: '60', label: '60 FPS' },
                    { id: '30', label: '≤30 FPS' },
                  ] as Array<{ id: FpsPref; label: string }>
                )
                  .map((f) => {
                    const disabled = f.id === '60' && selectedRes && !selectedRes.has60fps;
                    return `
                    <label class="choice-pill">
                      <input type="radio" name="fps" value="${f.id}" ${cfg.fps === f.id ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
                      <span class="choice-main">${f.label}</span>
                    </label>`;
                  })
                  .join('')}
              </div>
            </fieldset>
          </div>

          <fieldset class="config-fieldset" ${cfg.useRawFormats ? 'disabled' : ''}>
            <legend>Video Codec Tercihi</legend>
            <div class="radio-grid cols-4">
              ${CODEC_LABELS.map((c) => {
                const unavailable = c.id !== 'auto' && availableCodecs.size > 0 && !availableCodecs.has(c.id);
                const sizeHint =
                  c.id !== 'auto' && selectedRes?.sizesByCodec[c.id]
                    ? `~${formatBytes(selectedRes.sizesByCodec[c.id])}`
                    : unavailable
                      ? 'Bu kalitede yok'
                      : c.sub;
                return `
                <label class="choice-pill">
                  <input type="radio" name="videoCodec" value="${c.id}" ${cfg.videoCodec === c.id ? 'checked' : ''} ${unavailable ? 'disabled' : ''} />
                  <span class="choice-main">${c.label}</span>
                  <span class="choice-sub">${escapeHtml(sizeHint)}</span>
                </label>`;
              }).join('')}
            </div>
          </fieldset>
        `
            : `
          <fieldset class="config-fieldset" ${cfg.useRawFormats ? 'disabled' : ''}>
            <legend>Ses Formatı</legend>
            <div class="radio-grid cols-5">
              ${AUDIO_FORMATS.map(
                (af) => `
                <label class="choice-pill">
                  <input type="radio" name="audioFormat" value="${af.id}" ${cfg.audioFormat === af.id ? 'checked' : ''} />
                  <span class="choice-main">${af.label}</span>
                  <span class="choice-sub">${af.sub}</span>
                </label>`
              ).join('')}
            </div>
          </fieldset>

          <fieldset class="config-fieldset" ${cfg.useRawFormats || isLosslessAudio ? 'disabled' : ''}>
            <legend>Ses Bit Hızı ${isLosslessAudio ? '(Kayıpsız formatlarda bit hızı otomatik maksimumdur)' : ''}</legend>
            <div class="radio-grid cols-3">
              ${AUDIO_BITRATES.map(
                (br) => `
                <label class="choice-pill">
                  <input type="radio" name="audioBitrate" value="${br.id}" ${cfg.audioBitrate === br.id ? 'checked' : ''} />
                  <span class="choice-main">${br.label}</span>
                </label>`
              ).join('')}
            </div>
          </fieldset>
        `
        }

        ${
          video.audioTracks.length > 1 && cfg.mode !== 'video_only' && !cfg.useRawFormats
            ? `
          <div class="field-col">
            <label for="audio-track-select" class="field-label">Ses Kanalı / Dil Seçimi</label>
            <select id="audio-track-select" name="audioTrackId">
              <option value="">Varsayılan en iyi ses akışı</option>
              ${video.audioTracks
                .map(
                  (t) => `
                <option value="${escapeHtml(t.formatId)}" ${cfg.audioTrackId === t.formatId ? 'selected' : ''}>
                  ${escapeHtml(t.label)} (${escapeHtml(t.acodec.toUpperCase())}${t.abr ? ` · ${t.abr}k` : ''})
                </option>`
                )
                .join('')}
            </select>
          </div>
        `
            : ''
        }

        ${renderAdvancedAccordions(video, cfg, openDetails)}

        <div class="config-footer">
          <div class="config-footer-info">
            <span class="config-footer-spec">${escapeHtml(footerSpec)}</span>
            <span class="config-footer-est mono">Tahmini boyut: ${estBytes ? `~${formatBytes(estBytes)}` : 'İndirme sırasında hesaplanır'}</span>
          </div>
          <button type="submit" id="start-download-btn" class="btn btn-primary btn-lg" ${isSubmitting ? 'disabled' : ''}>
            <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M10 3v10m0 0l-4-4m4 4l4-4M4 16h12" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <span>${isSubmitting ? 'Başlatılıyor…' : 'İndirmeyi Başlat'}</span>
          </button>
        </div>
      </form>
    `;

    bindEvents();
  };

  const notify = (rerender: boolean) => {
    callbacks.onChange({ ...cfg });
    if (rerender) renderFormMarkup();
    else {
      const estBytes = estimateConfigBytes(video, cfg);
      const estEl = container.querySelector('.config-footer-est');
      if (estEl) {
        estEl.textContent = `Tahmini boyut: ${estBytes ? `~${formatBytes(estBytes)}` : 'İndirme sırasında hesaplanır'}`;
      }
    }
  };

  const bindEvents = () => {
    const form = container.querySelector<HTMLFormElement>('#download-config-form');
    if (!form) return;

    form.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = QUICK_PRESETS.find((p) => p.id === btn.dataset.preset);
        if (!preset) return;
        activePresetId = preset.id;
        cfg = preset.apply(cfg, video);
        notify(true);
      });
    });

    form.querySelectorAll<HTMLButtonElement>('[data-chapter-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ch = video.chapters[Number(btn.dataset.chapterIdx)];
        if (!ch) return;
        cfg.trimStart = formatSeconds(ch.startTime);
        cfg.trimEnd = formatSeconds(ch.endTime);
        notify(true);
      });
    });

    form.addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement | HTMLSelectElement | null;
      if (!target || !target.name) return;

      activePresetId = null;
      let shouldRerender = false;

      switch (target.name) {
        case 'mode':
          cfg.mode = target.value as DownloadMode;
          if (cfg.mode === 'audio' && cfg.subtitleMode === 'embed') cfg.subtitleMode = 'separate';
          shouldRerender = true;
          break;
        case 'resolution':
          cfg.resolution = target.value;
          {
            const res = getSelectedResObj();
            if (cfg.videoCodec !== 'auto' && res && !res.codecs.includes(cfg.videoCodec)) {
              cfg.videoCodec = 'auto';
            }
            if (cfg.fps === '60' && res && !res.has60fps) {
              cfg.fps = 'auto';
            }
          }
          shouldRerender = true;
          break;
        case 'container':
          cfg.container = target.value as ContainerFormat;
          shouldRerender = true;
          break;
        case 'fps':
          cfg.fps = target.value as FpsPref;
          shouldRerender = true;
          break;
        case 'videoCodec':
          cfg.videoCodec = target.value as VideoCodecPref;
          shouldRerender = true;
          break;
        case 'audioFormat':
          cfg.audioFormat = target.value as AudioFormat;
          shouldRerender = true;
          break;
        case 'audioBitrate':
          cfg.audioBitrate = target.value as AudioBitrate;
          shouldRerender = true;
          break;
        case 'audioTrackId':
          cfg.audioTrackId = target.value;
          break;
        case 'forceKeyframes':
          cfg.forceKeyframes = (target as HTMLInputElement).checked;
          break;
        case 'subtitleMode':
          cfg.subtitleMode = target.value as SubtitleMode;
          if (cfg.subtitleMode !== 'none' && cfg.subtitleLangs.length === 0 && video.subtitles.length > 0) {
            const preferred = video.subtitles.find((s) => s.code.startsWith('tr') || s.code.startsWith('en')) || video.subtitles[0];
            if (preferred) {
              cfg.subtitleLangs = [preferred.code];
              if (preferred.isAuto) cfg.includeAutoSubs = true;
            }
          }
          shouldRerender = true;
          break;
        case 'subtitleFormat':
          cfg.subtitleFormat = target.value as SubtitleFormat;
          shouldRerender = true;
          break;
        case 'includeAutoSubs':
          cfg.includeAutoSubs = (target as HTMLInputElement).checked;
          shouldRerender = true;
          break;
        case 'subtitleLang': {
          const checked = [...form.querySelectorAll<HTMLInputElement>('input[name="subtitleLang"]:checked')].map(
            (i) => i.value
          );
          cfg.subtitleLangs = checked.slice(0, 5);
          shouldRerender = true;
          break;
        }
        case 'embedThumbnail':
          cfg.embedThumbnail = (target as HTMLInputElement).checked;
          shouldRerender = true;
          break;
        case 'embedMetadata':
          cfg.embedMetadata = (target as HTMLInputElement).checked;
          shouldRerender = true;
          break;
        case 'embedChapters':
          cfg.embedChapters = (target as HTMLInputElement).checked;
          shouldRerender = true;
          break;
        case 'sponsorBlock': {
          cfg.sponsorBlockRemove = [
            ...form.querySelectorAll<HTMLInputElement>('input[name="sponsorBlock"]:checked'),
          ].map((i) => i.value);
          shouldRerender = true;
          break;
        }
        case 'useRawFormats':
          cfg.useRawFormats = (target as HTMLInputElement).checked;
          shouldRerender = true;
          break;
        case 'rawVideoFormatId':
          cfg.rawVideoFormatId = target.value;
          shouldRerender = true;
          break;
        case 'rawAudioFormatId':
          cfg.rawAudioFormatId = target.value;
          shouldRerender = true;
          break;
      }

      notify(shouldRerender);
    });

    form.addEventListener('input', (e) => {
      const target = e.target as HTMLInputElement | null;
      if (!target) return;
      if (target.name === 'trimStart') {
        cfg.trimStart = target.value.trim();
        notify(false);
      } else if (target.name === 'trimEnd') {
        cfg.trimEnd = target.value.trim();
        notify(false);
      } else if (target.name === 'customFilename') {
        cfg.customFilename = target.value;
        notify(false);
      }
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (isSubmitting) return;
      callbacks.onSubmit({ ...cfg });
    });
  };

  renderFormMarkup();

  return {
    setBusy: (busy: boolean) => {
      isSubmitting = busy;
      const btn = container.querySelector<HTMLButtonElement>('#start-download-btn');
      if (btn) {
        btn.disabled = busy;
        const span = btn.querySelector('span');
        if (span) span.textContent = busy ? 'Başlatılıyor…' : 'İndirmeyi Başlat';
      }
    },
    getConfig: () => ({ ...cfg }),
  };
}
