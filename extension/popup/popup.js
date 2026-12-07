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
  const powerTitle = document.getElementById('power-title');
  const powerDesc = document.getElementById('power-desc');
  const powerToggleBtn = document.getElementById('power-toggle-btn');
  const powerError = document.getElementById('power-error');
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
  const openSidePanelBtn = document.getElementById('open-sidepanel-btn');
  const openDashBtn = document.getElementById('open-dashboard-btn');

  // Cache current window ID before click so chrome.sidePanel.open runs synchronously in user gesture
  let currentWindowId = undefined;
  try {
    const win = await chrome.windows.getCurrent();
    currentWindowId = win.id;
  } catch {
    // ignore
  }

  let isAlive = false;
  let hasBridge = false;
  let currentConfig = { serverUrl: 'http://127.0.0.1:3456' };
  let activeTab = null;
  let currentSniffed = [];

  const renderPowerState = () => {
    serverBadge.textContent = isAlive ? 'Çalışıyor' : 'Kapalı';
    serverBadge.className = `badge ${isAlive ? 'badge-ok' : 'badge-err'}`;
    powerTitle.textContent = isAlive ? 'Site Sniffer Açık' : 'Site Sniffer Kapalı';

    if (isAlive) {
      powerDesc.textContent = 'Arka planda konsolsuz çalışıyor';
      powerToggleBtn.textContent = 'Kapat';
      powerToggleBtn.className = 'btn btn-danger';
      powerToggleBtn.disabled = false;
      powerError.hidden = true;
    } else if (hasBridge) {
      powerDesc.textContent = 'Tek tıkla sessizce başlatabilirsiniz';
      powerToggleBtn.textContent = 'Başlat';
      powerToggleBtn.className = 'btn btn-primary';
      powerToggleBtn.disabled = false;
      powerError.hidden = true;
    } else {
      powerDesc.textContent = 'İlk kurulum gerekli';
      powerToggleBtn.textContent = 'Başlat';
      powerToggleBtn.className = 'btn btn-primary';
      powerToggleBtn.disabled = false;
      powerError.textContent =
        'Tarayıcıdan başlatma köprüsü henüz kurulmamış. Klasördeki Start-Site-Sniffer.bat dosyasını bir kez çalıştırın.';
      powerError.hidden = false;
    }
  };

  const renderJobs = (activeJobs) => {
    if (activeJobs.length > 0) {
      jobsSection.hidden = false;
      jobsList.innerHTML = activeJobs
        .map(
          (j) => `
        <li class="stream-item">
          <div class="stream-top">
            <span class="page-name">${escapeHtml(j.filename || j.title)}</span>
            <span class="badge">${Math.round(j.percent || 0)}%</span>
          </div>
          <div class="stream-url">${escapeHtml(j.phase)}${j.speed ? ` · ${escapeHtml(j.speed)}` : ''}</div>
        </li>`
        )
        .join('');
    } else {
      jobsSection.hidden = true;
    }
  };

  const renderSniffed = (items) => {
    currentSniffed = items;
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

  const refreshState = async () => {
    const state = await sendMsg({ type: 'GET_POPUP_STATE' });
    if (!state.ok) return;
    currentConfig = state.config;
    isAlive = Boolean(state.alive);
    hasBridge = Boolean(state.bridgeAvailable);
    activeTab = state.tab;

    renderPowerState();
    autoToggle.checked = Boolean(currentConfig.autoIntercept);
    snifferToggle.checked = Boolean(currentConfig.snifferEnabled);
    renderSniffed(state.sniffed || []);
    renderJobs(state.activeJobs || []);

    if (activeTab && /^https?:\/\//i.test(activeTab.url) && !activeTab.url.startsWith(currentConfig.serverUrl)) {
      pageSection.hidden = false;
      pageTitleEl.textContent = activeTab.title || activeTab.url;
    } else {
      pageSection.hidden = true;
    }
  };

  await refreshState();

  powerToggleBtn.addEventListener('click', async () => {
    powerError.hidden = true;
    powerToggleBtn.disabled = true;

    if (isAlive) {
      powerToggleBtn.textContent = 'Kapatılıyor…';
      serverBadge.textContent = 'Kapatılıyor…';
      serverBadge.className = 'badge badge-warn';
      const res = await sendMsg({ type: 'STOP_SERVER' });
      if (!res.ok) {
        powerError.textContent = res.error || 'Motor kapatılamadı.';
        powerError.hidden = false;
      }
    } else {
      powerToggleBtn.textContent = 'Başlatılıyor…';
      serverBadge.textContent = 'Başlatılıyor…';
      serverBadge.className = 'badge badge-warn';
      const res = await sendMsg({ type: 'START_SERVER' });
      if (!res.ok) {
        powerError.textContent =
          res.bridgeMissing
            ? 'Tarayıcı köprüsü kurulu değil. Klasördeki Start-Site-Sniffer.bat dosyasını bir kez çalıştırın.'
            : res.error || 'Motor başlatılamadı.';
        powerError.hidden = false;
      }
    }
    await refreshState();
  });

  autoToggle.addEventListener('change', async () => {
    await sendMsg({ type: 'SAVE_CONFIG', patch: { autoIntercept: autoToggle.checked } });
  });

  snifferToggle.addEventListener('change', async () => {
    await sendMsg({ type: 'SAVE_CONFIG', patch: { snifferEnabled: snifferToggle.checked } });
  });

  inspectTabBtn.addEventListener('click', async () => {
    if (!activeTab) return;
    inspectTabBtn.disabled = true;
    await sendMsg({ type: 'OPEN_IN_STUDIO', url: activeTab.url, title: activeTab.title, referer: activeTab.url });
    window.close();
  });

  quickMp4Btn.addEventListener('click', async () => {
    if (!activeTab) return;
    quickMp4Btn.disabled = true;
    await sendMsg({
      type: 'QUICK_DOWNLOAD',
      url: activeTab.url,
      filename: activeTab.title,
      referer: activeTab.url,
      engine: 'media',
      mode: 'video',
      resolution: '1080',
    });
    window.close();
  });

  quickMp3Btn.addEventListener('click', async () => {
    if (!activeTab) return;
    quickMp3Btn.disabled = true;
    await sendMsg({
      type: 'QUICK_DOWNLOAD',
      url: activeTab.url,
      filename: activeTab.title,
      referer: activeTab.url,
      engine: 'media',
      mode: 'audio',
    });
    window.close();
  });

  sniffList.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-stream-action]');
    if (!btn) return;
    const item = currentSniffed[Number(btn.dataset.idx)];
    if (!item) return;
    btn.disabled = true;
    const action = btn.dataset.streamAction;

    if (action === 'studio') {
      await sendMsg({
        type: 'OPEN_IN_STUDIO',
        url: item.url,
        title: item.title || '',
        referer: item.referer || activeTab?.url || '',
        forceEngine: item.kind === 'HLS' || item.kind === 'DASH' ? 'media' : 'auto',
      });
    } else {
      await sendMsg({
        type: 'QUICK_DOWNLOAD',
        url: item.url,
        filename: item.title || '',
        referer: item.referer || activeTab?.url || '',
        engine: action === 'http' ? 'http' : 'media',
        mode: 'video',
        resolution: 'best',
      });
    }
    window.close();
  });

  clearSniffBtn.addEventListener('click', async () => {
    if (activeTab?.id >= 0) {
      await sendMsg({ type: 'CLEAR_SNIFFED', tabId: activeTab.id });
      renderSniffed([]);
    }
  });

  if (!chrome.sidePanel?.open) {
    openSidePanelBtn.hidden = true;
  }

  openSidePanelBtn.addEventListener('click', () => {
    if (chrome.sidePanel?.open && currentWindowId !== undefined) {
      void chrome.sidePanel.open({ windowId: currentWindowId }).then(() => window.close());
    }
  });

  openDashBtn.addEventListener('click', async () => {
    openDashBtn.disabled = true;
    openDashBtn.textContent = isAlive ? 'Açılıyor…' : 'Başlatılıyor…';
    const res = await sendMsg({ type: 'OPEN_DASHBOARD' });
    if (!res.ok) {
      openDashBtn.disabled = false;
      openDashBtn.textContent = 'Tam Sekmede Aç';
      powerError.textContent =
        res.bridgeMissing
          ? 'Tarayıcı köprüsü kurulu değil. Klasördeki Start-Site-Sniffer.bat dosyasını bir kez çalıştırın.'
          : res.error || 'Panel açılamadı.';
      powerError.hidden = false;
      return;
    }
    window.close();
  });
}

void initPopup();
