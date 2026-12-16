/* Zelix full-app themes — six: White (default), Maroon, Olive, Orange,
   Neon, Baby Pink. Each theme is a complete token set:
     accent / onAccent / soft   primary highlights & washes
     bg / bg2                   app background (deep tinted near-black)
     glass / glassStrong        liquid-glass card & floating surfaces
     border                     1px glass borders everywhere
     listBg                     scrolling song-list surface
     sheetBg                    full-screen player / settings surfaces
     glow                       ambient background glow
   applyThemeToDom() writes tokens to CSS variables on <html> — one
   style recalculation, no layout work — and the saved choice is applied
   before first paint on every launch. The accent also tints the beat
   visualizer card and its lock-screen artwork. Older saved theme IDs
   (mono/red/navy/pink) sanitize to the Maroon default. */

export type ThemeId = 'maroon' | 'olive' | 'orange' | 'neon' | 'babyPink' | 'white';

export interface ThemeDef {
  id: ThemeId;
  name: string;
  accent: string;
  onAccent: string;
  soft: string;
  swatch: string;
  bg: string;
  bg2: string;
  glass: string;
  glassStrong: string;
  border: string;
  listBg: string;
  sheetBg: string;
  glow: string;
}

export const THEMES: ThemeDef[] = [
  {
    id: 'white', name: 'White',
    accent: '#FFFFFF', onAccent: '#050505', soft: 'rgba(255,255,255,0.14)', swatch: '#FFFFFF',
    bg: '#050505', bg2: '#0C0C0C',
    glass: 'rgba(255,255,255,0.04)',
    glassStrong: 'linear-gradient(145deg, rgba(255,255,255,0.16), rgba(255,255,255,0.06) 42%, rgba(16,16,16,0.46))',
    border: 'rgba(255,255,255,0.16)',
    listBg: 'rgba(16,16,16,0.72)',
    sheetBg: 'linear-gradient(180deg, rgba(30,30,30,0.97), rgba(8,8,8,0.985))',
    glow: 'rgba(255,255,255,0.09)',
  },
  {
    id: 'maroon', name: 'Maroon',
    accent: '#E05260', onAccent: '#FFFFFF', soft: 'rgba(224,82,96,0.16)', swatch: '#800000',
    bg: '#0E0305', bg2: '#22060A',
    glass: 'rgba(224,82,96,0.07)',
    glassStrong: 'linear-gradient(145deg, rgba(230,100,112,0.20), rgba(224,82,96,0.07) 42%, rgba(30,6,10,0.50))',
    border: 'rgba(230,100,112,0.28)',
    listBg: 'rgba(34,7,11,0.76)',
    sheetBg: 'linear-gradient(180deg, rgba(58,10,16,0.97), rgba(14,3,5,0.985))',
    glow: 'rgba(176,32,48,0.18)',
  },
  {
    id: 'olive', name: 'Olive',
    accent: '#B9C46E', onAccent: '#141A08', soft: 'rgba(169,184,94,0.17)', swatch: '#8A9A5B',
    bg: '#070904', bg2: '#131709',
    glass: 'rgba(169,184,94,0.07)',
    glassStrong: 'linear-gradient(145deg, rgba(185,196,110,0.20), rgba(169,184,94,0.07) 42%, rgba(16,20,7,0.50))',
    border: 'rgba(185,196,110,0.26)',
    listBg: 'rgba(18,22,9,0.74)',
    sheetBg: 'linear-gradient(180deg, rgba(34,40,16,0.97), rgba(9,11,4,0.985))',
    glow: 'rgba(169,184,94,0.14)',
  },
  {
    id: 'orange', name: 'Orange',
    accent: '#FF8A2A', onAccent: '#241100', soft: 'rgba(255,138,42,0.16)', swatch: '#FF7B00',
    bg: '#0E0702', bg2: '#221103',
    glass: 'rgba(255,138,42,0.08)',
    glassStrong: 'linear-gradient(145deg, rgba(255,158,64,0.21), rgba(255,138,42,0.08) 42%, rgba(30,15,3,0.50))',
    border: 'rgba(255,158,64,0.28)',
    listBg: 'rgba(36,18,4,0.76)',
    sheetBg: 'linear-gradient(180deg, rgba(56,26,6,0.97), rgba(14,7,2,0.985))',
    glow: 'rgba(255,122,26,0.16)',
  },
  {
    id: 'neon', name: 'Neon',
    accent: '#B4FF39', onAccent: '#101604', soft: 'rgba(163,255,18,0.15)', swatch: '#A3FF12',
    bg: '#060903', bg2: '#111A05',
    glass: 'rgba(163,255,18,0.06)',
    glassStrong: 'linear-gradient(145deg, rgba(190,255,80,0.20), rgba(163,255,18,0.06) 42%, rgba(13,20,4,0.50))',
    border: 'rgba(180,255,57,0.26)',
    listBg: 'rgba(15,22,6,0.74)',
    sheetBg: 'linear-gradient(180deg, rgba(28,40,10,0.97), rgba(6,9,3,0.985))',
    glow: 'rgba(163,255,18,0.13)',
  },
  {
    id: 'babyPink', name: 'Baby Pink',
    accent: '#FFB7D5', onAccent: '#33101F', soft: 'rgba(255,183,213,0.16)', swatch: '#FFC0CB',
    bg: '#0F060A', bg2: '#22101A',
    glass: 'rgba(255,183,213,0.08)',
    glassStrong: 'linear-gradient(145deg, rgba(255,200,224,0.21), rgba(255,183,213,0.08) 42%, rgba(32,12,22,0.50))',
    border: 'rgba(255,200,224,0.28)',
    listBg: 'rgba(34,14,24,0.75)',
    sheetBg: 'linear-gradient(180deg, rgba(54,20,34,0.97), rgba(15,5,10,0.985))',
    glow: 'rgba(255,183,213,0.15)',
  },
];

/** White is the out-of-box default: fresh installs and any reset /
    unknown saved value land here. Users can save any theme over it. */
export const DEFAULT_THEME: ThemeId = 'white';

export function sanitizeTheme(raw: unknown): ThemeId {
  return THEMES.some((t) => t.id === raw) ? (raw as ThemeId) : DEFAULT_THEME;
}

export function themeById(id: ThemeId): ThemeDef {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

const STORAGE_KEY = 'zelix:theme';

/** Apply every theme token (live preview and saved application share this). */
export function applyThemeToDom(id: ThemeId): void {
  try {
    const t = themeById(id);
    const root = document.documentElement;
    const set = (name: string, value: string) => root.style.setProperty(name, value);
    set('--accent', t.accent);
    set('--on-accent', t.onAccent);
    set('--accent-soft', t.soft);
    set('--bg', t.bg);
    set('--bg-2', t.bg2);
    set('--glass', t.glass);
    set('--glass-strong', t.glassStrong);
    set('--border', t.border);
    set('--list-bg', t.listBg);
    set('--sheet-bg', t.sheetBg);
    set('--glow', t.glow);
    root.dataset.theme = t.id;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t.bg);
  } catch { /* DOM unavailable */ }
}

/** Read + apply the saved theme synchronously. Called from main.tsx
    BEFORE React renders, so the saved colour is on screen at first
    paint — no flash of another theme on app restart. Legacy saved IDs
    from the previous theme set fall back to Maroon. */
export function initThemeFromStorage(): ThemeId {
  let id = DEFAULT_THEME;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) id = sanitizeTheme(JSON.parse(raw));
  } catch { /* storage blocked — default theme */ }
  applyThemeToDom(id);
  return id;
}
