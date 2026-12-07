const SERVER_URL = 'http://127.0.0.1:3456';

function sendMsg(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(payload, (response) => {
      resolve(response || { ok: false });
    });
  });
}

async function initSidePanel() {
  const statusBadge = document.getElementById('sp-status');
  const powerBtn = document.getElementById('sp-power-btn');
  const tabBtn = document.getElementById('sp-tab-btn');
  const stateBox = document.getElementById('sp-state-box');
  const stateTitle = document.getElementById('sp-state-title');
  const stateDesc = document.getElementById('sp-state-desc');
  const startBigBtn = document.getElementById('sp-start-big-btn');
  const frame = document.getElementById('sp-frame');

  let running = false;

  const showRunning = () => {
    running = true;
    statusBadge.textContent = 'Açık';
    statusBadge.className = 'sp-badge sp-badge-ok';
    powerBtn.textContent = 'Kapat';
    powerBtn.className = 'sp-btn sp-btn-danger';
    powerBtn.disabled = false;
    stateBox.hidden = true;
    if (!frame.src || !frame.src.startsWith(SERVER_URL)) {
      frame.src = `${SERVER_URL}/?embed=sidepanel`;
    }
    frame.hidden = false;
  };

  const showStopped = (message = 'Motor kapalıyken arka planda hiç kaynak tüketmez.') => {
    running = false;
    statusBadge.textContent = 'Kapalı';
    statusBadge.className = 'sp-badge sp-badge-err';
    powerBtn.textContent = 'Başlat';
    powerBtn.className = 'sp-btn sp-btn-primary';
    powerBtn.disabled = false;
    frame.hidden = true;
    frame.removeAttribute('src');
    stateTitle.textContent = 'Site Sniffer Kapalı';
    stateDesc.textContent = message;
    startBigBtn.hidden = false;
    startBigBtn.disabled = false;
    stateBox.hidden = false;
  };

  const startEngine = async () => {
    statusBadge.textContent = 'Başlatılıyor…';
    statusBadge.className = 'sp-badge sp-badge-warn';
    powerBtn.disabled = true;
    startBigBtn.disabled = true;
    stateTitle.textContent = 'Site Sniffer başlatılıyor…';
    stateDesc.textContent = 'Arka plan motoru konsolsuz olarak açılıyor…';
    stateBox.hidden = false;
    frame.hidden = true;

    const res = await sendMsg({ type: 'START_SERVER' });
    if (res.ok) {
      showRunning();
    } else {
      const msg = res.bridgeMissing
        ? 'Tarayıcıdan otomatik başlatma için klasördeki Start-Site-Sniffer.bat dosyasını bir kez çalıştırın.'
        : res.error || 'Motor başlatılamadı.';
      showStopped(msg);
    }
  };

  const stopEngine = async () => {
    statusBadge.textContent = 'Kapatılıyor…';
    statusBadge.className = 'sp-badge sp-badge-warn';
    powerBtn.disabled = true;
    await sendMsg({ type: 'STOP_SERVER' });
    showStopped();
  };

  // Listen if user clicked "Kapat" inside the embedded Site Sniffer web UI
  window.addEventListener('message', (event) => {
    if (event.origin === SERVER_URL && event.data?.type === 'SITE_SNIFFER_STOPPED') {
      showStopped();
    }
  });

  powerBtn.addEventListener('click', () => {
    if (running) {
      void stopEngine();
    } else {
      void startEngine();
    }
  });

  startBigBtn.addEventListener('click', () => {
    void startEngine();
  });

  tabBtn.addEventListener('click', async () => {
    tabBtn.disabled = true;
    const res = await sendMsg({ type: 'OPEN_DASHBOARD' });
    tabBtn.disabled = false;
    if (!res.ok) {
      showStopped(res.error || 'Tam sekme açılamadı.');
    }
  });

  // Auto-start silently when side panel opens
  await startEngine();
}

void initSidePanel();
