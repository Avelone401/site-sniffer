import './styles/tokens.css';
import './styles/layout.css';
import './styles/components.css';

import { analyzeUrlApi, fetchHandoff, isValidHttpUrl, shutdownServer, startDownload } from './api';
import { initArtGallery } from './components/art-gallery';
import { initBatchDialog } from './components/batch-dialog';
import { createDefaultConfig } from './components/config-defaults';
import { mountConfigPanel } from './components/config-panel';
import { renderFilePanel } from './components/file-panel';
import { renderPlaylistPanel } from './components/playlist-panel';
import { initQueuePanel } from './components/queue-panel';
import { initSettingsDialog } from './components/settings-dialog';
import { renderVideoPreview, updatePreviewSummary } from './components/video-preview';
import { initEasterEggs } from './easter-egg';
import { initThemeControls } from './theme';
import type { DownloadConfigState, FileAnalysis, VideoAnalysis } from './types';
import { announceAssertive, announcePolite, initAccessibleValidation } from './validation-a11y';

function initApp(): void {
  initThemeControls();
  initAccessibleValidation();
  initEasterEggs();
  initArtGallery(document.getElementById('art-gallery'));

  const settings = initSettingsDialog();
  const queue = initQueuePanel(() => settings.getPreferences());
  void queue.loadInitial();

  initBatchDialog(
    () => settings.getPreferences(),
    (created) => {
      for (const j of created) queue.trackJob(j);
    }
  );

  const urlForm = document.getElementById('url-form') as HTMLFormElement;
  const urlInput = document.getElementById('yt-url-input') as HTMLInputElement;
  const dropzone = document.getElementById('url-dropzone') as HTMLElement;
  const clearBtn = document.getElementById('clear-url-btn') as HTMLButtonElement;
  const pasteBtn = document.getElementById('paste-btn') as HTMLButtonElement;
  const analyzeBtn = document.getElementById('analyze-btn') as HTMLButtonElement;
  const urlError = document.getElementById('url-error') as HTMLElement;
  const banner = document.getElementById('workspace-banner') as HTMLElement;

  const emptyState = document.getElementById('empty-state') as HTMLElement;
  const loadingSkeleton = document.getElementById('loading-skeleton') as HTMLElement;
  const fileWorkspace = document.getElementById('file-workspace') as HTMLElement;
  const playlistSection = document.getElementById('playlist-section') as HTMLElement;
  const studioWorkspace = document.getElementById('studio-workspace') as HTMLElement;
  const previewSlot = document.getElementById('video-preview-slot') as HTMLElement;
  const configSlot = document.getElementById('config-panel-slot') as HTMLElement;

  let activeVideo: VideoAnalysis | null = null;
  let activeFile: FileAnalysis | null = null;
  let activeHandoffToken: string | null = null;
  let lastAnalyzedKey = '';
  let analysisSeq = 0;

  const setUrlError = (msg: string | null) => {
    if (msg) {
      urlError.textContent = msg;
      urlError.hidden = false;
      urlInput.setAttribute('aria-invalid', 'true');
    } else {
      urlError.textContent = '';
      urlError.hidden = true;
      urlInput.setAttribute('aria-invalid', 'false');
    }
  };

  const setBanner = (msg: string | null) => {
    if (msg) {
      banner.textContent = msg;
      banner.hidden = false;
      announceAssertive(msg);
    } else {
      banner.textContent = '';
      banner.hidden = true;
    }
  };

  const setViewState = (mode: 'empty' | 'loading' | 'video' | 'playlist' | 'file') => {
    emptyState.hidden = mode !== 'empty';
    loadingSkeleton.hidden = mode !== 'loading';
    fileWorkspace.hidden = mode !== 'file';
    studioWorkspace.hidden = mode !== 'video';
    playlistSection.hidden = mode !== 'playlist';
  };

  const syncClearButton = () => {
    clearBtn.hidden = urlInput.value.trim().length === 0;
  };

  const runAnalysis = async (
    rawUrl: string,
    options: { playlistMode?: boolean; forceEngine?: 'auto' | 'http' | 'media'; handoffToken?: string | null } = {}
  ) => {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
      setUrlError('Lütfen bir bağlantı girin.');
      urlInput.focus();
      return;
    }
    if (!isValidHttpUrl(trimmed)) {
      setUrlError('Geçerli bir HTTP/HTTPS bağlantısı girin (örn. https://...).');
      urlInput.focus();
      return;
    }

    const playlistMode = Boolean(options.playlistMode);
    const forceEngine = options.forceEngine || 'auto';
    activeHandoffToken = options.handoffToken ?? activeHandoffToken;

    const key = `${trimmed}|${playlistMode ? 'pl' : forceEngine}`;
    lastAnalyzedKey = key;
    const mySeq = ++analysisSeq;

    setUrlError(null);
    setBanner(null);
    setViewState('loading');
    analyzeBtn.disabled = true;
    analyzeBtn.textContent = 'Analiz ediliyor…';

    try {
      const prefs = settings.getPreferences();
      const result = await analyzeUrlApi(trimmed, {
        cookiesFromBrowser: prefs.cookiesFromBrowser,
        playlistMode,
        forceEngine,
        handoffToken: activeHandoffToken,
      });

      if (mySeq !== analysisSeq) return;

      if (result.type === 'file') {
        activeVideo = null;
        activeFile = result;
        document.title = `${result.filename} — Site Sniffer`;
        renderFilePanel(fileWorkspace, result, settings.getServerSettings().defaultConnections, {
          onStartDownload: async (payload) => {
            setBanner(null);
            try {
              const { job } = await startDownload({
                engine: 'http',
                ...payload,
                handoffToken: activeHandoffToken || undefined,
              });
              queue.trackJob(job);
              announcePolite(`${payload.customFilename} çok parçalı indirmeye başladı.`);
            } catch (err) {
              setBanner((err as Error).message);
            }
          },
          onTryMediaEngine: () => {
            void runAnalysis(trimmed, { forceEngine: 'media', handoffToken: activeHandoffToken });
          },
        });
        setViewState('file');
        announcePolite(`${result.filename} dosya bilgileri hazır.`);
        return;
      }

      if (result.type === 'playlist') {
        activeVideo = null;
        activeFile = null;
        document.title = `${result.title} — Site Sniffer`;
        renderPlaylistPanel(playlistSection, result, {
          onSelectVideo: (entry) => {
            urlInput.value = entry.url;
            syncClearButton();
            void runAnalysis(entry.url, { playlistMode: false });
          },
          onQuickDownload: async (entry) => {
            setBanner(null);
            try {
              const { job } = await startDownload({
                engine: 'media',
                url: entry.url,
                title: entry.title,
                thumbnail: entry.thumbnail,
                mode: 'video',
                resolution: '1080',
                container: 'mp4',
                videoCodec: 'auto',
                embedThumbnail: true,
                embedMetadata: true,
                cookiesFromBrowser: settings.getPreferences().cookiesFromBrowser,
              });
              queue.trackJob(job);
              announcePolite(`${entry.title} indirme kuyruğuna eklendi.`);
            } catch (err) {
              setBanner((err as Error).message);
            }
          },
        });
        setViewState('playlist');
        announcePolite(`${result.title} oynatma listesi yüklendi, ${result.count} video bulundu.`);
        return;
      }

      activeVideo = result;
      activeFile = null;
      document.title = `${result.title} — Site Sniffer`;
      const initialCfg = createDefaultConfig(result);

      renderVideoPreview(previewSlot, result, initialCfg, () => {
        void runAnalysis(result.sourceUrl || trimmed, { playlistMode: true });
      });

      const panel = mountConfigPanel(configSlot, result, initialCfg, {
        onChange: (nextCfg: DownloadConfigState) => {
          updatePreviewSummary(previewSlot, result, nextCfg);
        },
        onSubmit: async (submittedCfg: DownloadConfigState) => {
          setBanner(null);
          panel.setBusy(true);
          try {
            const { job } = await startDownload({
              engine: 'media',
              url: result.webpageUrl || result.sourceUrl || trimmed,
              title: result.title,
              thumbnail: result.thumbnail,
              ...submittedCfg,
              cookiesFromBrowser: settings.getPreferences().cookiesFromBrowser,
              handoffToken: activeHandoffToken || undefined,
            });
            queue.trackJob(job);
            announcePolite(`${result.title} indirmesi başlatıldı.`);
          } catch (err) {
            setBanner((err as Error).message);
          } finally {
            panel.setBusy(false);
          }
        },
      });

      setViewState('video');
      announcePolite(`${result.title} analiz edildi. ${result.resolutions.length} kalite seçeneği hazır.`);
    } catch (err) {
      if (mySeq !== analysisSeq) return;
      setBanner((err as Error).message);
      setViewState(activeVideo ? 'video' : activeFile ? 'file' : 'empty');
    } finally {
      if (mySeq === analysisSeq) {
        analyzeBtn.disabled = false;
        analyzeBtn.textContent = 'Analiz Et';
      }
    }
  };

  urlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    activeHandoffToken = null;
    void runAnalysis(urlInput.value, {});
  });

  urlInput.addEventListener('input', () => {
    syncClearButton();
    if (!urlError.hidden) setUrlError(null);
  });

  urlInput.addEventListener('paste', (e) => {
    const pasted = e.clipboardData?.getData('text')?.trim();
    if (pasted && isValidHttpUrl(pasted)) {
      activeHandoffToken = null;
      window.setTimeout(() => {
        syncClearButton();
        if (`${urlInput.value.trim()}|auto` !== lastAnalyzedKey) {
          void runAnalysis(urlInput.value, {});
        }
      }, 0);
    }
  });

  document.addEventListener('paste', (e) => {
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      (active instanceof HTMLElement && active.isContentEditable)
    ) {
      return;
    }
    const pasted = e.clipboardData?.getData('text')?.trim();
    if (pasted && isValidHttpUrl(pasted)) {
      e.preventDefault();
      activeHandoffToken = null;
      urlInput.value = pasted;
      syncClearButton();
      void runAnalysis(pasted, {});
    }
  });

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag-over');
  });

  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('drag-over');
  });

  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    const dropped =
      e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '';
    const firstUrl = dropped.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#'))?.trim();
    if (firstUrl) {
      activeHandoffToken = null;
      urlInput.value = firstUrl;
      syncClearButton();
      if (isValidHttpUrl(firstUrl)) {
        void runAnalysis(firstUrl, {});
      }
    }
  });

  clearBtn.addEventListener('click', () => {
    urlInput.value = '';
    lastAnalyzedKey = '';
    activeVideo = null;
    activeFile = null;
    activeHandoffToken = null;
    syncClearButton();
    setUrlError(null);
    setBanner(null);
    setViewState('empty');
    document.title = 'Site Sniffer — Evrensel İndirme Yöneticisi';
    urlInput.focus();
  });

  pasteBtn.addEventListener('click', async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        setUrlError('Panoda metin bulunamadı.');
        return;
      }
      activeHandoffToken = null;
      urlInput.value = text;
      syncClearButton();
      if (isValidHttpUrl(text)) {
        void runAnalysis(text, {});
      } else {
        setUrlError('Panodaki metin geçerli bir HTTP/HTTPS bağlantısı değil.');
      }
    } catch {
      setUrlError('Pano erişimi engellendi. Bağlantıyı doğrudan kutuya Ctrl+V ile yapıştırabilirsiniz.');
      urlInput.focus();
    }
  });

  const params = new URLSearchParams(window.location.search);
  if (params.get('embed') === 'sidepanel') {
    document.body.classList.add('embed-sidepanel');
  }

  const shutdownBtn = document.getElementById('shutdown-server-btn') as HTMLButtonElement | null;
  shutdownBtn?.addEventListener('click', async () => {
    shutdownBtn.disabled = true;
    try {
      await shutdownServer();
    } catch {
      // connection may drop immediately on shutdown
    }
    try {
      window.parent?.postMessage({ type: 'SITE_SNIFFER_STOPPED' }, '*');
    } catch {
      // ignore cross-origin parent
    }
    setBanner('Site Sniffer kapatıldı. Tekrar açmak için tarayıcıdaki Site Sniffer simgesine tıklayıp "Başlat" diyebilirsiniz.');
    announcePolite('Site Sniffer kapatıldı.');
  });

  // Handle Brave Extension Handoff (`/?handoff=<token>` or `/?url=<url>`)
  const handoffToken = params.get('handoff');
  const directUrl = params.get('url');
  if (handoffToken) {
    window.history.replaceState({}, '', '/');
    void fetchHandoff(handoffToken)
      .then((h) => {
        urlInput.value = h.url;
        syncClearButton();
        return runAnalysis(h.url, { forceEngine: h.forceEngine, handoffToken: h.token });
      })
      .catch((err) => setBanner((err as Error).message));
  } else if (directUrl && isValidHttpUrl(directUrl)) {
    window.history.replaceState({}, '', '/');
    urlInput.value = directUrl;
    syncClearButton();
    void runAnalysis(directUrl, {});
  }

  syncClearButton();
}

initApp();
