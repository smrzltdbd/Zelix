/* Themed artwork for the lock screen / notification.
   Two 256×256 canvas renderings per theme accent, generated once and
   cached per accent (never per-track, never per-frame):
   - visualizerArtwork(accent): a frozen frame of the beat visualizer
     (accent bars/halo, wave, ZELIX wordmark)
   - placeholderArtwork(accent): the calm static tile used when the
     user turns the visualizer off.
   Both are data URLs — the Android media-session plugin decodes
   base64 artwork natively, and browsers accept data: artwork too. */

/* 256px JPEG: crisp on lock screens, ~10× smaller than a 512 PNG when
   the string crosses the Capacitor bridge on every track change. */
const SIZE = 256;
const visualizerCache = new Map<string, string>();
const placeholderCache = new Map<string, string>();

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || '').trim());
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function baseCanvas(accent: string): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const [r, gch, b] = hexToRgb(accent);
    const g = ctx.createLinearGradient(0, 0, SIZE, SIZE);
    g.addColorStop(0, `rgb(${Math.round(r * 0.20)},${Math.round(gch * 0.20)},${Math.round(b * 0.20)})`);
    g.addColorStop(1, '#0B0B0B');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, SIZE, SIZE);
    return { canvas, ctx };
  } catch {
    return null;
  }
}

function drawBars(ctx: CanvasRenderingContext2D, heights: number[], animated: boolean, accent: string) {
  const [ar, ag, ab] = hexToRgb(accent);
  const BARS = heights.length;
  const gap = 3;
  const barW = (SIZE * 0.78) / BARS - gap;
  const startX = SIZE * 0.11;
  const baseY = SIZE * 0.82;
  const maxH = SIZE * 0.46;
  for (let i = 0; i < BARS; i++) {
    const h = Math.max(4, heights[i] * maxH);
    const grad = ctx.createLinearGradient(0, baseY - h, 0, baseY);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.55, `rgba(${ar},${ag},${ab},0.85)`);
    grad.addColorStop(1, `rgba(${ar},${ag},${ab},0.25)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(startX + i * (barW + gap), baseY - h, barW, h, [6, 6, 2, 2]);
    else ctx.rect(startX + i * (barW + gap), baseY - h, barW, h);
    ctx.fill();
  }
  if (animated) {
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < BARS; i++) {
      const x = startX + i * (barW + gap) + barW / 2;
      const y = SIZE / 2 - heights[i] * SIZE * 0.10;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function wordmark(ctx: CanvasRenderingContext2D, alpha: number) {
  ctx.fillStyle = `rgba(255,255,255,${alpha})`;
  ctx.font = '800 22px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ZELIX', SIZE / 2, SIZE * 0.20);
  ctx.font = '600 10px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fillText('BY  SMRZ  LTD.', SIZE / 2, SIZE * 0.20 + 18);
}

export function visualizerArtwork(accent = '#FFFFFF'): string {
  const cached = visualizerCache.get(accent);
  if (cached) return cached;
  const made = baseCanvas(accent);
  if (!made) return '';
  const { canvas, ctx } = made;
  // A pleasing frozen spectrum: strong lows tapering to quiet highs.
  const shape = Array.from({ length: 30 }, (_, i) => {
    const decay = Math.pow(1 - i / 30, 1.6);
    return Math.max(0.06, decay * (0.72 + 0.28 * Math.sin(i * 1.7) * Math.sin(i * 0.6)));
  });
  const [hr, hg, hb] = hexToRgb(accent);
  const cx = SIZE / 2, cy = SIZE / 2;
  const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, SIZE * 0.34);
  halo.addColorStop(0, `rgba(${hr},${hg},${hb},0.28)`);
  halo.addColorStop(1, `rgba(${hr},${hg},${hb},0)`);
  ctx.fillStyle = halo;
  ctx.beginPath(); ctx.arc(cx, cy, SIZE * 0.34, 0, Math.PI * 2); ctx.fill();
  drawBars(ctx, shape, true, accent);
  wordmark(ctx, 0.92);
  let url = '';
  try { url = canvas.toDataURL('image/jpeg', 0.88); } catch { url = ''; }
  visualizerCache.set(accent, url);
  return url;
}

export function placeholderArtwork(accent = '#FFFFFF'): string {
  const cached = placeholderCache.get(accent);
  if (cached) return cached;
  const made = baseCanvas(accent);
  if (!made) return '';
  const { canvas, ctx } = made;
  // Calm static tile: equal low bars, big Z, no motion cues.
  drawBars(ctx, Array.from({ length: 30 }, () => 0.10), false, accent);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = '800 96px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Z', SIZE / 2, SIZE * 0.52);
  wordmark(ctx, 0.85);
  let url = '';
  try { url = canvas.toDataURL('image/jpeg', 0.88); } catch { url = ''; }
  placeholderCache.set(accent, url);
  return url;
}

/** Artwork for media-session metadata, honouring the user's toggle. */
export function mediaArtwork(visualizerEnabled: boolean, accent = '#FFFFFF'): string {
  return visualizerEnabled ? visualizerArtwork(accent) : placeholderArtwork(accent);
}
