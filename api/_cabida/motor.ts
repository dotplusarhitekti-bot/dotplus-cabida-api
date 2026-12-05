/* ============================================================================
   Cabida · motor de cálculo (solo en el servidor)
   ----------------------------------------------------------------------------
   Lo usa api/cabida.ts. Desde el 9-nov-2026 no viaja al navegador: la página
   manda el lote y la norma y recibe el resultado y los dibujos. Nada de src/ lo
   importa (tests/unit/cabida.spec.ts falla si vuelve a aparecer allí).

   Todo en metros. El lote se lleva a un marco local: origen en su centro y girado
   para que el frente quede abajo (su normal exterior apunta a −y). Así el plano y
   el 3D muestran siempre la calle al pie, como se lee un IRM.

   Los retiros se miden por lado y como distancia real al lindero, no sobre un
   rectángulo: el cálculo sirve igual para lotes irregulares, en L o en bandera.
   El área libre sale de una grilla fina (unas 40.000 celdas) y su contorno se
   reconstruye para dibujarlo en el plano y en el 3D.

   Regla de la cabida (la del aplicativo Cabida IRM de claude.ai, sobre la forma
   real): huella = la menor entre COS PB × área útil y el área aprovechable (libre
   de retiros y de franjas de protección); los pisos se llenan con esa huella hasta
   el COS total; los pisos de la edificabilidad general máxima van aparte
   (concesión onerosa). Área útil = lote menos lo que tiene otra zonificación o ya
   se expropió para una vía; las franjas de protección no la tocan.
   ============================================================================ */
import {
  type Anillo, type ClaseLado, type Forma, type Lado, type LoteBase, type LoteGeo, type Pt,
  antihorario, areaAnillo, areaFirmada, aSires, caja, centroide, dentro, distanciaAnillos, distanciaSegmento, rotar,
} from '../../src/cabida/geometria.js';
import type {
  Calculado, Entradas, PedidoCalculo, PisoGeo, Preparado, Resultado,
} from '../../src/cabida/calculo.js';

const EPS = 1e-9;

// ── Limpieza del anillo ────────────────────────────────────────────────────

/** Ramer–Douglas–Peucker sobre una polilínea abierta (iterativo: sin riesgo de pila). */
function rdp(pts: Pt[], tol: number): Pt[] {
  const n = pts.length;
  if (n < 3) return pts.slice();
  const queda = new Uint8Array(n);
  queda[0] = 1;
  queda[n - 1] = 1;
  const pila: Array<[number, number]> = [[0, n - 1]];
  while (pila.length) {
    const [s, e] = pila.pop()!;
    let dmax = 0;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = distanciaSegmento(pts[i], pts[s], pts[e]);
      if (d > dmax) {
        dmax = d;
        idx = i;
      }
    }
    if (idx >= 0 && dmax > tol) {
      queda[idx] = 1;
      pila.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => queda[i] === 1);
}

/** Quita vértices que no aportan forma: repetidos, colineales y el ruido de digitalización. */
export function limpiarAnillo(r: Anillo, tol = 0.08): Anillo {
  let p = r.slice();
  if (p.length > 1 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1]) p.pop();
  p = p.filter((q, i) => {
    const s = p[(i - 1 + p.length) % p.length];
    return Math.hypot(q[0] - s[0], q[1] - s[1]) > 1e-6;
  });
  if (p.length <= 3) return antihorario(p);

  // RDP cerrado: se parte en el vértice más alejado del primero.
  let lejos = 0;
  let dmax = -1;
  for (let i = 1; i < p.length; i++) {
    const d = Math.hypot(p[i][0] - p[0][0], p[i][1] - p[0][1]);
    if (d > dmax) {
      dmax = d;
      lejos = i;
    }
  }
  const a = rdp(p.slice(0, lejos + 1), tol);
  const b = rdp(p.slice(lejos).concat([p[0]]), tol);
  let q = a.slice(0, -1).concat(b.slice(0, -1));
  if (q.length < 3) q = p;

  // El vértice de corte puede quedar en medio de un lado recto.
  let cambio = true;
  while (cambio && q.length > 3) {
    cambio = false;
    for (let i = 0; i < q.length; i++) {
      const prev = q[(i - 1 + q.length) % q.length];
      const sig = q[(i + 1) % q.length];
      if (distanciaSegmento(q[i], prev, sig) < tol) {
        q.splice(i, 1);
        cambio = true;
        break;
      }
    }
  }
  return antihorario(q);
}

// ── Lados, frente y orientación ────────────────────────────────────────────

type LadoBase = { i: number; a: Pt; b: Pt; largo: number; dir: Pt; normal: Pt };

export function ladosBase(r: Anillo): LadoBase[] {
  return r.map((a, i) => {
    const b = r[(i + 1) % r.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const largo = Math.hypot(dx, dy) || EPS;
    return { i, a, b, largo, dir: [dx / largo, dy / largo] as Pt, normal: [dy / largo, -dx / largo] as Pt };
  });
}

/** Lados que caen sobre el borde de la manzana (tres puntos a menos de `tol` metros). */
export function ladosEnCalle(r: Anillo, manzana: Anillo[] | null | undefined, tol = 1): boolean[] {
  if (!manzana || !manzana.length) return r.map(() => false);
  return ladosBase(r).map(({ a, b }) =>
    [0.2, 0.5, 0.8].every((t) => distanciaAnillos([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], manzana) <= tol),
  );
}

const GIRO_MAX = (35 * Math.PI) / 180;

const giro = (u: Pt, v: Pt) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1])));

/** Cadenas de lados consecutivos casi alineados, todos dentro de `permitido`. */
function cadenas(L: LadoBase[], permitido: (i: number) => boolean): number[][] {
  const n = L.length;
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (!permitido(i)) continue;
    const cadena: number[] = [];
    for (let k = 0; k < n; k++) {
      const j = (i + k) % n;
      if (!permitido(j)) break;
      if (k > 0 && giro(L[(j - 1 + n) % n].dir, L[j].dir) > GIRO_MAX) break;
      cadena.push(j);
      out.push(cadena.slice());
    }
  }
  return out;
}

/** La cadena de frentes más larga: manda la orientación y de sus extremos salen los laterales. */
function cadenaPrincipal(L: LadoBase[], sel: Set<number>): number[] {
  let principal: number[] = [];
  let largoMax = -1;
  for (const g of cadenas(L, (i) => sel.has(i))) {
    const largo = g.reduce((s, i) => s + L[i].largo, 0);
    if (largo > largoMax) {
      largoMax = largo;
      principal = g;
    }
  }
  return principal;
}

/**
 * Frente principal del lote. Si se sabe qué lados dan a la calle, elige entre ellos la cadena
 * cuyo largo se parece más al frente del catastro (o la más larga). Sin manzana, compara con el
 * frente del catastro o, a falta de él, con la raíz del área: el frente suele ser el lado corto.
 */
export function frentePrincipal(r: Anillo, opts: { frente?: number | null; calle?: boolean[] } = {}): number[] {
  const L = ladosBase(r);
  if (!L.length) return [];
  const conCalle = !!opts.calle && opts.calle.some(Boolean);
  const permitido = (i: number) => !conCalle || !!opts.calle![i];
  const meta = opts.frente && opts.frente > 1 ? opts.frente : conCalle ? null : Math.sqrt(areaAnillo(r));
  let mejor: number[] = [];
  let mejorPuntaje = Infinity;
  for (const c of cadenas(L, permitido)) {
    const largo = c.reduce((s, i) => s + L[i].largo, 0);
    const puntaje = meta == null ? -largo : Math.abs(largo - meta) / meta;
    if (puntaje < mejorPuntaje - 1e-9 || (Math.abs(puntaje - mejorPuntaje) <= 1e-9 && c.length < mejor.length)) {
      mejor = c;
      mejorPuntaje = puntaje;
    }
  }
  if (!mejor.length) mejor = [L.reduce((m, l) => (l.largo > L[m].largo ? l.i : m), 0)];
  return mejor;
}

/** Ángulo que lleva la normal media del frente a apuntar hacia abajo (−y). */
export function anguloFrente(r: Anillo, frentes: number[]): number {
  const L = ladosBase(r);
  // Con varios frentes (esquinero) manda la cadena más larga.
  const cadena = cadenaPrincipal(L, new Set(frentes));
  const principal = cadena.length ? cadena : frentes;
  let nx = 0;
  let ny = 0;
  for (const i of principal) {
    if (!L[i]) continue;
    nx += L[i].normal[0] * L[i].largo;
    ny += L[i].normal[1] * L[i].largo;
  }
  if (Math.hypot(nx, ny) < EPS) return 0;
  return -Math.PI / 2 - Math.atan2(ny, nx);
}

/** Un lado mira hacia atrás si su normal tiene más de 60° de componente al fondo (+y). */
const MIRA_ATRAS = 0.5;
/** Un lindero lateral sigue en el tramo siguiente si casi no quiebra: el catastro parte un mismo lindero en tramos. */
const GIRO_LATERAL = (15 * Math.PI) / 180;
/** …y si ese tramo no mira casi de frente hacia atrás (menos de 30°): eso ya es fondo. */
const LATERAL_MAX = Math.cos(Math.PI / 6);
/** Tramos más cortos que esto (esquinas recortadas, ruido del catastro) no cortan un lindero lateral. */
const TRAMO_MIN = 0.5;

/**
 * Clase de cada lado del lote ya orientado (frente abajo).
 *  - Frente: los lados elegidos.
 *  - Laterales: los linderos que salen de los extremos del frente principal, aunque el lote esté
 *    sesgado y miren en parte hacia atrás; siguen por los tramos casi alineados (menos de 15°).
 *    Antes un lindero así se tomaba como fondo y recibía el retiro posterior: el predio 2371
 *    (Itchimbía, sobre línea de fábrica, lindero a 58° del frente) salía con una franja de 3 m en
 *    un costado (corrección del 9-nov-2026).
 *  - Fondo: lo demás que mira hacia atrás; si nada mira más de 60° hacia atrás (fondo muy oblicuo),
 *    el que más mire. El resto, lateral según el lado hacia el que mira.
 */
export function clasificarLados(r: Anillo, frentes: number[], calle: boolean[]): Lado[] {
  const L = ladosBase(r);
  const n = L.length;
  const sel = new Set(frentes);
  const clase: Array<ClaseLado | null> = L.map((l) => (sel.has(l.i) ? 'frente' : null));
  const principal = cadenaPrincipal(L, sel);
  if (principal.length && principal.length < n) {
    const lateral = (desde: number, paso: 1 | -1, nombre: 'izquierda' | 'derecha') => {
      let ref: Pt | null = null;
      for (let k = 0, j = desde; k < n && clase[j] === null; k++, j = (j + paso + n) % n) {
        const l = L[j];
        if (l.largo >= TRAMO_MIN) {
          if (ref && (giro(ref, l.dir) > GIRO_LATERAL || l.normal[1] > LATERAL_MAX)) break;
          ref = l.dir;
        }
        clase[j] = nombre;
      }
    };
    // Anillo antihorario con el frente abajo: después del frente viene el lindero derecho.
    lateral((principal[principal.length - 1] + 1) % n, 1, 'derecha');
    lateral((principal[0] - 1 + n) % n, -1, 'izquierda');
  }
  const resto = L.filter((l) => clase[l.i] === null);
  for (const l of resto) if (l.normal[1] > MIRA_ATRAS) clase[l.i] = 'fondo';
  if (resto.length && !resto.some((l) => clase[l.i] === 'fondo')) {
    const masAtras = resto.reduce<LadoBase | null>((m, l) => (l.normal[1] > 0 && (!m || l.normal[1] > m.normal[1]) ? l : m), null);
    if (masAtras) clase[masAtras.i] = 'fondo';
  }
  return L.map((l) => ({
    i: l.i, a: l.a, b: l.b, largo: l.largo, normal: l.normal,
    clase: clase[l.i] ?? (l.normal[0] < 0 ? 'izquierda' : 'derecha'),
    calle: !!calle[l.i],
  }));
}

/**
 * Retiro de cada lado. Pareada (B): retiro lateral solo a la izquierda mirando desde la calle;
 * se adosa a la derecha. Continua (C) y sobre línea de fábrica (D): sin retiros laterales.
 */
export function retirosPorLado(lados: Lado[], forma: Forma, rf: number, rl: number, rp: number): number[] {
  return lados.map((l) => {
    if (l.clase === 'frente') return Math.max(0, rf);
    if (l.clase === 'fondo') return Math.max(0, rp);
    if (forma === 'A') return Math.max(0, rl);
    if (forma === 'B') return l.clase === 'izquierda' ? Math.max(0, rl) : 0;
    return 0;
  });
}

// ── Preparar y orientar ────────────────────────────────────────────────────

/** Lleva un lote en SIRES-DMQ (metros) a un marco centrado y marca qué lados dan a la calle. */
export function prepararLote(
  anilloSires: Anillo,
  opts: { frente?: number | null; manzana?: Anillo[] | null } = {},
): LoteBase {
  const crudo = antihorario(anilloSires);
  const [cx, cy] = centroide(crudo);
  const centrar = (r: Anillo): Anillo => r.map(([x, y]) => [x - cx, y - cy] as Pt);
  const base = limpiarAnillo(centrar(crudo));
  const manzana = opts.manzana ? opts.manzana.map(centrar) : null;
  const calle = ladosEnCalle(base, manzana);
  const frentes = frentePrincipal(base, { frente: opts.frente, calle });
  return { base, cx, cy, calle, frentes };
}

export function orientarLote(lb: LoteBase, frentes: number[]): LoteGeo {
  const f = frentes.length ? frentes : lb.frentes;
  const ang = anguloFrente(lb.base, f);
  const anillo = lb.base.map((p) => rotar(p, ang));
  return {
    anillo,
    lados: clasificarLados(anillo, f, lb.calle),
    marco: { cx: lb.cx, cy: lb.cy, ang },
    norte: rotar([0, 1], ang),
    real: true,
  };
}

/** Lote modelado como rectángulo frente × (área ÷ frente), centrado, frente abajo. */
export function loteRectangular(frente: number, area: number): LoteGeo {
  const F = Math.max(frente, 0.1);
  const D = Math.max(area / F, 0.1);
  const anillo: Anillo = [
    [-F / 2, -D / 2],
    [F / 2, -D / 2],
    [F / 2, D / 2],
    [-F / 2, D / 2],
  ];
  return {
    anillo,
    lados: clasificarLados(anillo, [0], [true, false, false, false]),
    marco: { cx: 0, cy: 0, ang: 0 },
    norte: [0, 1],
    real: false,
  };
}

// ── Lotes convexos: área libre exacta ──────────────────────────────────────
// En un lote convexo los retiros son paralelas a cada lindero y el área libre es la intersección
// de esos semiplanos: se recorta el polígono y el resultado es exacto (la grilla daría ±1 %).
// Los lotes cóncavos (en L, en bandera) siguen por la grilla, que mide la distancia al lindero.

export function esConvexo(r: Anillo): boolean {
  const n = r.length;
  if (n < 3) return false;
  let signo = 0;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = r[i];
    const [bx, by] = r[(i + 1) % n];
    const [cx, cy] = r[(i + 2) % n];
    const cruz = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(cruz) < 1e-9) continue;
    const s = Math.sign(cruz);
    if (signo === 0) signo = s;
    else if (s !== signo) return false;
  }
  return signo !== 0;
}

/** Sutherland–Hodgman: deja la parte del anillo a la izquierda de la recta a → b. */
export function recortar(r: Anillo, a: Pt, b: Pt): Anillo {
  const lado = (p: Pt) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  const out: Anillo = [];
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    const sp = lado(p);
    const sq = lado(q);
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) {
      const t = sp / (sp - sq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return out;
}

/** Área libre de retiros de un lote convexo (anillo antihorario); null si no queda área. */
export function libreConvexo(r: Anillo, retiros: number[]): Anillo | null {
  let p: Anillo = r.slice();
  for (let i = 0; i < r.length && p.length >= 3; i++) {
    const s = retiros[i] ?? 0;
    if (s <= 0) continue;
    const a = r[i];
    const b = r[(i + 1) % r.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || EPS;
    // Normal interior (izquierda del lado en un anillo antihorario).
    const nx = -(b[1] - a[1]) / L;
    const ny = (b[0] - a[0]) / L;
    p = recortar(p, [a[0] + nx * s, a[1] + ny * s], [b[0] + nx * s, b[1] + ny * s]);
  }
  return p.length >= 3 && areaAnillo(p) > 1e-6 ? p : null;
}

/** La parte del polígono pegada al frente (y ≤ t) que tiene el área pedida. */
export function desdeFrenteExacto(r: Anillo, area: number): Anillo {
  const total = areaAnillo(r);
  if (area >= total - 1e-9) return r;
  if (area <= 0) return [];
  const { minx, miny, maxx, maxy } = caja([r]);
  let lo = miny;
  let hi = maxy;
  let mejor: Anillo = [];
  for (let k = 0; k < 60; k++) {
    const t = (lo + hi) / 2;
    // Semiplano y ≤ t: a la izquierda de la recta que va de derecha a izquierda.
    const p = recortar(r, [maxx + 1, t], [minx - 1, t]);
    const a = p.length >= 3 ? areaAnillo(p) : 0;
    mejor = p;
    if (Math.abs(a - area) < 1e-6) break;
    if (a < area) lo = t;
    else hi = t;
  }
  return mejor;
}

// ── Grilla: área libre de retiros ──────────────────────────────────────────

export type Grilla = {
  x0: number;
  y0: number;
  h: number;
  nx: number;
  ny: number;
  dentro: Uint8Array;
  libre: Uint8Array;
  nDentro: number;
  nLibre: number;
  /** Área real del polígono ÷ área de las celdas dentro: corrige el borde de la grilla. */
  factor: number;
};

export function grilla(r: Anillo, retiros: number[], objetivo = 40000): Grilla {
  const { minx, miny, maxx, maxy } = caja([r]);
  const w = Math.max(maxx - minx, EPS);
  const alto = Math.max(maxy - miny, EPS);
  const h = Math.max(Math.sqrt((w * alto) / objetivo), 0.02);
  const nx = Math.max(1, Math.ceil(w / h));
  const ny = Math.max(1, Math.ceil(alto / h));
  const dentroM = new Uint8Array(nx * ny);
  const libreM = new Uint8Array(nx * ny);
  const n = r.length;
  const conRetiro: number[] = [];
  for (let e = 0; e < n; e++) if ((retiros[e] ?? 0) > 0) conRetiro.push(e);
  let nDentro = 0;
  let nLibre = 0;
  const xs: number[] = [];
  for (let j = 0; j < ny; j++) {
    const y = miny + (j + 0.5) * h;
    xs.length = 0;
    for (let i = 0, k = n - 1; i < n; k = i++) {
      const [xi, yi] = r[i];
      const [xk, yk] = r[k];
      if ((yi > y) !== (yk > y)) xs.push(xi + ((y - yi) * (xk - xi)) / (yk - yi));
    }
    xs.sort((a, b) => a - b);
    for (let t = 0; t + 1 < xs.length; t += 2) {
      const i0 = Math.max(0, Math.ceil((xs[t] - minx) / h - 0.5));
      const i1 = Math.min(nx - 1, Math.floor((xs[t + 1] - minx) / h - 0.5));
      for (let i = i0; i <= i1; i++) {
        const idx = j * nx + i;
        dentroM[idx] = 1;
        nDentro++;
        const x = minx + (i + 0.5) * h;
        let ok = true;
        for (let q = 0; q < conRetiro.length && ok; q++) {
          const e = conRetiro[q];
          if (distanciaSegmento([x, y], r[e], r[(e + 1) % n]) < retiros[e] - 1e-9) ok = false;
        }
        if (ok) {
          libreM[idx] = 1;
          nLibre++;
        }
      }
    }
  }
  const factor = nDentro ? areaAnillo(r) / (nDentro * h * h) : 1;
  return { x0: minx, y0: miny, h, nx, ny, dentro: dentroM, libre: libreM, nDentro, nLibre, factor };
}

/** Las `n` celdas libres más cercanas al frente: filas desde abajo; la última, centrada. */
export function celdasDesdeFrente(g: Grilla, n: number): Uint8Array {
  const m = new Uint8Array(g.nx * g.ny);
  let k = 0;
  const fila: number[] = [];
  for (let j = 0; j < g.ny && k < n; j++) {
    fila.length = 0;
    for (let i = 0; i < g.nx; i++) if (g.libre[j * g.nx + i]) fila.push(i);
    if (!fila.length) continue;
    if (k + fila.length <= n) {
      for (const i of fila) m[j * g.nx + i] = 1;
      k += fila.length;
    } else {
      const falta = n - k;
      const ini = Math.floor((fila.length - falta) / 2);
      for (let t = ini; t < ini + falta; t++) m[j * g.nx + fila[t]] = 1;
      k = n;
    }
  }
  return m;
}

/** Puntos interiores repartidos (para consultar la zonificación), a `margen` m del lindero. */
export function puntosInteriores(r: Anillo, cuantos = 9, margen = 1): Pt[] {
  const g = grilla(r, r.map(() => margen), 6000);
  const lado = Math.ceil(Math.sqrt(cuantos));
  const out: Pt[] = [];
  for (let by = 0; by < lado; by++) {
    for (let bx = 0; bx < lado; bx++) {
      const i0 = Math.floor((bx * g.nx) / lado), i1 = Math.floor(((bx + 1) * g.nx) / lado);
      const j0 = Math.floor((by * g.ny) / lado), j1 = Math.floor(((by + 1) * g.ny) / lado);
      const ci = (i0 + i1) / 2, cj = (j0 + j1) / 2;
      let mejor: Pt | null = null;
      let dmin = Infinity;
      for (let j = j0; j < j1; j++) {
        for (let i = i0; i < i1; i++) {
          if (!g.libre[j * g.nx + i]) continue;
          const d = (i - ci) ** 2 + (j - cj) ** 2;
          if (d < dmin) {
            dmin = d;
            mejor = [g.x0 + (i + 0.5) * g.h, g.y0 + (j + 0.5) * g.h];
          }
        }
      }
      if (mejor) out.push(mejor);
    }
  }
  if (!out.length) {
    const c = centroide(r);
    out.push(dentro(c, r) ? c : r[0]);
  }
  return out.slice(0, cuantos);
}

// ── Contornos de una máscara de celdas ─────────────────────────────────────

/**
 * Contorno de un conjunto de celdas: aristas de borde con la celda llena a la izquierda,
 * encadenadas en anillos (exteriores antihorarios, huecos horarios). En un vértice de silla
 * (dos celdas que solo se tocan en la esquina) gira a la izquierda: quedan dos anillos simples.
 * Al final se suaviza la escalera de la grilla.
 */
export function contornos(mask: Uint8Array, g: Pick<Grilla, 'x0' | 'y0' | 'h' | 'nx' | 'ny'>): Anillo[] {
  const { nx, ny } = g;
  const W = nx + 1;
  const lleno = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny && mask[j * nx + i] === 1;
  const desde: number[] = [];
  const hasta: number[] = [];
  const salida = new Map<number, number[]>();
  const agregar = (a: number, b: number) => {
    const id = desde.length;
    desde.push(a);
    hasta.push(b);
    const l = salida.get(a);
    if (l) l.push(id);
    else salida.set(a, [id]);
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      if (!lleno(i, j)) continue;
      if (!lleno(i, j - 1)) agregar(j * W + i, j * W + i + 1);
      if (!lleno(i + 1, j)) agregar(j * W + i + 1, (j + 1) * W + i + 1);
      if (!lleno(i, j + 1)) agregar((j + 1) * W + i + 1, (j + 1) * W + i);
      if (!lleno(i - 1, j)) agregar((j + 1) * W + i, j * W + i);
    }
  }
  const dir = (e: number): Pt => [(hasta[e] % W) - (desde[e] % W), Math.floor(hasta[e] / W) - Math.floor(desde[e] / W)];
  const usada = new Uint8Array(desde.length);
  const xy = (v: number): Pt => [g.x0 + (v % W) * g.h, g.y0 + Math.floor(v / W) * g.h];
  const anillos: Anillo[] = [];
  for (let e0 = 0; e0 < desde.length; e0++) {
    if (usada[e0]) continue;
    const vs: number[] = [];
    let e = e0;
    for (;;) {
      usada[e] = 1;
      vs.push(desde[e]);
      const cand = (salida.get(hasta[e]) ?? []).filter((c) => !usada[c]);
      if (!cand.length) break;
      if (cand.length === 1) {
        e = cand[0];
        continue;
      }
      const [dx, dy] = dir(e);
      e = cand.find((c) => {
        const [cx, cy] = dir(c);
        return dx * cy - dy * cx > 0;
      }) ?? cand[0];
    }
    if (vs.length >= 4) anillos.push(vs.map(xy));
  }
  return anillos
    .map((r) => suavizar(r, g.h))
    .filter((r) => r.length >= 3 && areaAnillo(r) > g.h * g.h * 0.5);
}

/** Quita los vértices colineales de la escalera y la aplana (RDP a 0,75 celdas). */
function suavizar(r: Anillo, h: number): Anillo {
  const signo = Math.sign(areaFirmada(r));
  const p = limpiarSinOrientar(r, h * 0.75);
  // limpiarAnillo deja todo antihorario; un hueco debe seguir horario.
  return Math.sign(areaFirmada(p)) === signo ? p : [...p].reverse();
}

function limpiarSinOrientar(r: Anillo, tol: number): Anillo {
  const q = limpiarAnillo(r, tol);
  return q.length >= 3 ? q : r;
}

// ── Cálculo normativo ──────────────────────────────────────────────────────

const num = (v: number) => (Number.isFinite(v) ? v : 0);

export function calcular(e: Entradas, lote: LoteGeo, g: Grilla): Resultado {
  const A = Math.max(num(e.area), 0);
  const F = Math.max(num(e.frente), 0.1);
  const af = Math.min(Math.max(num(e.afect), 0), A);
  const util = Math.max(A - af, 0);
  // La afectación se descuenta en proporción del área libre (no se sabe dónde cae).
  const k = A > 0 ? util / A : 0;
  const { miny, maxy } = caja([lote.anillo]);
  const fondo = maxy - miny;
  const areaPoligono = areaAnillo(lote.anillo);
  const celda = g.h * g.h * g.factor;
  // Lote convexo: área libre exacta (recorte por las paralelas de retiro). Cóncavo: la grilla.
  const convexo = esConvexo(lote.anillo);
  const libreExacto = convexo ? libreConvexo(lote.anillo, retirosPorLado(lote.lados, e.forma, num(e.rf), num(e.rl), num(e.rp))) : null;
  const areaLibre = (convexo ? (libreExacto ? areaAnillo(libreExacto) : 0) : g.nLibre * celda) * k;

  // Franja de protección o servidumbre (quebrada, ducto, alta tensión): no toca el COS, que sigue sobre
  // el área útil; solo quita espacio donde implantar. Área aprovechable = área libre de retiros menos la
  // franja (RTAU T2 §1.2.13). Sin su ubicación se descuenta entera: supuesto conservador, como si la franja
  // no cayera sobre los retiros. Regla del 26-ago-2026 (memoria reference_cos_sobre_area_del_lote).
  const franja = Math.min(Math.max(num(e.franja), 0), util);
  const aprovechable = Math.max(areaLibre - franja, 0);

  const cospb = num(e.cospb) / 100;
  const pisos = Math.max(Math.round(num(e.pisos)), 0);
  const costot = (num(e.costot) || num(e.cospb) * pisos) / 100;
  const huellaCOS = util * cospb;
  const huella = Math.min(huellaCOS, aprovechable);
  // Si la huella del COS PB no cabe, el lote no agota su COS: con franja, la salida es el adosamiento.
  const limPB: Resultado['limPB'] = huellaCOS <= aprovechable + 0.01 ? 'COS PB' : franja > 0 ? 'franja' : 'retiros';

  const totCOS = util * costot;
  const fl: number[] = [];
  let acc = 0;
  for (let i = 0; i < pisos; i++) {
    const a = Math.max(Math.min(huella, totCOS - acc), 0);
    fl.push(a);
    acc += a;
  }

  const pmax = Math.max(Math.round(num(e.pmax)), 0);
  const cosmax = num(e.cosmax) / 100;
  const ext: number[] = [];
  let accM = acc;
  if (pmax > pisos) {
    const capM = cosmax ? util * cosmax : Infinity;
    for (let i = pisos; i < pmax; i++) {
      const a = Math.max(Math.min(huella, capM - accM), 0);
      ext.push(a);
      accM += a;
    }
  }

  const alt = num(e.altura);
  const hp = num(e.hp) || (alt && pisos ? alt / pisos : 3);

  // Geometría: cada piso toma la parte del área libre más cercana al frente hasta su área
  // (exacta en lotes convexos; en los cóncavos, las celdas de la grilla).
  const cache = new Map<string, Anillo[]>();
  const anillosDe = (area: number): Anillo[] => {
    if (area <= 0 || k <= 0) return [];
    if (convexo) {
      if (!libreExacto) return [];
      const clave = (area / k).toFixed(3);
      if (!cache.has(clave)) {
        const r = desdeFrenteExacto(libreExacto, area / k);
        cache.set(clave, r.length >= 3 ? [r] : []);
      }
      return cache.get(clave)!;
    }
    if (celda <= 0) return [];
    const n = Math.min(g.nLibre, Math.round(area / (celda * k)));
    const clave = String(n);
    if (!cache.has(clave)) cache.set(clave, n >= g.nLibre ? contornos(g.libre, g) : contornos(celdasDesdeFrente(g, n), g));
    return cache.get(clave)!;
  };
  const libre = convexo ? (libreExacto ? [libreExacto] : []) : g.nLibre ? contornos(g.libre, g) : [];
  const pisosGeo: PisoGeo[] = [
    ...fl.map((a, i) => ({ n: i + 1, area: a, max: false, anillos: anillosDe(a) })),
    ...ext.map((a, i) => ({ n: pisos + i + 1, area: a, max: true, anillos: anillosDe(a) })),
  ];

  return {
    A, F, af, util, fondo, forma: e.forma, rf: num(e.rf), rl: num(e.rl), rp: num(e.rp),
    areaPoligono, areaLibre, franja, aprovechable, huellaCOS, huella, limPB, cospb, costot, pisos, totCOS, fl, total: acc,
    ext, extra: accM - acc, pmax, hp, alt: alt || pisos * hp, ef: num(e.ef) / 100, libre, pisosGeo,
  };
}

// ── Lo que llama api/cabida.ts ─────────────────────────────────────────────

/** Al milímetro: la respuesta pesa menos y nada de lo que se dibuja cambia. */
function redondear<T>(v: T): T {
  if (typeof v === 'number') return (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : 0) as T;
  if (Array.isArray(v)) return v.map(redondear) as T;
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = redondear(x);
    return o as T;
  }
  return v;
}

/**
 * Lote del catastro (SIRES-DMQ) → lote centrado y limpio, qué lados dan a la calle, el frente por
 * defecto y los puntos interiores (en SIRES) para consultar la zonificación del PUGS.
 */
export function prepararCabida(anillo: Anillo, opts: { frente?: number | null; manzana?: Anillo[] | null } = {}): Preparado {
  const lote = prepararLote(anillo, opts);
  const marco = { cx: lote.cx, cy: lote.cy, ang: 0 };
  return redondear({ lote, puntos: puntosInteriores(lote.base).map((p) => aSires(p, marco)) });
}

/** La cabida con la forma real (o el rectángulo frente × fondo si no hay forma) y sus dibujos. */
export function calcularCabida(p: PedidoCalculo): Calculado {
  const e = p.entradas;
  const lote = p.lote ? orientarLote(p.lote, p.frentes) : loteRectangular(num(e.frente) || 1, num(e.area) || 1);
  const g = grilla(lote.anillo, retirosPorLado(lote.lados, e.forma, num(e.rf), num(e.rl), num(e.rp)));
  return redondear({ lote, res: calcular(e, lote, g) });
}
