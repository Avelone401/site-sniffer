const STORAGE_KEY = 'ave-color-scheme';
type ThemePref = 'classic' | 'dark' | 'system';

function getStoredTheme(): ThemePref {
  try {
    const val = localStorage.getItem(STORAGE_KEY);
    if (val === 'dark') return 'dark';
    if (val === 'light dark') return 'system';
  } catch {
    // ignore storage restrictions
  }
  return 'classic';
}

function applyThemeToMeta(pref: ThemePref): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!meta) return;
  if (pref === 'dark') meta.content = 'dark';
  else if (pref === 'system') meta.content = 'light dark';
  else meta.content = 'light';
}

export function initThemeControls(): void {
  const selector = document.getElementById('theme-selector');
  const systemLabel = document.getElementById('theme-system-label');
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

  const updateSystemLabel = () => {
    if (!systemLabel) return;
    const osState = darkQuery.matches ? 'Koyu' : 'Klasik';
    systemLabel.textContent = `Sistem (${osState})`;
  };

  const syncRadios = (pref: ThemePref) => {
    const radios = selector?.querySelectorAll<HTMLInputElement>('input[name="theme-pref"]');
    radios?.forEach((r) => {
      r.checked = r.value === pref;
    });
  };

  const initial = getStoredTheme();
  applyThemeToMeta(initial);
  syncRadios(initial);
  updateSystemLabel();

  darkQuery.addEventListener('change', updateSystemLabel);

  selector?.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement | null;
    if (!target || target.name !== 'theme-pref') return;
    const next = target.value as ThemePref;
    try {
      if (next === 'classic') {
        localStorage.removeItem(STORAGE_KEY);
      } else if (next === 'dark') {
        localStorage.setItem(STORAGE_KEY, 'dark');
      } else {
        localStorage.setItem(STORAGE_KEY, 'light dark');
      }
    } catch {
      // still apply even when persistence fails
    }
    applyThemeToMeta(next);
  });

  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    const synced = getStoredTheme();
    applyThemeToMeta(synced);
    syncRadios(synced);
  });
}
