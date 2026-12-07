const ODDS = 1_000_000;
const AUDIO_SRC = '/assets/rare.mp3';

function rollOneIn(odds: number): boolean {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    const limit = Math.floor(0x1_0000_0000 / odds) * odds;
    let value: number;
    do {
      crypto.getRandomValues(buf);
      value = buf[0];
    } while (value >= limit);
    return value % odds === 0;
  }
  return Math.floor(Math.random() * odds) === 0;
}

export function initRareAudioEasterEgg(): void {
  if (!rollOneIn(ODDS)) return;

  const audio = new Audio(AUDIO_SRC);
  audio.preload = 'auto';

  const triggerOnFirstGesture = () => {
    window.removeEventListener('pointerdown', triggerOnFirstGesture, true);
    window.removeEventListener('keydown', triggerOnFirstGesture, true);
    void audio.play().catch(() => {});
  };

  void audio.play().catch(() => {
    // Modern browsers block unmuted autoplay until first user gesture
    window.addEventListener('pointerdown', triggerOnFirstGesture, { capture: true, once: true });
    window.addEventListener('keydown', triggerOnFirstGesture, { capture: true, once: true });
  });
}
