/* ============================================================================
   Cabida · datos del cálculo (página y servidor)
   ----------------------------------------------------------------------------
   Tipos de lo que entra al motor y de lo que devuelve (y de las afectaciones que
   devuelve api/afectaciones.ts), las tablas de normativa que la página muestra
   como supuestos (retiros por forma, código anterior) y el formato de números.
   El cálculo en sí (huella, pisos, dibujos) lo hace api/_cabida/motor.ts en el
   servidor, y la detección de afectaciones, api/_cabida/afectaciones.ts.
   ============================================================================ */
import type { Anillo, Forma, LoteBase, LoteGeo, Pt } from './geometria';

export type Entradas = {
  area: number;
  frente: number;
  /** Área que no cuenta para el COS: otra zonificación o franja ya expropiada para una vía (m²). */
  afect: number;
  /** Área en franjas de protección o servidumbres (m²): no toca el COS, solo dónde se construye. */
  franja: number;
  forma: Forma;
  cospb: number;     // %
  costot: number;    // %
  pisos: number;
  altura: number;    // m
  lotemin: number;
  frentemin: number;
  rf: number;
  rl: number;
  rp: number;
  rb: number;
  pmax: number;
  cosmax: number;    // %
  ef: number;        // % eficiencia vendible
  hp: number;        // m entrepiso (0 = automático)
};

export type PisoGeo = { n: number; area: number; max: boolean; anillos: Anillo[] };

export type Resultado = {
  A: number;
  F: number;
  af: number;
  util: number;
  fondo: number;
  forma: Forma;
  rf: number;
  rl: number;
  rp: number;
  areaPoligono: number;
  /** Área libre de retiros (descontada la parte con otra zonificación). */
  areaLibre: number;
  /** Franja de protección ingresada (m²). */
  franja: number;
  /** Área aprovechable: el área libre de retiros menos la franja (RTAU T2 §1.2.13). */
  aprovechable: number;
  huellaCOS: number;
  huella: number;
  limPB: 'COS PB' | 'retiros' | 'franja';
  cospb: number;
  costot: number;
  pisos: number;
  totCOS: number;
  fl: number[];
  total: number;
  ext: number[];
  extra: number;
  pmax: number;
  hp: number;
  alt: number;
  ef: number;
  libre: Anillo[];
  pisosGeo: PisoGeo[];
};

// ── Lo que viaja entre la página y api/cabida.ts ───────────────────────────

/** Lote del catastro ya preparado y los puntos (SIRES-DMQ) para consultar la zonificación del PUGS. */
export type Preparado = { lote: LoteBase; puntos: Pt[] };
/** El lote preparado (null = rectángulo frente × fondo), los lados marcados como frente y la norma. */
export type PedidoCalculo = { lote: LoteBase | null; frentes: number[]; entradas: Entradas };
/** El lote orientado con la clase de cada lado y la cabida con sus dibujos. */
export type Calculado = { lote: LoteGeo; res: Resultado };

// ── Lo que viaja entre la página y api/afectaciones.ts ─────────────────────

/** Secciones del IRM que se leen para buscar afectaciones (texto, sin datos del titular). */
export type TextosIRM = { afectaciones: string[]; vias: string[]; observaciones: string[] };
export type PedidoAfectaciones = { anillo: Anillo | null; irm: TextosIRM | null };

/**
 * Una afectación del lote, ya explicada. `cruza`: toca o atraviesa el lote; `franja`: pasa fuera,
 * pero su franja de protección (o el ancho de la vía) llega al lote; `cerca`: pasa cerca sin
 * llegar; `irm`: la registra el IRM.
 */
export type Afectacion = {
  /** Clave del catálogo (quebrada, oleoducto, via-proyectada…): la usa la nota del lead. */
  tipo: string;
  titulo: string;
  /** Para el WhatsApp: "un oleoducto", "una quebrada". */
  corto: string;
  relacion: 'cruza' | 'franja' | 'cerca' | 'irm';
  /** Qué cambia en la cabida: dónde se construye (franja), el área del lote (vial), el permiso (riesgo), la altura o el uso. */
  clase: 'franja' | 'vial' | 'riesgo' | 'altura' | 'protegida';
  /** Metros del lote a la afectación (0 si lo toca; null si solo la registra el IRM). */
  distancia: number | null;
  nivel: 'alto' | 'medio' | 'bajo';
  /** Dónde está respecto al lote. */
  detalle: string;
  /** Qué cambia en la cabida. */
  efecto: string;
  /** Con qué ayuda doT+ (sin código ni precio). */
  servicio: string;
  /** Quién la emite o la resuelve. */
  entidad: string;
  fuente: 'geoquito' | 'irm' | 'ambos';
  /** La frase del IRM que la registra. */
  cita?: string;
  /** Trazo en SIRES-DMQ, recortado a la vecindad del lote: ejes de ductos y vías, bordes de quebradas. */
  trazo?: { lineas: Pt[][]; areas: Anillo[] };
};

export type Afectaciones = {
  lista: Afectacion[];
  /** Cómo respondió GeoQuito: 'no-consultado' cuando no hay forma del lote (IRM sin catastro). */
  geoquito: 'ok' | 'parcial' | 'sin-respuesta' | 'no-consultado';
};

// ── Código de zonificación (nomenclatura anterior: A603-35) ────────────────
// Supuestos que la página muestra en "Datos para el cálculo" cuando el IRM o el PUGS no los traen.

export const RETIROS_POR_FORMA: Record<Forma, [number, number, number]> = {
  A: [5, 3, 3],
  B: [5, 3, 3],
  C: [5, 0, 3],
  D: [0, 0, 3],
};

export function decodificar(code: string | undefined | null) {
  const m = /([A-Z])\s*(\d{1,2})(\d{2})\s*-\s*(\d{1,3})/i.exec(code || '');
  if (!m) return null;
  const L = m[1].toUpperCase() as Forma;
  const p = +m[3];
  const c = +m[4];
  return { forma: L, lotemin: +m[2] * 100, pisos: p, cospb: c, costot: c * p };
}

// ── Formato (Ecuador: punto de miles, coma decimal) ────────────────────────

export const fmt = (x: number | null | undefined, d = 0) =>
  (Number.isFinite(x as number) ? (x as number) : 0).toLocaleString('es-EC', { minimumFractionDigits: d, maximumFractionDigits: d });
