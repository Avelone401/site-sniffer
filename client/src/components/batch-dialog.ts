import { startBatchDownload } from '../api';
import type { DownloadJob, UserPreferences } from '../types';
import { announcePolite } from '../validation-a11y';

export function initBatchDialog(
  getPrefs: () => UserPreferences,
  onJobsCreated: (jobs: DownloadJob[]) => void
): void {
  const dialog = document.getElementById('batch-dialog') as HTMLDialogElement;
  const openBtn = document.getElementById('open-batch-btn') as HTMLButtonElement;
  const form = document.getElementById('batch-form') as HTMLFormElement;
  const textarea = document.getElementById('batch-urls-input') as HTMLTextAreaElement;
  const engineSelect = document.getElementById('batch-engine-select') as HTMLSelectElement;
  const qualitySelect = document.getElementById('batch-quality-select') as HTMLSelectElement;
  const submitBtn = document.getElementById('batch-submit-btn') as HTMLButtonElement;
  const errBox = document.getElementById('batch-error') as HTMLElement;

  openBtn.addEventListener('click', () => {
    errBox.hidden = true;
    errBox.textContent = '';
    dialog.showModal();
    textarea.focus();
  });

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog || (e.target as HTMLElement).closest('[data-close-dialog]')) {
      dialog.close();
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const urls = textarea.value
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /^https?:\/\//i.test(l));

    if (urls.length === 0) {
      errBox.textContent = 'Geçerli en az bir http:// veya https:// bağlantısı girin.';
      errBox.hidden = false;
      return;
    }

    errBox.hidden = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Ekleniyor…';

    try {
      const q = qualitySelect.value;
      const isAudio = q === 'audio_mp3';
      const res = await startBatchDownload({
        urls,
        engine: engineSelect.value,
        mode: isAudio ? 'audio' : 'video',
        resolution: isAudio ? 'best' : q,
        container: 'mp4',
        audioFormat: 'mp3',
        audioBitrate: '320',
        cookiesFromBrowser: getPrefs().cookiesFromBrowser,
      });

      if (res.jobs.length > 0) {
        onJobsCreated(res.jobs);
        announcePolite(`${res.jobs.length} bağlantı indirme kuyruğuna eklendi.`);
      }

      if (res.errors.length > 0 && res.jobs.length === 0) {
        errBox.textContent = res.errors[0].error;
        errBox.hidden = false;
      } else {
        textarea.value = '';
        dialog.close();
      }
    } catch (err) {
      errBox.textContent = (err as Error).message;
      errBox.hidden = false;
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Hepsini Kuyruğa Ekle';
    }
  });
}
