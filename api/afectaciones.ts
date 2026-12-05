import type { VercelRequest, VercelResponse } from '@vercel/node';
import { cors } from './_cabida/cors.js';
import { detectarAfectaciones } from './_cabida/afectaciones.js';
import type { PedidoAfectaciones, TextosIRM } from '../src/cabida/calculo.js';
import type { Anillo } from '../src/cabida/geometria.js';

// ─────────────────────────────────────────────────────────────────────────────
// /api/afectaciones · afectaciones del lote para la herramienta de cabida (/cabida).
//
// La página manda, por POST en JSON, { anillo, irm }: el lote del catastro (SIRES-DMQ) y, si
// subió el IRM, el texto de sus secciones de afectaciones, vías y observaciones (nada de la ficha
// del titular). El servidor consulta las capas del PUGS 2024 en GeoQuito, lee el IRM y devuelve
// cada afectación explicada (api/_cabida/afectaciones.ts). El catálogo no viaja al navegador.
// El texto del IRM solo se lee: no se guarda ni se registra.
// Es un endpoint público: el lote debe caer en el DMQ y medir menos de 3 km de lado, para que
// nadie barra media ciudad a nombre de la herramienta.
// ─────────────────────────────────────────────────────────────────────────────

const MAX_VERTICES = 600;
const MAX_LINEAS = 60;
const MAX_TEXTO = 600;
/** El DMQ en SIRES-DMQ, con holgura. */
const X_DMQ: [number, number] = [380_000, 620_000];
const Y_DMQ: [number, number] = [9_850_000, 10_120_000];
const LADO_MAX = 3000;

const objeto = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function anilloValido(v: unknown): Anillo | string {
  if (!Array.isArray(v) || v.length < 3 || v.length > MAX_VERTICES) return `el lote debe tener de 3 a ${MAX_VERTICES} vértices`;
  const out: Anillo = [];
  for (const p of v) {
    if (!Array.isArray(p) || p.length !== 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return 'vértice no válido';
    if (p[0] < X_DMQ[0] || p[0] > X_DMQ[1] || p[1] < Y_DMQ[0] || p[1] > Y_DMQ[1]) return 'el lote no está en el Distrito Metropolitano de Quito';
    out.push([p[0], p[1]]);
  }
  const xs = out.map((p) => p[0]);
  const ys = out.map((p) => p[1]);
  if (Math.max(...xs) - Math.min(...xs) > LADO_MAX || Math.max(...ys) - Math.min(...ys) > LADO_MAX) return 'el lote es demasiado grande';
  return out;
}

function lineas(v: unknown): string[] | null {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > MAX_LINEAS || !v.every((s) => typeof s === 'string')) return null;
  return (v as string[]).map((s) => s.slice(0, MAX_TEXTO));
}

/** El pedido normalizado, o el motivo del rechazo (texto). */
export function validarAfectaciones(body: unknown): PedidoAfectaciones | string {
  const o = objeto(body);
  if (!o) return 'pedido vacío';
  let anillo: Anillo | null = null;
  if (o.anillo != null) {
    const a = anilloValido(o.anillo);
    if (typeof a === 'string') return a;
    anillo = a;
  }
  let irm: TextosIRM | null = null;
  if (o.irm != null) {
    const t = objeto(o.irm);
    if (!t) return 'texto del IRM no válido';
    const afectaciones = lineas(t.afectaciones);
    const vias = lineas(t.vias);
    const observaciones = lineas(t.observaciones);
    if (!afectaciones || !vias || !observaciones) return 'texto del IRM no válido';
    irm = { afectaciones, vias, observaciones };
  }
  if (!anillo && !irm) return 'falta el lote o el IRM';
  return { anillo, irm };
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
  res.setHeader('Cache-Control', 'no-store');
  const p = validarAfectaciones(body);
  if (typeof p === 'string') return res.status(400).json({ error: p });
  try {
    return res.status(200).json(await detectarAfectaciones(p));
  } catch (e) {
    console.error('[afectaciones]', e);
    return res.status(500).json({ error: 'No se pudieron revisar las afectaciones' });
  }
}
