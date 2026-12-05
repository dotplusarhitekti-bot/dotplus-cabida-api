/* ============================================================================
   Cabida · trazo de las afectaciones en el plano (página e informe PDF)
   Los trazos llegan de api/afectaciones.ts en SIRES-DMQ, recortados a 40 m del
   lote. Aquí se llevan al marco local del lote (frente abajo) y se decide cuánto
   se abre el dibujo para mostrarlos. Solo con la forma real del lote: el
   rectángulo frente × fondo no tiene ubicación. Sin React y sin DOM.
   ============================================================================ */
import { type Anillo, type LoteGeo, type Pt, aLocal, caja } from './geometria';
import type { Afectacion } from './calculo';

export type TrazoAfectacion = { tipo: string; titulo: string; nivel: Afectacion['nivel']; lineas: Pt[][]; areas: Anillo[] };

export const trazosDe = (lista: Afectacion[]): TrazoAfectacion[] =>
  lista.filter((a) => a.trazo).map((a) => ({ tipo: a.tipo, titulo: a.titulo, nivel: a.nivel, lineas: a.trazo!.lineas, areas: a.trazo!.areas }));

/** Los trazos al marco local del lote; vacío si el lote es el rectángulo. */
export function trazosLocales(lote: LoteGeo, trazos: TrazoAfectacion[]): TrazoAfectacion[] {
  if (!lote.real) return [];
  const local = (p: Pt) => aLocal(p, lote.marco);
  return trazos.map((t) => ({ ...t, lineas: t.lineas.map((l) => l.map(local)), areas: t.areas.map((r) => r.map(local)) }));
}

/** Cuánto se abre el dibujo alrededor del lote para que se vean los trazos cercanos (m): de 5 a 15. */
export function margenTrazos(lote: LoteGeo, hay: boolean): number {
  if (!hay) return 0;
  const { minx, miny, maxx, maxy } = caja([lote.anillo]);
  return Math.min(Math.max(0.3 * Math.max(maxx - minx, maxy - miny), 5), 15);
}
