import {
  cancelDownload,
  clearFinishedDownloads,
  deleteDownload,
  escapeHtml,
  fetchDownloads,
  formatBytes,
  formatSpeed,
  pauseAllDownloads,
  pauseDownload,
  refreshDownloadUrl,
  resumeAllDownloads,
  resumeDownload,
  revealDownload,
  subscribeGlobalEvents,
  triggerBrowserFileDownload,
} from '../api';
import type { DownloadJob, GlobalStats, UserPreferences } from '../types';
import { announceAssertive, announcePolite } from '../validation-a11y';

export interface QueueController {
  loadInitial: () => Promise<void>;
  trackJob: (job: DownloadJob) => void;
}

const STATUS_BADGE: Record<DownloadJob['status'], { cls: string; text: string }> = {
  queued: { cls: 'tag-warning', text: 'Sırada' },
  downloading: { cls: 'tag-accent', text: 'İndiriliyor' },
  processing: { cls: 'tag-warning', text: 'İşleniyor' },
  paused: { cls: 'tag-warning', text: 'Duraklatıldı' },
  completed: { cls: 'tag-success', text: 'Tamamlandı' },
  failed: { cls: 'tag-danger', text: 'Hata' },
  cancelled: { cls: 'tag', text: 'İptal Edildi' },
};

export function initQueuePanel(getPrefs: () => UserPreferences): QueueController {
  const section = document.getElementById('queue-section') as HTMLElement;
  const listEl = document.getElementById('queue-list') as HTMLUListElement;
  const countEl = document.getElementById('queue-count') as HTMLElement;
  const speedPill = document.getElementById('global-speed-pill') as HTMLElement;
  const pauseAllBtn = document.getElementById('pause-all-btn') as HTMLButtonElement;
  const resumeAllBtn = document.getElementById('resume-all-btn') as HTMLButtonElement;
  const clearBtn = document.getElementById('clear-history-btn') as HTMLButtonElement;
  const filterTabs = document.getElementById('queue-filter-tabs') as HTMLElement;
  const searchInput = document.getElementById('queue-search-input') as HTMLInputElement;

  const logDialog = document.getElementById('log-dialog') as HTMLDialogElement;
  const logCmdPre = document.getElementById('log-cmd-pre') as HTMLPreElement;
  const logLinesPre = document.getElementById('log-lines-pre') as HTMLPreElement;
  const copyCmdBtn = document.getElementById('copy-cmd-btn') as HTMLButtonElement;

  const refreshDialog = document.getElementById('refresh-url-dialog') as HTMLDialogElement;
  const refreshForm = document.getElementById('refresh-url-form') as HTMLFormElement;
  const refreshInput = document.getElementById('refresh-url-input') as HTMLInputElement;
  const refreshErr = document.getElementById('refresh-url-error') as HTMLElement;

  const jobs = new Map<string, DownloadJob>();
  const autoDownloaded = new Set<string>();
  let activeFilter = 'all';
  let searchQuery = '';
  let refreshTargetId: string | null = null;

  const updateGlobalSpeedPill = (stats?: GlobalStats) => {
    if (!speedPill) return;
    const active =
      stats?.activeCount ??
      [...jobs.values()].filter((j) => j.status === 'downloading' || j.status === 'processing').length;
    const totalBps =
      stats?.totalSpeedBps ??
      [...jobs.values()]
        .filter((j) => j.status === 'downloading')
        .reduce((sum, j) => sum + (j.speedBps || 0), 0);

    if (active > 0) {
      speedPill.hidden = false;
      speedPill.textContent = `↓ ${formatSpeed(totalBps)} · ${active} aktif`;
    } else {
      speedPill.hidden = true;
    }
  };

  const openLogModal = (job: DownloadJob) => {
    logCmdPre.textContent = job.commandPreview || '';
    logLinesPre.textContent = job.logs.length > 0 ? job.logs.join('\n') : 'Henüz günlük çıktısı yok.';
    logDialog.showModal();
  };

  const openRefreshModal = (job: DownloadJob) => {
    refreshTargetId = job.id;
    refreshInput.value = job.url;
    refreshErr.hidden = true;
    refreshErr.textContent = '';
    refreshDialog.showModal();
  };

  for (const dlg of [logDialog, refreshDialog]) {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg || (e.target as HTMLElement).closest('[data-close-dialog]')) {
        dlg.close();
      }
    });
  }

  refreshForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!refreshTargetId) return;
    const newUrl = refreshInput.value.trim();
    if (!newUrl) return;
    refreshErr.hidden = true;
    try {
      const res = await refreshDownloadUrl(refreshTargetId, newUrl);
      upsertJob(res.job, false);
      refreshDialog.close();
      announcePolite('Bağlantı güncellendi, indirme kaldığı yerden devam ediyor.');
    } catch (err) {
      refreshErr.textContent = (err as Error).message;
      refreshErr.hidden = false;
    }
  });

  copyCmdBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(logCmdPre.textContent || '');
      copyCmdBtn.textContent = 'Kopyalandı';
      window.setTimeout(() => {
        copyCmdBtn.textContent = 'Komutu Kopyala';
      }, 1500);
    } catch {
      // ignore
    }
  });

  const matchesFilter = (job: DownloadJob): boolean => {
    if (searchQuery) {
      const hay = `${job.title} ${job.filename || ''} ${job.categoryLabel} ${job.configSummary}`.toLowerCase();
      if (!hay.includes(searchQuery)) return false;
    }
    if (activeFilter === 'all') return true;
    if (activeFilter === 'active') {
      return ['queued', 'downloading', 'processing', 'paused'].includes(job.status);
    }
    if (activeFilter === 'completed') return job.status === 'completed';
    return job.category === activeFilter;
  };

  const renderProgressBlock = (job: DownloadJob): string => {
    const pct = Math.round(job.percent || 0);
    const hasSegments = job.engine === 'http' && job.segments && job.segments.length > 1;
    const barMarkup = hasSegments
      ? `
        <div class="segment-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${escapeHtml(job.title)} çok parçalı ilerleme">
          ${job.segments
            .map(
              (s) => `
            <div class="segment-cell" data-status="${escapeHtml(s.status)}" title="Parça ${s.index + 1}: %${s.pct}">
              <div class="segment-fill" style="inline-size:${s.pct}%"></div>
            </div>`
            )
            .join('')}
        </div>`
      : `<progress class="job-progress" max="100" value="${pct}" aria-label="${escapeHtml(job.title)} indirme ilerlemesi">${pct}%</progress>`;

    return `
      <div class="job-progress-wrap">
        <div class="job-progress-stats">
          <span>${escapeHtml(job.phase)}</span>
          <span class="mono">
            ${pct}%${job.speed ? ` · ${escapeHtml(job.speed)}` : ''}${job.eta ? ` · Kalan ${escapeHtml(job.eta)}` : ''}
          </span>
        </div>
        ${barMarkup}
      </div>
    `;
  };

  const renderCard = (job: DownloadJob): string => {
    const badge = STATUS_BADGE[job.status];
    const isRunning = job.status === 'queued' || job.status === 'downloading' || job.status === 'processing';
    const isPaused = job.status === 'paused';
    const sizeText =
      job.status === 'completed'
        ? formatBytes(job.fileSizeBytes)
        : job.downloadedBytes && job.totalBytes
          ? `${formatBytes(job.downloadedBytes)} / ${formatBytes(job.totalBytes)}`
          : job.downloadedBytes
            ? formatBytes(job.downloadedBytes)
            : '';

    return `
      <li class="job-card" data-job-id="${escapeHtml(job.id)}">
        <div class="job-top">
          ${
            job.thumbnail
              ? `<img class="job-thumb" src="${escapeHtml(job.thumbnail)}" alt="" loading="lazy" />`
              : ''
          }
          <div class="job-info">
            <div class="job-title">${escapeHtml(job.filename || job.title)}</div>
            <div class="job-meta">
              <span class="tag ${badge.cls}">${badge.text}</span>
              <span class="tag">${escapeHtml(job.categoryLabel)}</span>
              <span class="tag">${escapeHtml(job.configSummary)}</span>
              ${sizeText ? `<span class="mono">${escapeHtml(sizeText)}</span>` : ''}
            </div>
            ${
              job.status === 'completed' && job.savedDir
                ? `<div class="job-saved-path mono">${escapeHtml(job.savedDir)}</div>`
                : ''
            }
          </div>
        </div>

        ${isRunning || isPaused ? renderProgressBlock(job) : ''}

        ${job.error ? `<div class="job-error" role="alert">${escapeHtml(job.error)}</div>` : ''}

        <div class="job-actions">
          ${
            job.status === 'completed' && !job.fileMissing
              ? `
                <button type="button" class="btn btn-primary btn-sm" data-action="reveal" data-id="${escapeHtml(job.id)}">Klasörde Aç</button>
                <a href="/api/downloads/${encodeURIComponent(job.id)}/file" download class="btn btn-secondary btn-sm">Tarayıcıdan İndir</a>
              `
              : ''
          }
          ${
            job.status === 'completed' && job.extraFiles.length > 0
              ? job.extraFiles
                  .map(
                    (ef) =>
                      `<a href="/api/downloads/${encodeURIComponent(job.id)}/extra/${encodeURIComponent(ef.name)}" download class="btn btn-secondary btn-sm">Altyazı: ${escapeHtml(ef.name.split('.').slice(-2).join('.'))}</a>`
                  )
                  .join('')
              : ''
          }
          ${
            job.engine === 'http' && (job.status === 'downloading' || job.status === 'queued')
              ? `<button type="button" class="btn btn-secondary btn-sm" data-action="pause" data-id="${escapeHtml(job.id)}">Duraklat</button>`
              : ''
          }
          ${
            isPaused
              ? `<button type="button" class="btn btn-primary btn-sm" data-action="resume" data-id="${escapeHtml(job.id)}">Devam Et</button>`
              : ''
          }
          ${
            job.engine === 'http' && (isPaused || job.status === 'failed')
              ? `<button type="button" class="btn btn-secondary btn-sm" data-action="refresh-url" data-id="${escapeHtml(job.id)}">Link Yenile</button>`
              : ''
          }
          ${
            job.status === 'failed'
              ? `<button type="button" class="btn btn-secondary btn-sm" data-action="resume" data-id="${escapeHtml(job.id)}">Tekrar Dene</button>`
              : ''
          }
          ${
            isRunning || isPaused
              ? `<button type="button" class="btn btn-danger-ghost btn-sm" data-action="cancel" data-id="${escapeHtml(job.id)}">İptal Et</button>`
              : ''
          }
          <button type="button" class="btn btn-ghost btn-sm" data-action="logs" data-id="${escapeHtml(job.id)}">Günlük</button>
          ${
            !isRunning
              ? `<button type="button" class="btn btn-ghost btn-sm" data-action="delete" data-id="${escapeHtml(job.id)}">Sil</button>`
              : ''
          }
        </div>
      </li>
    `;
  };

  const renderAll = () => {
    const allSorted = [...jobs.values()].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    section.hidden = allSorted.length === 0;
    countEl.textContent = String(allSorted.length);

    const hasPausable = allSorted.some(
      (j) => j.engine === 'http' && (j.status === 'downloading' || j.status === 'queued')
    );
    const hasPaused = allSorted.some((j) => j.status === 'paused');
    const hasFinished = allSorted.some((j) =>
      ['completed', 'failed', 'cancelled'].includes(j.status)
    );

    pauseAllBtn.hidden = !hasPausable;
    resumeAllBtn.hidden = !hasPaused;
    clearBtn.hidden = !hasFinished;

    const visible = allSorted.filter(matchesFilter);
    listEl.innerHTML =
      visible.length > 0
        ? visible.map(renderCard).join('')
        : `<li class="job-card"><span class="field-hint">Bu filtreye uyan indirme bulunamadı.</span></li>`;

    updateGlobalSpeedPill();
  };

  const upsertJob = (job: DownloadJob, allowAutoSave: boolean) => {
    const prev = jobs.get(job.id);
    jobs.set(job.id, job);
    renderAll();

    if (
      allowAutoSave &&
      prev &&
      prev.status !== 'completed' &&
      job.status === 'completed' &&
      !autoDownloaded.has(job.id)
    ) {
      autoDownloaded.add(job.id);
      announcePolite(`${job.filename || job.title} indirme tamamlandı.`);
      if (getPrefs().autoSaveToBrowser) {
        triggerBrowserFileDownload(`/api/downloads/${encodeURIComponent(job.id)}/file`);
      }
    } else if (prev && prev.status !== 'failed' && job.status === 'failed') {
      announceAssertive(`İndirme başarısız: ${job.error || job.title}`);
    }
  };

  filterTabs.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-filter]');
    if (!btn || !btn.dataset.filter) return;
    activeFilter = btn.dataset.filter;
    filterTabs.querySelectorAll<HTMLButtonElement>('[data-filter]').forEach((b) => {
      b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    });
    renderAll();
  });

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value.trim().toLowerCase();
    renderAll();
  });

  pauseAllBtn.addEventListener('click', async () => {
    await pauseAllDownloads();
    announcePolite('Aktif HTTP indirmeleri duraklatıldı.');
  });

  resumeAllBtn.addEventListener('click', async () => {
    await resumeAllDownloads();
    announcePolite('Duraklatılan indirmeler devam ettirildi.');
  });

  clearBtn.addEventListener('click', async () => {
    clearBtn.disabled = true;
    try {
      await clearFinishedDownloads();
      for (const [id, j] of jobs.entries()) {
        if (['completed', 'failed', 'cancelled'].includes(j.status)) jobs.delete(id);
      }
      renderAll();
      announcePolite('Tamamlanan indirme geçmişi temizlendi.');
    } finally {
      clearBtn.disabled = false;
    }
  });

  listEl.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    const id = btn.dataset.id;
    if (!id) return;

    if (action === 'logs') {
      const job = jobs.get(id);
      if (job) openLogModal(job);
    } else if (action === 'refresh-url') {
      const job = jobs.get(id);
      if (job) openRefreshModal(job);
    } else if (action === 'reveal') {
      try {
        await revealDownload(id);
      } catch (err) {
        announceAssertive((err as Error).message);
      }
    } else if (action === 'pause') {
      btn.disabled = true;
      try {
        const res = await pauseDownload(id);
        upsertJob(res.job, false);
      } catch {
        btn.disabled = false;
      }
    } else if (action === 'resume') {
      btn.disabled = true;
      try {
        const res = await resumeDownload(id);
        upsertJob(res.job, false);
      } catch {
        btn.disabled = false;
      }
    } else if (action === 'cancel') {
      btn.disabled = true;
      try {
        const res = await cancelDownload(id);
        upsertJob(res.job, false);
        announcePolite('İndirme iptal edildi.');
      } catch {
        btn.disabled = false;
      }
    } else if (action === 'delete') {
      btn.disabled = true;
      try {
        await deleteDownload(id);
        jobs.delete(id);
        renderAll();
      } catch {
        btn.disabled = false;
      }
    }
  });

  // Live global SSE stream — receives instant updates from UI AND Brave extension!
  subscribeGlobalEvents((ev) => {
    if (ev.type === 'snapshot' && Array.isArray(ev.jobs)) {
      for (const j of ev.jobs) {
        if (j.status === 'completed') autoDownloaded.add(j.id);
        jobs.set(j.id, j);
      }
      renderAll();
      updateGlobalSpeedPill(ev.stats);
    } else if (ev.type === 'job' && ev.job) {
      upsertJob(ev.job, true);
      updateGlobalSpeedPill(ev.stats);
    } else if (ev.type === 'deleted' && ev.id) {
      jobs.delete(ev.id);
      renderAll();
      updateGlobalSpeedPill(ev.stats);
    } else if (ev.type === 'cleared') {
      for (const [id, j] of jobs.entries()) {
        if (['completed', 'failed', 'cancelled'].includes(j.status)) jobs.delete(id);
      }
      renderAll();
      updateGlobalSpeedPill(ev.stats);
    }
  });

  return {
    loadInitial: async () => {
      try {
        const res = await fetchDownloads();
        for (const job of res.jobs) {
          if (job.status === 'completed') autoDownloaded.add(job.id);
          jobs.set(job.id, job);
        }
        renderAll();
        updateGlobalSpeedPill(res.stats);
      } catch {
        // ignore initial fetch error
      }
    },
    trackJob: (job: DownloadJob) => {
      upsertJob(job, true);
    },
  };
}
