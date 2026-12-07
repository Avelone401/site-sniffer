const NATIVE_HOST = 'com.sitesniffer.host';

const DEFAULT_CONFIG = {
  serverUrl: 'http://127.0.0.1:3456',
  autoIntercept: true,
  snifferEnabled: true,
  minInterceptBytes: 1024 * 1024, // 1 MB
  connections: 8,
};

const INTERCEPT_EXTS = new Set([
  '.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.zst', '.iso', '.img',
  '.exe', '.msi', '.msix', '.apk', '.dmg', '.deb', '.rpm', '.appimage', '.bin',
  '.pdf', '.epub', '.mp4', '.mkv', '.webm', '.avi', '.mov', '.mp3', '.flac', '.wav', '.m4a',
]);

const IGNORED_SNIFF_HOSTS = [
  'googlevideo.com',
  '127.0.0.1',
  'localhost',
];

const IGNORED_SNIFF_EXTS = ['.ts', '.m4s', '.cmfv', '.cmfa', '.key', '.vtt', '.srt', '.jpg', '.png', '.webp', '.svg', '.css', '.js'];

// Short-lived concurrency locks only (source of truth lives in chrome.storage.session)
const tabLocks = new Map();

function withTabLock(tabId, fn) {
  const prev = tabLocks.get(tabId) || Promise.resolve();
  const next = prev.then(fn, fn);
  tabLocks.set(tabId, next);
  next.finally(() => {
    if (tabLocks.get(tabId) === next) tabLocks.delete(tabId);
  });
  return next;
}

async function getConfig() {
  const stored = await chrome.storage.local.get('config');
  return { ...DEFAULT_CONFIG, ...(stored.config || {}) };
}

async function isServerAlive(serverUrl) {
  try {
    const res = await fetch(`${serverUrl}/api/health`, {
      signal: AbortSignal.timeout(800),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function sendNativeRequest(payload) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST, payload, (response) => {
        if (chrome.runtime.lastError) {
          resolve({
            ok: false,
            bridgeMissing: true,
            error: chrome.runtime.lastError.message || 'Tarayıcı köprüsü kurulu değil.',
          });
          return;
        }
        resolve(response || { ok: false, error: 'Köprüden yanıt alınamadı.' });
      });
    } catch (err) {
      resolve({ ok: false, bridgeMissing: true, error: err?.message || 'Köprü çağrısı başarısız.' });
    }
  });
}

async function startServerViaBridge(cfg) {
  if (await isServerAlive(cfg.serverUrl)) {
    return { ok: true, running: true, alreadyRunning: true };
  }
  return await sendNativeRequest({ action: 'start' });
}

async function stopServerNow(cfg) {
  if (await isServerAlive(cfg.serverUrl)) {
    try {
      await fetch(`${cfg.serverUrl}/api/shutdown`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Site-Sniffer-Control': '1',
        },
        signal: AbortSignal.timeout(1500),
      });
    } catch {
      // connection closes as server exits
    }
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 120));
      if (!(await isServerAlive(cfg.serverUrl))) {
        return { ok: true, running: false };
      }
    }
  }
  const bridgeRes = await sendNativeRequest({ action: 'stop' });
  if (bridgeRes.ok) return { ok: true, running: false };
  const stillUp = await isServerAlive(cfg.serverUrl);
  return { ok: !stillUp, running: stillUp, error: stillUp ? 'Sunucu durdurulamadı.' : undefined };
}

async function ensureServerRunning(cfg) {
  if (await isServerAlive(cfg.serverUrl)) {
    return { ok: true, running: true };
  }
  return await startServerViaBridge(cfg);
}

async function openOrFocusDashboard(serverUrl, { reloadIfReused = false } = {}) {
  const normalized = serverUrl.replace(/\/+$/, '');
  // Note: Chrome match patterns in chrome.tabs.query({ url }) forbid port numbers (:3456),
  // so query open tabs and filter by URL prefix directly.
  const allTabs = await chrome.tabs.query({});
  const existing = allTabs.find(
    (t) =>
      typeof t.url === 'string' &&
      (t.url === normalized || t.url.startsWith(`${normalized}/`) || t.url.startsWith(`${normalized}?`))
  );
  if (existing && existing.id !== undefined) {
    await chrome.tabs.update(existing.id, { active: true });
    if (existing.windowId !== undefined) {
      await chrome.windows.update(existing.windowId, { focused: true });
    }
    if (reloadIfReused) {
      await chrome.tabs.reload(existing.id);
    }
    return;
  }
  await chrome.tabs.create({ url: `${normalized}/` });
}

async function collectHeadersForUrl(targetUrl, refererUrl = '') {
  const cookieMap = new Map();
  const urlsToCheck = [targetUrl, refererUrl].filter((u) => u && /^https?:\/\//i.test(u));

  for (const u of urlsToCheck) {
    try {
      const list = await chrome.cookies.getAll({ url: u });
      for (const c of list) {
        const key = `${c.domain}|${c.path}|${c.name}`;
        if (!cookieMap.has(key)) {
          cookieMap.set(key, {
            domain: c.domain,
            path: c.path,
            secure: Boolean(c.secure),
            expirationDate: c.expirationDate || 0,
            name: c.name,
            value: c.value,
          });
        }
      }
    } catch {
      // ignore cookie access error on restricted schemes
    }
  }

  const cookies = [...cookieMap.values()];
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');

  return {
    referer: refererUrl && /^https?:\/\//i.test(refererUrl) ? refererUrl : undefined,
    userAgent: navigator.userAgent,
    cookie: cookieHeader || undefined,
    cookies,
  };
}

async function notifyUser(title, message) {
  try {
    await chrome.notifications.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title,
      message,
    });
  } catch {
    // ignore notification errors
  }
}

function getExtFromUrl(urlStr) {
  try {
    const pathname = new URL(urlStr).pathname.toLowerCase();
    const m = pathname.match(/(\.[a-z0-9]{2,8})$/);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

async function updateTabBadge(tabId, count) {
  if (tabId < 0) return;
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#6e6e6e' });
    await chrome.action.setBadgeText({ tabId, text: count > 0 ? String(Math.min(99, count)) : '' });
  } catch {
    // tab may have closed
  }
}

async function recordSniffedMedia(tabId, item) {
  if (tabId < 0) return;
  await withTabLock(tabId, async () => {
    const key = `tabMedia_${tabId}`;
    const stored = await chrome.storage.session.get(key);
    const list = Array.isArray(stored[key]) ? stored[key] : [];

    // Deduplicate by URL (ignoring minor query ordering if identical)
    if (list.some((x) => x.url === item.url)) return;

    const next = [item, ...list].slice(0, 30);
    await chrome.storage.session.set({ [key]: next });
    await updateTabBadge(tabId, next.length);
  });
}

async function clearTabMedia(tabId) {
  if (tabId < 0) return;
  await withTabLock(tabId, async () => {
    await chrome.storage.session.remove(`tabMedia_${tabId}`);
    await updateTabBadge(tabId, 0);
  });
}

async function openInStudio(url, { title = '', referer = '', forceEngine = 'auto' } = {}) {
  const cfg = await getConfig();
  const ready = await ensureServerRunning(cfg);
  if (!ready.ok) {
    await notifyUser(
      'Site Sniffer Başlatılamadı',
      'Klasördeki Start-Site-Sniffer.bat dosyasını bir kez çalıştırıp tarayıcı köprüsünü kurun.'
    );
    return { ok: false, error: ready.error || 'Site Sniffer sunucusu çalışmıyor.' };
  }

  const headers = await collectHeadersForUrl(url, referer);
  const res = await fetch(`${cfg.serverUrl}/api/handoff`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, title, headers, forceEngine }),
  });
  const data = await res.json();
  if (!res.ok) {
    await notifyUser('Aktarım Hatası', data.error || 'Bağlantı aktarılamadı.');
    return { ok: false, error: data.error };
  }

  await chrome.tabs.create({ url: data.studioUrl });
  return { ok: true };
}

async function sendDirectDownload(url, { filename = '', referer = '', engine = 'http', mode = 'video', resolution = '1080' } = {}) {
  const cfg = await getConfig();
  const ready = await ensureServerRunning(cfg);
  if (!ready.ok) {
    await notifyUser('Site Sniffer Kapalı', 'Site Sniffer motoru başlatılamadı.');
    return { ok: false, error: ready.error || 'Sunucuya bağlanılamadı.' };
  }

  const headers = await collectHeadersForUrl(url, referer);
  const endpoint = engine === 'http' ? `${cfg.serverUrl}/api/downloads/http` : `${cfg.serverUrl}/api/downloads`;
  const payload =
    engine === 'http'
      ? { url, customFilename: filename, connections: cfg.connections, headers }
      : {
          engine: 'media',
          url,
          title: filename,
          mode,
          resolution,
          container: 'mp4',
          audioFormat: 'mp3',
          audioBitrate: '320',
          embedThumbnail: true,
          embedMetadata: true,
          headers,
        };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    await notifyUser('İndirme Başlatılamadı', data.error || 'Hata oluştu.');
    return { ok: false, error: data.error };
  }

  await notifyUser('Site Sniffer İndiriyor', data.job?.filename || data.job?.title || 'İndirme kuyruğa eklendi.');
  return { ok: true, job: data.job };
}

// Install / Update context menus
chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: 'site-sniffer-download-link',
    title: 'Site Sniffer ile İndir (Çok Parçalı / Medya)',
    contexts: ['link', 'video', 'audio'],
  });
  chrome.contextMenus.create({
    id: 'site-sniffer-inspect-page',
    title: 'Bu Sayfayı Site Sniffer Stüdyosunda Aç',
    contexts: ['page', 'link', 'video', 'audio'],
  });
  chrome.contextMenus.create({
    id: 'site-sniffer-open-sidepanel',
    title: 'Site Sniffer Yan Panelini Aç',
    contexts: ['page', 'action'],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'site-sniffer-open-sidepanel') {
    if (tab?.windowId !== undefined && chrome.sidePanel?.open) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
    return;
  }

  const targetUrl = info.linkUrl || info.srcUrl || info.pageUrl || tab?.url;
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    await notifyUser('Geçersiz Bağlantı', 'Yalnızca HTTP/HTTPS bağlantıları indirilebilir.');
    return;
  }

  const referer = tab?.url || info.pageUrl || '';
  if (info.menuItemId === 'site-sniffer-inspect-page') {
    await openInStudio(targetUrl, { title: tab?.title || '', referer });
    return;
  }

  const ext = getExtFromUrl(targetUrl);
  const isDirectFile = INTERCEPT_EXTS.has(ext) && !targetUrl.includes('youtube.com') && !targetUrl.includes('youtu.be');
  if (isDirectFile) {
    await sendDirectDownload(targetUrl, { referer, engine: 'http' });
  } else {
    await openInStudio(targetUrl, { title: tab?.title || '', referer });
  }
});

// IDM-Style Automatic Browser Download Interception
chrome.downloads.onCreated.addListener(async (item) => {
  try {
    const cfg = await getConfig();
    if (!cfg.autoIntercept) return;

    const url = item.finalUrl || item.url;
    if (!url || !/^https?:\/\//i.test(url)) return;
    if (url.startsWith(cfg.serverUrl) || url.startsWith('http://127.0.0.1:3456') || url.startsWith('http://localhost:3456')) {
      return;
    }

    const ext = getExtFromUrl(item.filename || url);
    const sizeKnown = Number.isFinite(item.fileSize) && item.fileSize > 0;
    const isLargeEnough = !sizeKnown || item.fileSize >= cfg.minInterceptBytes;
    const isBinaryMime =
      item.mime &&
      !item.mime.startsWith('text/html') &&
      !item.mime.startsWith('image/svg');

    if (!INTERCEPT_EXTS.has(ext) && !(sizeKnown && item.fileSize >= 5 * 1024 * 1024 && isBinaryMime)) {
      return;
    }
    if (!isLargeEnough) return;

    const alive = await isServerAlive(cfg.serverUrl);
    if (!alive) return;

    // Hand off to local Multi-Segment HTTP Engine
    await chrome.downloads.cancel(item.id);
    await chrome.downloads.erase({ id: item.id });

    const baseName = item.filename ? item.filename.split(/[\\/]/).pop() : '';
    await sendDirectDownload(url, {
      filename: baseName,
      referer: item.referrer || '',
      engine: 'http',
    });
  } catch {
    // never block native downloads on unexpected errors
  }
});

// Live Media Stream Sniffer (HLS .m3u8, DASH .mpd, Direct MP4/WebM/MP3)
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return;
    if (details.statusCode < 200 || details.statusCode >= 300) return;
    const url = details.url;
    if (!url || !/^https?:\/\//i.test(url)) return;

    let host = '';
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return;
    }
    if (IGNORED_SNIFF_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return;

    const ext = getExtFromUrl(url);
    if (IGNORED_SNIFF_EXTS.includes(ext)) return;

    const headers = details.responseHeaders || [];
    const ctHeader = headers.find((h) => h.name.toLowerCase() === 'content-type')?.value || '';
    const clHeader = headers.find((h) => h.name.toLowerCase() === 'content-length')?.value || '';
    const contentType = ctHeader.split(';')[0].trim().toLowerCase();
    const sizeBytes = Number(clHeader) || null;

    let kind = null;
    if (
      ext === '.m3u8' ||
      contentType.includes('mpegurl') ||
      contentType === 'application/vnd.apple.mpegurl'
    ) {
      kind = 'HLS';
    } else if (ext === '.mpd' || contentType === 'application/dash+xml') {
      kind = 'DASH';
    } else if (
      contentType.startsWith('video/') ||
      ['.mp4', '.webm', '.mkv', '.mov'].includes(ext)
    ) {
      if (sizeBytes !== null && sizeBytes < 250_000) return;
      kind = ext ? ext.slice(1).toUpperCase() : 'VIDEO';
    } else if (
      contentType.startsWith('audio/') ||
      ['.mp3', '.m4a', '.flac', '.wav', '.opus'].includes(ext)
    ) {
      if (sizeBytes !== null && sizeBytes < 100_000) return;
      kind = ext ? ext.slice(1).toUpperCase() : 'AUDIO';
    }

    if (!kind) return;

    void (async () => {
      const cfg = await getConfig();
      if (!cfg.snifferEnabled) return;
      let tabTitle = '';
      let tabUrl = '';
      try {
        const tab = await chrome.tabs.get(details.tabId);
        tabTitle = tab.title || '';
        tabUrl = tab.url || '';
      } catch {
        // ignore
      }
      await recordSniffedMedia(details.tabId, {
        url,
        kind,
        contentType,
        sizeBytes,
        referer: tabUrl,
        title: tabTitle,
        detectedAt: Date.now(),
      });
    })();
  },
  { urls: ['http://*/*', 'https://*/*'] },
  ['responseHeaders']
);

chrome.tabs.onRemoved.addListener((tabId) => {
  void clearTabMedia(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    void clearTabMedia(tabId);
  }
});

// Message bridge for Popup UI
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === 'GET_POPUP_STATE') {
        const cfg = await getConfig();
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const tabId = tab?.id ?? -1;
        const key = `tabMedia_${tabId}`;
        const stored = tabId >= 0 ? await chrome.storage.session.get(key) : {};
        const sniffed = Array.isArray(stored[key]) ? stored[key] : [];

        let alive = false;
        let activeJobs = [];
        try {
          const res = await fetch(`${cfg.serverUrl}/api/downloads`, { signal: AbortSignal.timeout(1000) });
          if (res.ok) {
            alive = true;
            const data = await res.json();
            activeJobs = (data.jobs || []).slice(0, 4);
          }
        } catch {
          alive = false;
        }

        const bridgePing = await sendNativeRequest({ action: 'ping' });

        sendResponse({
          ok: true,
          config: cfg,
          alive,
          bridgeAvailable: Boolean(bridgePing.ok),
          tab: tab ? { id: tab.id, url: tab.url || '', title: tab.title || '' } : null,
          sniffed,
          activeJobs,
        });
      } else if (msg.type === 'START_SERVER') {
        const cfg = await getConfig();
        const res = await startServerViaBridge(cfg);
        sendResponse(res);
      } else if (msg.type === 'STOP_SERVER') {
        const cfg = await getConfig();
        const res = await stopServerNow(cfg);
        sendResponse(res);
      } else if (msg.type === 'OPEN_DASHBOARD') {
        const cfg = await getConfig();
        const wasRunning = await isServerAlive(cfg.serverUrl);
        const ready = wasRunning ? { ok: true } : await startServerViaBridge(cfg);
        if (!ready.ok) {
          sendResponse(ready);
          return;
        }
        await openOrFocusDashboard(cfg.serverUrl, { reloadIfReused: !wasRunning });
        sendResponse({ ok: true });
      } else if (msg.type === 'SAVE_CONFIG') {
        const prev = await getConfig();
        const next = { ...prev, ...(msg.patch || {}) };
        await chrome.storage.local.set({ config: next });
        sendResponse({ ok: true, config: next });
      } else if (msg.type === 'OPEN_IN_STUDIO') {
        const res = await openInStudio(msg.url, {
          title: msg.title || '',
          referer: msg.referer || '',
          forceEngine: msg.forceEngine || 'auto',
        });
        sendResponse(res);
      } else if (msg.type === 'QUICK_DOWNLOAD') {
        const res = await sendDirectDownload(msg.url, {
          filename: msg.filename || '',
          referer: msg.referer || '',
          engine: msg.engine || 'media',
          mode: msg.mode || 'video',
          resolution: msg.resolution || '1080',
        });
        sendResponse(res);
      } else if (msg.type === 'CLEAR_SNIFFED') {
        if (typeof msg.tabId === 'number') await clearTabMedia(msg.tabId);
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, error: 'Bilinmeyen komut.' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true;
});
