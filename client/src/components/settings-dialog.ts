import {
  escapeHtml,
  fetchHealth,
  fetchServerSettings,
  saveServerSettings,
  triggerYtDlpUpdate,
} from '../api';
import type { CookiesBrowser, HealthResponse, ServerSettings, UserPreferences } from '../types';
import { announcePolite } from '../validation-a11y';

const PREFS_KEY = 'studio-idm-prefs-v2';

export function loadPreferences(): UserPreferences {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return {
      cookiesFromBrowser: parsed.cookiesFromBrowser || 'none',
      autoSaveToBrowser: Boolean(parsed.autoSaveToBrowser),
    };
  } catch {
    return { cookiesFromBrowser: 'none', autoSaveToBrowser: false };
  }
}

function savePreferences(prefs: UserPreferences): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

export interface SettingsController {
  getPreferences: () => UserPreferences;
  getServerSettings: () => ServerSettings;
  open: () => void;
  refreshHealth: (force?: boolean) => Promise<HealthResponse | null>;
}

export function initSettingsDialog(): SettingsController {
  const dialog = document.getElementById('settings-dialog') as HTMLDialogElement;
  const extDialog = document.getElementById('extension-dialog') as HTMLDialogElement;
  const openBtn = document.getElementById('open-settings-btn') as HTMLButtonElement;
  const openExtBtn = document.getElementById('open-ext-btn') as HTMLButtonElement;
  const healthPill = document.getElementById('health-pill') as HTMLButtonElement;
  const healthPillText = document.getElementById('health-pill-text') as HTMLElement;

  const cookiesSelect = document.getElementById('cookies-select') as HTMLSelectElement;
  const autoSaveToggle = document.getElementById('auto-save-toggle') as HTMLInputElement;
  const diagWrap = document.getElementById('diag-table-wrap') as HTMLElement;
  const updateOutput = document.getElementById('diag-update-output') as HTMLElement;
  const refreshBtn = document.getElementById('refresh-health-btn') as HTMLButtonElement;
  const updateBtn = document.getElementById('update-ytdlp-btn') as HTMLButtonElement;

  const serverForm = document.getElementById('server-settings-form') as HTMLFormElement;
  const saveDirInput = document.getElementById('save-dir-input') as HTMLInputElement;
  const categorizeToggle = document.getElementById('categorize-toggle') as HTMLInputElement;
  const defaultConnsSelect = document.getElementById('default-conns-select') as HTMLSelectElement;
  const maxConcurrentSelect = document.getElementById('max-concurrent-select') as HTMLSelectElement;
  const speedLimitSelect = document.getElementById('speed-limit-select') as HTMLSelectElement;
  const serverMsg = document.getElementById('server-settings-msg') as HTMLElement;

  const extPathCode = document.getElementById('ext-path-code') as HTMLElement;
  const copyExtPathBtn = document.getElementById('copy-ext-path-btn') as HTMLButtonElement;

  let prefs = loadPreferences();
  let serverSettings: ServerSettings = {
    saveDir: '',
    categorizeByType: true,
    defaultConnections: 8,
    maxConcurrent: 3,
    speedLimitKbps: 0,
    hlsFragmentThreads: 8,
  };

  cookiesSelect.value = prefs.cookiesFromBrowser;
  autoSaveToggle.checked = prefs.autoSaveToBrowser;

  const syncServerForm = (s: ServerSettings) => {
    serverSettings = s;
    saveDirInput.value = s.saveDir;
    categorizeToggle.checked = s.categorizeByType;
    defaultConnsSelect.value = String(s.defaultConnections);
    maxConcurrentSelect.value = String(s.maxConcurrent);
    speedLimitSelect.value = String(s.speedLimitKbps);
  };

  const loadServerConfig = async () => {
    try {
      const res = await fetchServerSettings();
      syncServerForm(res.settings);
      if (extPathCode && res.extensionDir) {
        extPathCode.textContent = res.extensionDir;
      }
    } catch {
      // non-fatal
    }
  };

  const renderHealth = (health: HealthResponse) => {
    healthPill.dataset.state = health.ready ? 'ready' : 'error';
    healthPillText.textContent = health.ready ? 'Motor Hazır' : 'Araç Eksik';
    if (extPathCode && health.extensionDir) {
      extPathCode.textContent = health.extensionDir;
    }

    const rows = [
      ...(health.httpEngine ? [{ label: 'HTTP Çok Parçalı', item: health.httpEngine }] : []),
      { label: 'yt-dlp (1800+ Site)', item: health.ytdlp },
      { label: 'FFmpeg', item: health.ffmpeg },
      { label: 'FFprobe', item: health.ffprobe },
      { label: 'Node.js Runtime', item: health.node },
    ];

    diagWrap.innerHTML = `
      <div class="table-scroll">
        <table class="data-table">
          <caption>Yerel indirme ve medya işleme motorları</caption>
          <thead>
            <tr>
              <th scope="col">Motor</th>
              <th scope="col">Durum</th>
              <th scope="col">Sürüm</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                ({ label, item }) => `
              <tr>
                <td><strong>${escapeHtml(label)}</strong></td>
                <td><span class="tag ${item.ok ? 'tag-success' : 'tag-danger'}">${item.ok ? 'Hazır' : 'Eksik'}</span></td>
                <td class="mono">${escapeHtml(item.version ? item.version.slice(0, 44) : item.error || 'Bulunamadı')}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  };

  const refreshHealth = async (force = false): Promise<HealthResponse | null> => {
    try {
      const health = await fetchHealth(force);
      renderHealth(health);
      return health;
    } catch (err) {
      healthPill.dataset.state = 'error';
      healthPillText.textContent = 'Sunucu Hatası';
      diagWrap.innerHTML = `<div class="job-error">${escapeHtml((err as Error).message)}</div>`;
      return null;
    }
  };

  const open = () => {
    dialog.showModal();
    void loadServerConfig();
    void refreshHealth(false);
  };

  openBtn.addEventListener('click', open);
  healthPill.addEventListener('click', open);
  openExtBtn.addEventListener('click', () => {
    extDialog.showModal();
    void loadServerConfig();
  });

  for (const dlg of [dialog, extDialog]) {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg || (e.target as HTMLElement).closest('[data-close-dialog]')) {
        dlg.close();
      }
    });
  }

  copyExtPathBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(extPathCode.textContent || '');
      copyExtPathBtn.textContent = 'Kopyalandı';
      window.setTimeout(() => {
        copyExtPathBtn.textContent = 'Yolu Kopyala';
      }, 1600);
    } catch {
      // ignore
    }
  });

  serverForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    serverMsg.textContent = 'Kaydediliyor…';
    try {
      const res = await saveServerSettings({
        saveDir: saveDirInput.value.trim(),
        categorizeByType: categorizeToggle.checked,
        defaultConnections: Number(defaultConnsSelect.value),
        maxConcurrent: Number(maxConcurrentSelect.value),
        speedLimitKbps: Number(speedLimitSelect.value),
      });
      syncServerForm(res.settings);
      serverMsg.textContent = 'Kaydedildi.';
      announcePolite('IDM motor ayarları kaydedildi.');
    } catch (err) {
      serverMsg.textContent = (err as Error).message;
    }
  });

  cookiesSelect.addEventListener('change', () => {
    prefs = { ...prefs, cookiesFromBrowser: cookiesSelect.value as CookiesBrowser };
    savePreferences(prefs);
    announcePolite('Tarayıcı çerez ayarı kaydedildi.');
  });

  autoSaveToggle.addEventListener('change', () => {
    prefs = { ...prefs, autoSaveToBrowser: autoSaveToggle.checked };
    savePreferences(prefs);
  });

  refreshBtn.addEventListener('click', () => {
    refreshBtn.disabled = true;
    void refreshHealth(true).finally(() => {
      refreshBtn.disabled = false;
    });
  });

  updateBtn.addEventListener('click', async () => {
    updateBtn.disabled = true;
    updateBtn.textContent = 'Güncelleniyor…';
    updateOutput.hidden = false;
    updateOutput.textContent = 'yt-dlp en son sürüm kontrol ediliyor…';
    try {
      const res = await triggerYtDlpUpdate();
      renderHealth(res.status);
      updateOutput.textContent = res.output || 'yt-dlp güncel.';
      announcePolite('yt-dlp güncelleme kontrolü tamamlandı.');
    } catch (err) {
      updateOutput.textContent = (err as Error).message;
    } finally {
      updateBtn.disabled = false;
      updateBtn.textContent = 'yt-dlp Güncelle';
    }
  });

  void loadServerConfig();
  void refreshHealth(false);

  return {
    getPreferences: () => ({ ...prefs }),
    getServerSettings: () => ({ ...serverSettings }),
    open,
    refreshHealth,
  };
}
