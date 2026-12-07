const AUDIO_ODDS = 1_000;
const AUDIO_VOLUME = 0.5;
const AUDIO_SRC = '/assets/rare.mp3';

const IMAGE_MIN_DELAY_MS = 20_000;
const IMAGE_MAX_DELAY_MS = 55_000;
const RARE_IMAGES = Array.from(
  { length: 11 },
  (_, i) => `/assets/rare-img/${String(i + 1).padStart(2, '0')}.jpg`
);
let lastImageIdx = -1;

function randomInt(maxExclusive: number): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive;
    let value: number;
    do {
      crypto.getRandomValues(buf);
      value = buf[0];
    } while (value >= limit);
    return value % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

function rollOneIn(odds: number): boolean {
  return randomInt(odds) === 0;
}

function initRareAudio(): void {
  if (!rollOneIn(AUDIO_ODDS)) return;

  const audio = new Audio(AUDIO_SRC);
  audio.volume = AUDIO_VOLUME;
  audio.preload = 'auto';

  const triggerOnFirstGesture = () => {
    window.removeEventListener('pointerdown', triggerOnFirstGesture, true);
    window.removeEventListener('keydown', triggerOnFirstGesture, true);
    void audio.play().catch(() => {});
  };

  void audio.play().catch(() => {
    window.addEventListener('pointerdown', triggerOnFirstGesture, { capture: true, once: true });
    window.addEventListener('keydown', triggerOnFirstGesture, { capture: true, once: true });
  });
}

function pickNextImage(): string {
  let idx = randomInt(RARE_IMAGES.length);
  if (RARE_IMAGES.length > 1 && idx === lastImageIdx) {
    idx = (idx + 1 + randomInt(RARE_IMAGES.length - 1)) % RARE_IMAGES.length;
  }
  lastImageIdx = idx;
  return RARE_IMAGES[idx];
}

function spawnRareImage(): void {
  const src = pickNextImage();
  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  img.className = 'rare-ghost';
  img.setAttribute('aria-hidden', 'true');

  // Keep well inside viewport edges (10%..70% horizontally, 12%..62% vertically)
  const leftPct = 10 + randomInt(61);
  const topPct = 12 + randomInt(51);
  img.style.insetInlineStart = `${leftPct}%`;
  img.style.insetBlockStart = `${topPct}%`;

  const show = () => {
    document.body.append(img);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => img.classList.add('rare-ghost--visible'));
    });

    window.setTimeout(() => {
      img.classList.remove('rare-ghost--visible');
      window.setTimeout(() => img.remove(), 900);
    }, 1800);
  };

  img.addEventListener('load', show, { once: true });
  img.addEventListener('error', () => img.remove(), { once: true });
}

function initRareImages(): void {
  const scheduleNext = () => {
    const delay = IMAGE_MIN_DELAY_MS + randomInt(IMAGE_MAX_DELAY_MS - IMAGE_MIN_DELAY_MS + 1);
    window.setTimeout(() => {
      if (!document.hidden) {
        spawnRareImage();
      }
      scheduleNext();
    }, delay);
  };
  scheduleNext();
}

export function initEasterEggs(): void {
  initRareAudio();
  initRareImages();
}
