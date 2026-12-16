import { useEffect, useRef } from 'react';
import { getPerfSettings } from '../lib/performance';

/* Black-and-white beat visualizer — the artwork fallback for tracks with
   no cover. Drawn on a single canvas with requestAnimationFrame:
   - Playing + analyser data: frequency bars + a bass-reactive halo,
     every value smoothed (lerp) so motion is fluid, never jittery.
   - Paused or no analyser (Web Audio unavailable): values decay to a
     gentle slow sine "breathing" wave, then the loop stops drawing
     entirely once calm — zero CPU when nothing is happening.
   Only transform-free canvas paints + opacity are used; the canvas is
   sized once per resize (capped DPR) so there is no layout thrash. */
function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export default function BeatVisualizer({ getFrequencyData, playing, accent = '#FFFFFF', active = true, className }: {
  getFrequencyData: () => Uint8Array | null;
  playing: boolean;
  /** Active theme accent — tints bars/halo inside the visualizer card. */
  accent?: string;
  /** False when the host sheet is closed: the rAF loop is not started
      at all (one static frame is painted), so a hidden player costs
      zero animation CPU while the mini-player keeps playing. */
  active?: boolean;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const dataRef = useRef(getFrequencyData);
  dataRef.current = getFrequencyData;
  const accentRef = useRef(accent);
  accentRef.current = accent;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let running = true;
    let width = 0;
    let height = 0;

    const perf = getPerfSettings();
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, perf.visualizerDprCap);
      width = Math.max(80, Math.round(rect.width * dpr));
      height = Math.max(80, Math.round(rect.height * dpr));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
    };
    resize();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(resize);
      ro.observe(canvas);
    } else {
      window.addEventListener('resize', resize);
    }

    if (!active) {
      // Host sheet closed: paint exactly one calm frame and stop.
      // Playback (audio element + media session) is untouched.
      requestAnimationFrame(() => {
        if (!running || !width || !height) return;
        const [r, g, b] = hexToRgb(accentRef.current);
        const bg = ctx.createLinearGradient(0, 0, width, height);
        bg.addColorStop(0, `rgb(${Math.round(r * 0.16)},${Math.round(g * 0.16)},${Math.round(b * 0.16)})`);
        bg.addColorStop(1, '#0B0B0B');
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, width, height);
        const gap = Math.max(2, width * 0.006);
        const barW = (width * 0.78) / 30 - gap;
        const baseY = height * 0.82;
        for (let i = 0; i < 30; i++) {
          const h = Math.max(2, height * 0.46 * 0.10 * (1 - i / 42));
          const grad = ctx.createLinearGradient(0, baseY - h, 0, baseY);
          grad.addColorStop(0, 'rgba(255,255,255,0.9)');
          grad.addColorStop(1, `rgba(${r},${g},${b},0.30)`);
          ctx.fillStyle = grad;
          ctx.fillRect(width * 0.11 + i * (barW + gap), baseY - h, barW, h);
        }
        ctx.fillStyle = 'rgba(255,255,255,0.78)';
        ctx.font = `700 ${Math.round(height * 0.085)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('ZELIX', width / 2, height * 0.20);
      });
      return () => {
        running = false;
        if (ro) ro.disconnect();
        else window.removeEventListener('resize', resize);
      };
    }

    const BARS = perf.visualizerBars;
    const smooth = new Float32Array(BARS);
    const scratch = new Uint8Array(128);
    let idlePhase = Math.random() * Math.PI * 2;
    let calmFrames = 0;

    let lastFrameAt = 0;
    const frameInterval = 1000 / Math.max(1, perf.visualizerFps);
    const draw = (now: number) => {
      if (!running) return;
      raf = requestAnimationFrame(draw);
      // Hidden tab/app: browsers already throttle rAF, but never paint
      // into a hidden canvas — battery first on low-end devices.
      if (typeof document !== 'undefined' && document.hidden) return;
      // Per-tier frame-rate cap: rAF runs at display rate, painting is
      // frame-skipped to the tier budget (30/45/60) with zero timers.
      if (now - lastFrameAt < frameInterval) return;
      lastFrameAt = now;
      if (!width || !height) resize();

      const isPlaying = playingRef.current;
      const data = isPlaying ? dataRef.current() : null;
      let bass = 0;

      if (data && data.length) {
        const usable = Math.min(data.length, 96);
        for (let i = 0; i < BARS; i++) {
          const idx = Math.floor(Math.pow(i / BARS, 1.35) * usable);
          const v = (data[idx] || 0) / 255;
          smooth[i] += (v - smooth[i]) * 0.34;
        }
        bass = smooth[0] * 0.6 + smooth[1] * 0.4;
        calmFrames = 0;
      } else {
        // Calm: decay toward a slow breathing wave.
        idlePhase += 0.016;
        let energy = 0;
        for (let i = 0; i < BARS; i++) {
          const idle = 0.055 + 0.045 * (0.5 + 0.5 * Math.sin(idlePhase + i * 0.55));
          smooth[i] += (idle - smooth[i]) * 0.045;
          energy += smooth[i];
        }
        bass = smooth[1] * 0.5;
        if (!isPlaying && energy / BARS < 0.075) {
          calmFrames++;
          // Fully calm while paused: keep one gentle frame, then rest.
          if (calmFrames > 90) { drawFrame(); return; }
        } else {
          calmFrames = 0;
        }
      }
      drawFrame();

      function drawFrame() {
        const [ar, ag, ab] = hexToRgb(accentRef.current);
        const accentRgba = (a: number) => `rgba(${ar},${ag},${ab},${a})`;
        ctx!.clearRect(0, 0, width, height);
        const g = ctx!.createLinearGradient(0, 0, width, height);
        // Card interior is tinted by the active theme (deep shade → black).
        g.addColorStop(0, `rgba(${Math.round(ar * 0.16)},${Math.round(ag * 0.16)},${Math.round(ab * 0.16)},1)`);
        g.addColorStop(1, '#0B0B0B');
        ctx!.fillStyle = g;
        ctx!.fillRect(0, 0, width, height);

        const cx = width / 2;
        const cy = height / 2;
        // Bass halo in the theme accent — scales with low-end energy.
        // Skipped on constrained devices (radial gradients are the most
        // expensive paint here); bars + wave carry the beat alone.
        if (perf.visualizerHalo) {
          const haloR = Math.min(width, height) * (0.16 + bass * 0.13);
          const halo = ctx!.createRadialGradient(cx, cy, 0, cx, cy, haloR * 2.1);
          halo.addColorStop(0, accentRgba(0.14 + bass * 0.26));
          halo.addColorStop(1, accentRgba(0));
          ctx!.fillStyle = halo;
          ctx!.beginPath();
          ctx!.arc(cx, cy, haloR * 2.1, 0, Math.PI * 2);
          ctx!.fill();
        }

        // Frequency bars: theme accent at the base rising to white tips
        // (strong contrast on every theme, relaxing monochrome-plus-one).
        const barAreaH = height * 0.46;
        const gap = Math.max(2, width * 0.006);
        const barW = (width * 0.78) / BARS - gap;
        const startX = width * 0.11;
        const baseY = height * 0.82;
        for (let i = 0; i < BARS; i++) {
          const v = smooth[i];
          const h = Math.max(2, v * barAreaH);
          const grad = ctx!.createLinearGradient(0, baseY - h, 0, baseY);
          grad.addColorStop(0, 'rgba(255,255,255,0.95)');
          grad.addColorStop(0.55, accentRgba(0.85));
          grad.addColorStop(1, accentRgba(0.25));
          ctx!.fillStyle = grad;
          const x = startX + i * (barW + gap);
          const r = Math.min(barW / 2, 5);
          ctx!.beginPath();
          if (typeof ctx!.roundRect === 'function') ctx!.roundRect(x, baseY - h, barW, h, [r, r, 2, 2]);
          else ctx!.rect(x, baseY - h, barW, h);
          ctx!.fill();
        }

        // Soundwave line through the middle.
        ctx!.strokeStyle = 'rgba(255,255,255,0.55)';
        ctx!.lineWidth = Math.max(1.5, width * 0.005);
        ctx!.beginPath();
        for (let i = 0; i < BARS; i++) {
          const x = startX + i * (barW + gap) + barW / 2;
          const y = cy - smooth[i] * height * 0.10 + Math.sin(idlePhase + i * 0.5) * 1.2;
          if (i === 0) ctx!.moveTo(x, y); else ctx!.lineTo(x, y);
        }
        ctx!.stroke();

        ctx!.fillStyle = 'rgba(255,255,255,0.75)';
        ctx!.font = `700 ${Math.round(height * 0.085)}px system-ui, sans-serif`;
        ctx!.textAlign = 'center';
        ctx!.fillText('ZELIX', cx, height * 0.20);
      }
    };

    raf = requestAnimationFrame(draw);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      if (ro) ro.disconnect();
      else window.removeEventListener('resize', resize);
    };
    // `active` toggles the loop: closing the player tears the rAF loop
    // down entirely; reopening restarts it. Playback never notices.
  }, [active]);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
