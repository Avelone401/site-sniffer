const AUDIO_ODDS = 1_000_000;
const AUDIO_SRC = '/assets/rare.mp3';

const IMAGE_ODDS_PER_MIN = 10_000;
const IMAGE_INTERVAL_MS = 60_000;
const RARE_IMAGES = Array.from(
  { length: 11 },
  (_, i) => `/assets/rare-img/${String(i + 1).padStart(2, '0')}.jpg`
);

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

function spawnRareImage(): void {
  const src = RARE_IMAGES[randomInt(RARE_IMAGES.length)];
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
  window.setInterval(() => {
    if (document.hidden) return;
    if (rollOneIn(IMAGE_ODDS_PER_MIN)) {
      spawnRareImage();
    }
  }, IMAGE_INTERVAL_MS);
}

export function initEasterEggs(): void {
  initRareAudio();
  initRareImages();
}
