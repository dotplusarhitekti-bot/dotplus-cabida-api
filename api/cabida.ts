import type { VercelRequest, VercelResponse } from '@vercel/node';
import { cors } from './_cabida/cors.js';
import { calcularCabida, prepararCabida } from './_cabida/motor.js';
import type { Entradas, PedidoCalculo } from '../src/cabida/calculo.js';
import type { Anillo, Forma, LoteBase } from '../src/cabida/geometria.js';

// ─────────────────────────────────────────────────────────────────────────────
// /api/cabida · el motor de la herramienta de cabida (/cabida), en el servidor.
//
// Desde el 9-nov-2026 el cálculo no viaja al navegador, para que no se pueda copiar desde el
// código de la página (decisión de José). La página manda, por POST en JSON:
//   { accion: 'preparar', anillo, frente, manzana }
//       → el lote del catastro limpio y centrado, qué lados dan a la calle, el frente por
//         defecto y los puntos (SIRES-DMQ) para consultar la zonificación del PUGS.
//   { accion: 'calcular', lote, frentes, entradas }
//       → el lote orientado con la clase de cada lado y la cabida con sus dibujos.
// Es un endpoint público: todo se valida y se acota antes de calcular.
// ─────────────────────────────────────────────────────────────────────────────

/** Vértices de un lote: los reales del catastro tienen decenas. */
const MAX_VERTICES = 600;
/** Vértices de la manzana, sumando todos sus anillos. */
const MAX_MANZANA = 20_000;
const COORD_MAX = 1e8;

/** Tope de cada dato de la norma: lo absurdo se recorta en vez de calcularse. */
const TOPES: Record<Exclude<keyof Entradas, 'forma'>, number> = {
  area: 1e7, frente: 1e4, afect: 1e7, franja: 1e7, cospb: 1000, costot: 100_000, pisos: 200, altura: 2000,
  lotemin: 1e7, frentemin: 1e4, rf: 1e4, rl: 1e4, rp: 1e4, rb: 1e4, pmax: 200, cosmax: 100_000, ef: 1000, hp: 100,
};
const FORMAS: Forma[] = ['A', 'B', 'C', 'D'];

export type PedidoCabida =
  | { accion: 'preparar'; anillo: Anillo; frente: number | null; manzana: Anillo[] | null }
  | ({ accion: 'calcular' } & PedidoCalculo);

const esNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const objeto = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function anilloValido(v: unknown, max: number): Anillo | null {
  if (!Array.isArray(v) || v.length < 3 || v.length > max) return null;
  const out: Anillo = [];
  for (const p of v) {
    if (!Array.isArray(p) || p.length !== 2 || !esNum(p[0]) || !esNum(p[1])) return null;
    if (Math.abs(p[0]) > COORD_MAX || Math.abs(p[1]) > COORD_MAX) return null;
    out.push([p[0], p[1]]);
  }
  return out;
}

function indicesValidos(v: unknown, n: number): number[] | null {
  if (!Array.isArray(v) || v.length > n) return null;
  if (!v.every((i) => Number.isInteger(i) && i >= 0 && i < n)) return null;
  return [...new Set(v as number[])];
}

function loteValido(v: unknown): LoteBase | null {
  const o = objeto(v);
  if (!o) return null;
  const base = anilloValido(o.base, MAX_VERTICES);
  if (!base || !esNum(o.cx) || !esNum(o.cy) || Math.abs(o.cx) > COORD_MAX || Math.abs(o.cy) > COORD_MAX) return null;
  if (!Array.isArray(o.calle) || o.calle.length !== base.length || !o.calle.every((c) => typeof c === 'boolean')) return null;
  const frentes = indicesValidos(o.frentes, base.length);
  if (!frentes) return null;
  return { base, cx: o.cx, cy: o.cy, calle: o.calle as boolean[], frentes };
}

function entradasValidas(v: unknown): Entradas | string {
  const o = objeto(v);
  if (!o) return 'faltan los datos del cálculo';
  if (!FORMAS.includes(o.forma as Forma)) return 'forma de ocupación no válida';
  const e = { forma: o.forma as Forma } as Entradas;
  for (const [k, tope] of Object.entries(TOPES) as Array<[Exclude<keyof Entradas, 'forma'>, number]>) {
    const x = o[k];
    if (!esNum(x)) return `dato no válido: ${k}`;
    e[k] = Math.min(Math.max(x, 0), tope);
  }
  return e;
}

/** El pedido normalizado, o el motivo del rechazo (texto). */
export function validarPedido(body: unknown): PedidoCabida | string {
  const o = objeto(body);
  if (!o) return 'pedido vacío';
  if (o.accion === 'preparar') {
    const anillo = anilloValido(o.anillo, MAX_VERTICES);
    if (!anillo) return `el lote debe tener de 3 a ${MAX_VERTICES} vértices`;
    let manzana: Anillo[] | null = null;
    if (o.manzana != null) {
      if (!Array.isArray(o.manzana)) return 'manzana no válida';
      manzana = [];
      let total = 0;
      for (const r of o.manzana) {
        const a = anilloValido(r, MAX_MANZANA);
        if (!a) return 'manzana no válida';
        total += a.length;
        if (total > MAX_MANZANA) return 'manzana demasiado grande';
        manzana.push(a);
      }
    }
    const frente = esNum(o.frente) ? Math.min(Math.max(o.frente, 0), TOPES.frente) : null;
    return { accion: 'preparar', anillo, frente, manzana };
  }
  if (o.accion === 'calcular') {
    const entradas = entradasValidas(o.entradas);
    if (typeof entradas === 'string') return entradas;
    if (o.lote == null) return { accion: 'calcular', lote: null, frentes: [], entradas };
    const lote = loteValido(o.lote);
    if (!lote) return 'lote no válido';
    const frentes = indicesValidos(o.frentes, lote.base.length);
    if (!frentes) return 'frentes no válidos';
    return { accion: 'calcular', lote, frentes, entradas };
  }
  return 'acción no válida';
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (cors(req, res, 'POST')) return;
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'solo POST' });
  }
  let body: unknown = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = null;
    }
  }
  const p = validarPedido(body);
  res.setHeader('Cache-Control', 'no-store');
  if (typeof p === 'string') return res.status(400).json({ error: p });
  try {
    const salida = p.accion === 'preparar'
      ? prepararCabida(p.anillo, { frente: p.frente, manzana: p.manzana })
      : calcularCabida(p);
    return res.status(200).json(salida);
  } catch (e) {
    console.error(`[cabida] ${p.accion}:`, e);
    return res.status(500).json({ error: 'No se pudo calcular' });
  }
}
