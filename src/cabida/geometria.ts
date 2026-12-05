/* ============================================================================
   Cabida · geometría compartida (página y servidor)
   ----------------------------------------------------------------------------
   Tipos del lote y utilidades genéricas (áreas, centroide, cajas) que usan el
   plano, el 3D y el informe. El motor que decide frentes, laterales, fondo,
   retiros y área libre vive en api/_cabida/motor.ts y corre solo en el servidor.

   Todo en metros. Marco local del lote: origen en su centro y girado para que el
   frente quede abajo (su normal exterior apunta a −y).

   Sin dependencias y sin DOM.
   ============================================================================ */

export type Pt = [number, number];
/** Anillo de un polígono, sin repetir el primer punto al final. */
export type Anillo = Pt[];
export type Forma = 'A' | 'B' | 'C' | 'D';
export type ClaseLado = 'frente' | 'fondo' | 'izquierda' | 'derecha';

export type Lado = {
  i: number;
  a: Pt;
  b: Pt;
  largo: number;
  /** Normal exterior unitaria (el anillo va en sentido antihorario). */
  normal: Pt;
  clase: ClaseLado;
  /** El lado cae sobre el borde de la manzana: da a la calle. */
  calle: boolean;
};

/** Marco local: local = R(ang) · (sires − c). */
export type Marco = { cx: number; cy: number; ang: number };

/** Lote listo para girar: anillo centrado (sin girar) y lo que se sabe de sus lados. */
export type LoteBase = {
  base: Anillo;
  cx: number;
  cy: number;
  /** Por lado de `base`: true si da a la calle (borde de manzana). */
  calle: boolean[];
  /** Lados del frente principal (por defecto). */
  frentes: number[];
};

/** Lote orientado: frente abajo. */
export type LoteGeo = {
  anillo: Anillo;
  lados: Lado[];
  marco: Marco;
  /** Dirección del norte en el marco local (vector unitario). */
  norte: Pt;
  /** false = rectángulo frente × fondo (sin forma del catastro). */
  real: boolean;
};

const EPS = 1e-9;

// Las coordenadas SIRES son grandes (x ~ 500 000, y ~ 9 980 000): se trabaja relativo al primer
// vértice para no perder precisión en los productos cruzados (sin esto el centroide se corre metros).
export function areaFirmada(r: Anillo): number {
  if (!r.length) return 0;
  const [ox, oy] = r[0];
  let s = 0;
  for (let i = 0, n = r.length; i < n; i++) {
    const x1 = r[i][0] - ox, y1 = r[i][1] - oy;
    const x2 = r[(i + 1) % n][0] - ox, y2 = r[(i + 1) % n][1] - oy;
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}

export const areaAnillo = (r: Anillo): number => Math.abs(areaFirmada(r));

export const antihorario = (r: Anillo): Anillo => (areaFirmada(r) < 0 ? [...r].reverse() : r);

export function centroide(r: Anillo): Pt {
  const a = areaFirmada(r);
  if (Math.abs(a) < EPS) {
    const n = r.length || 1;
    return [r.reduce((s, p) => s + p[0], 0) / n, r.reduce((s, p) => s + p[1], 0) / n];
  }
  const [ox, oy] = r[0];
  let cx = 0;
  let cy = 0;
  for (let i = 0, n = r.length; i < n; i++) {
    const x1 = r[i][0] - ox, y1 = r[i][1] - oy;
    const x2 = r[(i + 1) % n][0] - ox, y2 = r[(i + 1) % n][1] - oy;
    const c = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * c;
    cy += (y1 + y2) * c;
  }
  return [ox + cx / (6 * a), oy + cy / (6 * a)];
}

export function dentro([x, y]: Pt, r: Anillo): boolean {
  let d = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}

export function distanciaSegmento([px, py]: Pt, [ax, ay]: Pt, [bx, by]: Pt): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > EPS ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function distanciaAnillos(p: Pt, anillos: Anillo[]): number {
  let m = Infinity;
  for (const r of anillos) {
    for (let i = 0, n = r.length; i < n; i++) m = Math.min(m, distanciaSegmento(p, r[i], r[(i + 1) % n]));
  }
  return m;
}

export const rotar = ([x, y]: Pt, ang: number): Pt => {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return [x * c - y * s, x * s + y * c];
};

export const aLocal = (p: Pt, m: Marco): Pt => rotar([p[0] - m.cx, p[1] - m.cy], m.ang);

export const aSires = (p: Pt, m: Marco): Pt => {
  const [x, y] = rotar(p, -m.ang);
  return [x + m.cx, y + m.cy];
};

export function caja(anillos: Anillo[]): { minx: number; miny: number; maxx: number; maxy: number } {
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const r of anillos) {
    for (const [x, y] of r) {
      if (x < minx) minx = x;
      if (y < miny) miny = y;
      if (x > maxx) maxx = x;
      if (y > maxy) maxy = y;
    }
  }
  return { minx, miny, maxx, maxy };
}

/** Huecos dentro de cada anillo exterior, para extruir en 3D. */
export function agruparConHuecos(anillos: Anillo[]): Array<{ exterior: Anillo; huecos: Anillo[] }> {
  const ext = anillos.filter((r) => areaFirmada(r) > 0);
  const huecos = anillos.filter((r) => areaFirmada(r) < 0);
  const grupos = ext.map((exterior) => ({ exterior, huecos: [] as Anillo[] }));
  for (const h of huecos) {
    const g = grupos.find((gr) => dentro(h[0], gr.exterior));
    if (g) g.huecos.push(h);
  }
  return grupos;
}
