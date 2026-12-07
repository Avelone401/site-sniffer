let politeTimer: number | undefined;

export function announcePolite(message: string): void {
  const el = document.getElementById('sr-polite');
  if (!el) return;
  window.clearTimeout(politeTimer);
  el.textContent = '';
  politeTimer = window.setTimeout(() => {
    el.textContent = message;
  }, 150);
}

export function announceAssertive(message: string): void {
  const el = document.getElementById('sr-assertive');
  if (!el) return;
  el.textContent = '';
  window.setTimeout(() => {
    el.textContent = message;
  }, 50);
}

export function wireDialogDismiss(...dialogs: HTMLDialogElement[]): void {
  for (const dlg of dialogs) {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg || (e.target as HTMLElement).closest('[data-close-dialog]')) {
        dlg.close();
      }
    });
  }
}

export function initAccessibleValidation(): void {
  const flagged = new WeakSet<Element>();
  const supportsUserInvalid = typeof CSS !== 'undefined' && CSS.supports('selector(:user-invalid)');

  const linkError = (el: HTMLElement, shown: boolean) => {
    const errorId = el.dataset.error;
    if (!errorId) return;
    const ids = (el.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
    else el.removeAttribute('aria-describedby');
  };

  const syncAria = (target: EventTarget | null) => {
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement)) {
      return;
    }
    const invalid = supportsUserInvalid
      ? target.matches(':user-invalid')
      : target.classList.contains('user-invalid-fallback');

    if (invalid) {
      target.setAttribute('aria-invalid', 'true');
      linkError(target, true);
      flagged.add(target);
    } else if (flagged.has(target) || target.getAttribute('aria-invalid') !== 'true') {
      target.setAttribute('aria-invalid', 'false');
      linkError(target, false);
      flagged.delete(target);
    }
  };

  document.querySelectorAll('input, select, textarea').forEach((el) => {
    if (!el.hasAttribute('aria-invalid')) {
      el.setAttribute('aria-invalid', 'false');
    }
  });

  document.addEventListener('blur', (e) => syncAria(e.target), true);
  document.addEventListener('input', (e) => syncAria(e.target), true);
  document.addEventListener('change', (e) => syncAria(e.target), true);
  document.addEventListener('invalid', (e) => syncAria(e.target), true);
}
