const GALLERY_IMAGES = [
  '/assets/gallery/01.jpg',
  '/assets/gallery/02.jpg',
  '/assets/gallery/03.jpg',
  '/assets/gallery/04.jpg',
  '/assets/gallery/05.jpg',
  '/assets/gallery/06.jpg',
  '/assets/gallery/07.jpg',
  '/assets/gallery/08.jpg',
  '/assets/gallery/09.png',
  '/assets/gallery/10.png',
];

const MIN_CARD_PX = 240;
const GAP_PX = 16;
const ROTATE_MS = 6_000;

function randomInt(maxExclusive: number): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive;
    let v: number;
    do {
      crypto.getRandomValues(buf);
      v = buf[0];
    } while (v >= limit);
    return v % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

function shuffled<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function preloadAndDecode(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'sync';
    const done = (ok: boolean) => resolve(ok);

    img.addEventListener(
      'load',
      () => {
        if (typeof img.decode === 'function') {
          img.decode().then(() => done(true), () => done(true));
        } else {
          done(true);
        }
      },
      { once: true }
    );
    img.addEventListener('error', () => done(false), { once: true });
    img.src = src;

    if (img.complete && img.naturalWidth > 0) {
      if (typeof img.decode === 'function') {
        img.decode().then(() => done(true), () => done(true));
      } else {
        done(true);
      }
    }
  });
}

interface GallerySlot {
  frame: HTMLElement;
  layers: [HTMLImageElement, HTMLImageElement];
  activeLayer: 0 | 1;
  src: string;
  transitionSeq: number;
}

export function initArtGallery(container: HTMLElement | null): void {
  if (!container) return;

  let deck = shuffled(GALLERY_IMAGES);
  const slots: GallerySlot[] = [];
  let lastRotatedIdx = -1;

  const drawNext = (exclude: Set<string>): string => {
    for (let i = 0; i < deck.length; i++) {
      if (!exclude.has(deck[i])) {
        const [picked] = deck.splice(i, 1);
        return picked;
      }
    }
    const candidates = GALLERY_IMAGES.filter((src) => !exclude.has(src));
    deck = shuffled(candidates.length > 0 ? candidates : GALLERY_IMAGES);
    return deck.shift() || GALLERY_IMAGES[0];
  };

  const crossfadeSlot = (slotIdx: number): void => {
    const slot = slots[slotIdx];
    if (!slot) return;

    const exclude = new Set(slots.map((s) => s.src));
    const nextSrc = drawNext(exclude);
    if (nextSrc === slot.src) return;

    slot.src = nextSrc;
    const seq = ++slot.transitionSeq;

    void preloadAndDecode(nextSrc).then((ok) => {
      if (!ok || seq !== slot.transitionSeq) return;
      if (!slots.includes(slot)) return;

      const prevLayerIdx = slot.activeLayer;
      const nextLayerIdx: 0 | 1 = prevLayerIdx === 0 ? 1 : 0;
      const prevImg = slot.layers[prevLayerIdx];
      const nextImg = slot.layers[nextLayerIdx];

      // Keep previous image solidly painted underneath while incoming layer fades 0 -> 1 on top
      prevImg.classList.remove('art-slide--top', 'art-slide--fade');
      prevImg.classList.add('art-slide--base');

      nextImg.classList.remove('art-slide--base', 'art-slide--fade', 'art-slide--visible');
      nextImg.classList.add('art-slide--top');
      nextImg.src = nextSrc;

      // Force style commit at opacity: 0 before enabling smooth fade to opacity: 1
      void nextImg.offsetWidth;
      nextImg.classList.add('art-slide--fade', 'art-slide--visible');

      slot.activeLayer = nextLayerIdx;
    });
  };

  const buildSlot = (src: string, idx: number): GallerySlot => {
    const frame = document.createElement('figure');
    frame.className = 'art-frame';

    const stage = document.createElement('div');
    stage.className = 'art-stage';

    const imgA = document.createElement('img');
    imgA.alt = '';
    imgA.decoding = 'sync';
    imgA.className = 'art-slide art-slide--base art-slide--visible';
    imgA.src = src;

    const imgB = document.createElement('img');
    imgB.alt = '';
    imgB.decoding = 'sync';
    imgB.className = 'art-slide art-slide--top';

    stage.append(imgA, imgB);
    frame.append(stage);

    frame.addEventListener('click', () => {
      const currentIdx = slots.findIndex((s) => s.frame === frame);
      if (currentIdx >= 0) crossfadeSlot(currentIdx);
    });

    const slot: GallerySlot = {
      frame,
      layers: [imgA, imgB],
      activeLayer: 0,
      src,
      transitionSeq: 0,
    };
    slots[idx] = slot;
    return slot;
  };

  const computeCount = (width: number): number => {
    if (width <= 0) return 3;
    const fit = Math.floor((width + GAP_PX) / (MIN_CARD_PX + GAP_PX));
    return Math.max(1, Math.min(GALLERY_IMAGES.length, fit));
  };

  const syncLayout = (width: number): void => {
    const desired = computeCount(width);
    if (desired === slots.length) return;

    container.style.gridTemplateColumns = `repeat(${desired}, minmax(0, 1fr))`;

    if (desired > slots.length) {
      const used = new Set(slots.map((s) => s.src));
      for (let i = slots.length; i < desired; i++) {
        const src = drawNext(used);
        used.add(src);
        const slot = buildSlot(src, i);
        container.append(slot.frame);
      }
    } else {
      while (slots.length > desired) {
        const removed = slots.pop();
        if (removed) {
          removed.transitionSeq++;
          removed.frame.remove();
          deck.push(removed.src);
        }
      }
    }
  };

  syncLayout(container.getBoundingClientRect().width || window.innerWidth - 32);

  // Gently warm remaining artworks in browser cache so clicks & rotations are instant
  window.setTimeout(() => {
    for (const src of GALLERY_IMAGES) {
      void preloadAndDecode(src);
    }
  }, 800);

  let resizeRaf = 0;
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver((entries) => {
      const w = entries[entries.length - 1]?.contentRect.width || 0;
      if (w <= 0) return;
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        syncLayout(w);
      });
    });
    ro.observe(container);
  }

  window.setInterval(() => {
    if (document.hidden || slots.length === 0) return;
    if (container.closest('[hidden]')) return;

    let idx = randomInt(slots.length);
    if (slots.length > 1 && idx === lastRotatedIdx) {
      idx = (idx + 1 + randomInt(slots.length - 1)) % slots.length;
    }
    lastRotatedIdx = idx;
    crossfadeSlot(idx);
  }, ROTATE_MS);
}
