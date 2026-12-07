function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 ? 0 : 1)} ${units[i]}`;
}

function sendMsg(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      resolve(response || { ok: false });
    });
  });
}

async function initPopup() {
  const serverBadge = document.getElementById('server-badge');
  const offlineBanner = document.getElementById('offline-banner');
  const autoToggle = document.getElementById('auto-intercept-toggle');
  const snifferToggle = document.getElementById('sniffer-toggle');
  const pageSection = document.getElementById('page-section');
  const pageTitleEl = document.getElementById('page-title');
  const inspectTabBtn = document.getElementById('inspect-tab-btn');
  const quickMp4Btn = document.getElementById('quick-mp4-btn');
  const quickMp3Btn = document.getElementById('quick-mp3-btn');
  const sniffCountEl = document.getElementById('sniff-count');
  const clearSniffBtn = document.getElementById('clear-sniff-btn');
  const sniffList = document.getElementById('sniff-list');
  const sniffEmpty = document.getElementById('sniff-empty');
  const jobsSection = document.getElementById('jobs-section');
  const jobsList = document.getElementById('jobs-list');
  const openDashBtn = document.getElementById('open-dashboard-btn');

  const state = await sendMsg({ type: 'GET_POPUP_STATE' });
  if (!state.ok) return;

  const { config, alive, tab, sniffed, activeJobs } = state;

  serverBadge.textContent = alive ? 'Bağlı' : 'Sunucu Kapalı';
  serverBadge.className = `badge ${alive ? 'badge-ok' : 'badge-err'}`;
  offlineBanner.hidden = alive;

  autoToggle.checked = Boolean(config.autoIntercept);
  snifferToggle.checked = Boolean(config.snifferEnabled);

  autoToggle.addEventListener('change', async () => {
    await sendMsg({ type: 'SAVE_CONFIG', patch: { autoIntercept: autoToggle.checked } });
  });

  snifferToggle.addEventListener('change', async () => {
    await sendMsg({ type: 'SAVE_CONFIG', patch: { snifferEnabled: snifferToggle.checked } });
  });

  if (tab && /^https?:\/\//i.test(tab.url) && !tab.url.startsWith(config.serverUrl)) {
    pageSection.hidden = false;
    pageTitleEl.textContent = tab.title || tab.url;

    inspectTabBtn.addEventListener('click', async () => {
      inspectTabBtn.disabled = true;
      await sendMsg({ type: 'OPEN_IN_STUDIO', url: tab.url, title: tab.title, referer: tab.url });
      window.close();
    });

    quickMp4Btn.addEventListener('click', async () => {
      quickMp4Btn.disabled = true;
      await sendMsg({
        type: 'QUICK_DOWNLOAD',
        url: tab.url,
        filename: tab.title,
        referer: tab.url,
        engine: 'media',
        mode: 'video',
        resolution: '1080',
      });
      window.close();
    });

    quickMp3Btn.addEventListener('click', async () => {
      quickMp3Btn.disabled = true;
      await sendMsg({
        type: 'QUICK_DOWNLOAD',
        url: tab.url,
        filename: tab.title,
        referer: tab.url,
        engine: 'media',
        mode: 'audio',
      });
      window.close();
    });
  }

  const renderSniffed = (items) => {
    sniffCountEl.textContent = String(items.length);
    sniffEmpty.hidden = items.length > 0;
    clearSniffBtn.hidden = items.length === 0;
    sniffList.innerHTML = items
      .map((item, idx) => {
        const size = item.sizeBytes ? formatBytes(item.sizeBytes) : '';
        const isManifest = item.kind === 'HLS' || item.kind === 'DASH';
        return `
          <li class="stream-item">
            <div class="stream-top">
              <span class="badge">${escapeHtml(item.kind)}${size ? ` · ${escapeHtml(size)}` : ''}</span>
              <div class="btn-row">
                <button type="button" class="btn btn-primary" data-stream-action="studio" data-idx="${idx}">Stüdyo</button>
                <button type="button" class="btn btn-secondary" data-stream-action="${isManifest ? 'media' : 'http'}" data-idx="${idx}">İndir</button>
              </div>
            </div>
            <div class="stream-url" title="${escapeHtml(item.url)}">${escapeHtml(item.url)}</div>
          </li>`;
      })
      .join('');
  };

  renderSniffed(sniffed);

  sniffList.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-stream-action]');
    if (!btn) return;
    const item = sniffed[Number(btn.dataset.idx)];
    if (!item) return;
    btn.disabled = true;
    const action = btn.dataset.streamAction;

    if (action === 'studio') {
      await sendMsg({
        type: 'OPEN_IN_STUDIO',
        url: item.url,
        title: item.title || '',
        referer: item.referer || tab?.url || '',
        forceEngine: item.kind === 'HLS' || item.kind === 'DASH' ? 'media' : 'auto',
      });
    } else {
      await sendMsg({
        type: 'QUICK_DOWNLOAD',
        url: item.url,
        filename: item.title || '',
        referer: item.referer || tab?.url || '',
        engine: action === 'http' ? 'http' : 'media',
        mode: 'video',
        resolution: 'best',
      });
    }
    window.close();
  });

  clearSniffBtn.addEventListener('click', async () => {
    if (tab?.id >= 0) {
      await sendMsg({ type: 'CLEAR_SNIFFED', tabId: tab.id });
      renderSniffed([]);
    }
  });

  if (activeJobs.length > 0) {
    jobsSection.hidden = false;
    jobsList.innerHTML = activeJobs
      .map(
        (j) => `
      <li class="stream-item">
        <div class="stream-top">
          <span class="page-name" style="flex:1">${escapeHtml(j.filename || j.title)}</span>
          <span class="badge">${Math.round(j.percent || 0)}%</span>
        </div>
        <div class="stream-url">${escapeHtml(j.phase)}${j.speed ? ` · ${escapeHtml(j.speed)}` : ''}</div>
      </li>`
      )
      .join('');
  }

  openDashBtn.addEventListener('click', async () => {
    await chrome.tabs.create({ url: config.serverUrl });
    window.close();
  });
}

void initPopup();
