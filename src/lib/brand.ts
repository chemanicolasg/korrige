/**
 * Marca de la organización: a partir de un color se calcula la escala «brand» (50…950) que usan
 * botones, enlaces y resaltes, y se aplica con variables CSS. Sin color, la escala es la de Korrige.
 */
export interface Brand {
  color?: string | null;
  logo?: string | null;
}
const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
/** Luminosidad de cada paso (0–100), parecida a la de la escala de Korrige. */
const LIGHT: Record<(typeof STEPS)[number], number> = { 50: 97, 100: 93, 200: 86, 300: 76, 400: 64, 500: 53, 600: 44, 700: 36, 800: 29, 900: 23, 950: 14 };

export const isHexColor = (s: unknown): s is string => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);

function toHsl(hex: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l * 100];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s * 100, l * 100];
}
function toRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs((2 * l) / 100 - 1)) * (s / 100);
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l / 100 - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + m) * 255)) as [number, number, number];
}
/** Contraste WCAG con el blanco (1 a 21). */
export function contrastWithWhite([r, g, b]: [number, number, number]): number {
  const lin = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 1.05 / (0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b) + 0.05);
}

/**
 * Escala completa a partir del color de la marca: conserva su tono y su saturación y reparte la
 * luminosidad. Los pasos 600 a 950 (los de botones y texto) se oscurecen lo que haga falta para
 * que el texto blanco se lea encima, aunque la marca sea un color claro.
 */
export function brandPalette(hex: string): Record<number, [number, number, number]> {
  const [h, s] = toHsl(hex);
  const out: Record<number, [number, number, number]> = {};
  for (const step of STEPS) {
    let l = LIGHT[step];
    let rgb = toRgb(h, Math.min(s, step <= 200 ? 90 : 80), l);
    const need = step >= 700 ? 4.5 : step === 600 ? 3 : 0;
    while (need && contrastWithWhite(rgb) < need && l > 5) rgb = toRgb(h, Math.min(s, 80), --l);
    out[step] = rgb;
  }
  return out;
}

/** Aplica (o quita) el color de la marca en toda la página. */
export function applyBrand(color: string | null | undefined) {
  const root = document.documentElement;
  if (!isHexColor(color)) {
    for (const step of STEPS) root.style.removeProperty(`--brand-${step}`);
    return;
  }
  const p = brandPalette(color.toLowerCase());
  for (const step of STEPS) root.style.setProperty(`--brand-${step}`, p[step].join(' '));
}
