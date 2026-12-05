/* ============================================================================
   Cabida · valores de "Datos para el cálculo"
   ----------------------------------------------------------------------------
   Arma los valores del formulario (y de dónde sale cada uno: IRM, PUGS, catastro,
   derivado, supuesto) a partir de la ficha del predio y de su zonificación, y de
   ahí el pedido al motor (api/cabida.ts). Sin React: vite.config.ts lo usa para
   dejar calculado el ejemplo con el que abre la página, con el mismo pedido que
   armaría la página.
   ============================================================================ */
import { type Entradas, type PedidoCalculo, RETIROS_POR_FORMA, decodificar } from './calculo';
import type { Forma, LoteBase } from './geometria';
import type { ZonaNormativa } from './irm';
import { EJEMPLO_FICHA } from './datos';

export type Origen = 'ejemplo' | 'predio' | 'irm';
export type FuenteDato = 'irm' | 'pugs' | 'catastro' | 'derivado' | 'supuesto' | 'ejemplo' | 'manual';
export type AreaSrc = 'esc' | 'graf' | 'lev' | 'man';

export const CAMPOS = ['area', 'frente', 'afect', 'franja', 'cod', 'forma', 'cospb', 'costot', 'pisos', 'altura', 'lotemin', 'frentemin', 'rf', 'rl', 'rp', 'rb', 'pmax', 'cosmax', 'ef', 'hp'] as const;
export type Campo = (typeof CAMPOS)[number];
export type Valores = Record<Campo, string>;
export type Fuentes = Partial<Record<Campo, FuenteDato>>;

export type Ficha = {
  predio: string | null;
  clave: string | null;
  direccion: string | null;
  barrio: string | null;
  parroquia: string | null;
  admzonal: string | null;
  clasificacion: string | null;
  fecha: string | null;
  areaEscritura: number | null;
  areaGrafica: number | null;
  areaLevantamiento: number | null;
  frente: number | null;
  avaluoTotal: number | null;
  horizontal: boolean;
  /** Secciones del IRM tal como vienen (vacías si no se subió). */
  afectaciones: string[];
  vias: string[];
  observaciones: string[];
};

export const FICHA_EJEMPLO: Ficha = {
  ...EJEMPLO_FICHA,
  admzonal: null,
  fecha: null,
  horizontal: false,
  afectaciones: [],
  vias: [],
  observaciones: [],
};

export const VACIO = Object.fromEntries(CAMPOS.map((c) => [c, ''])) as Valores;

export const num = (s: string) => {
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : 0;
};

export function areaDe(f: Ficha, src: AreaSrc): number | null {
  if (src === 'esc') return f.areaEscritura ?? f.areaGrafica;
  if (src === 'graf') return f.areaGrafica ?? f.areaEscritura;
  if (src === 'lev') return f.areaLevantamiento;
  return null;
}

export const fuenteDeOrigen = (o: Origen): FuenteDato => (o === 'irm' ? 'irm' : o === 'predio' ? 'catastro' : 'ejemplo');

export function valoresDeZona(z: ZonaNormativa | undefined, fz: FuenteDato): { v: Partial<Valores>; f: Fuentes } {
  const v: Partial<Valores> = {};
  const f: Fuentes = {};
  const campos: Campo[] = ['cod', 'forma', 'cospb', 'costot', 'pisos', 'altura', 'lotemin', 'frentemin', 'rf', 'rl', 'rp', 'rb', 'pmax', 'cosmax'];
  for (const c of campos) {
    v[c] = '';
    f[c] = undefined;
  }
  if (!z) return { v, f };
  const pick = (k: Campo, val: number | string | null | undefined, dv: number | string | null | undefined, fdv: FuenteDato = 'derivado') => {
    if (val != null && val !== '') {
      v[k] = String(val);
      f[k] = fz;
    } else if (dv != null && dv !== '') {
      v[k] = String(dv);
      f[k] = fdv;
    }
  };
  const d = decodificar(z.zona);
  const forma: Forma = z.forma ?? d?.forma ?? 'A';
  v.cod = z.zona || z.codigo || '';
  f.cod = fz;
  pick('forma', z.forma, forma, d?.forma ? 'derivado' : 'supuesto');
  pick('cospb', z.cospb, d?.cospb);
  // En el PUGS el COS total no viene: es COS PB × pisos.
  pick('costot', fz === 'pugs' ? null : z.costot, z.costot ?? d?.costot);
  pick('pisos', z.pisos, d?.pisos);
  const pisos = z.pisos ?? d?.pisos ?? null;
  pick('altura', z.altura, pisos != null ? pisos * 4 : null, 'supuesto');
  pick('lotemin', z.lotemin, d?.lotemin);
  pick('frentemin', z.frentemin, null);
  const r = RETIROS_POR_FORMA[forma] ?? [0, 0, 0];
  pick('rf', z.rf, r[0], 'supuesto');
  pick('rl', z.rl, r[1], 'supuesto');
  pick('rp', z.rp, r[2], 'supuesto');
  pick('rb', z.rb, 6, 'supuesto');
  pick('pmax', z.max?.pisos, null);
  pick('cosmax', fz === 'pugs' ? null : z.max?.costot, z.max?.costot ?? null);
  return { v, f };
}

export function armarValores(ficha: Ficha, z: ZonaNormativa | undefined, fz: FuenteDato, origen: Origen, src: AreaSrc) {
  const valores: Valores = { ...VACIO };
  const fuentes: Fuentes = {};
  const area = areaDe(ficha, src);
  if (area != null) {
    valores.area = String(Math.round(area * 100) / 100);
    fuentes.area = fuenteDeOrigen(origen);
  }
  if (ficha.frente) {
    valores.frente = String(ficha.frente);
    fuentes.frente = fuenteDeOrigen(origen);
  } else if (area) {
    valores.frente = Math.sqrt(area).toFixed(2);
    fuentes.frente = 'supuesto';
  }
  valores.afect = '0';
  valores.franja = '0';
  valores.ef = '80';
  const zona = valoresDeZona(z, fz);
  return { valores: { ...valores, ...zona.v } as Valores, fuentes: { ...fuentes, ...zona.f } };
}

export const formaDe = (v: Valores): Forma => (['A', 'B', 'C', 'D'].includes(v.forma) ? v.forma : 'A') as Forma;

export const entradasDe = (v: Valores): Entradas => ({
  area: num(v.area), frente: num(v.frente), afect: num(v.afect), franja: num(v.franja), forma: formaDe(v),
  cospb: num(v.cospb), costot: num(v.costot), pisos: num(v.pisos), altura: num(v.altura),
  lotemin: num(v.lotemin), frentemin: num(v.frentemin), rf: num(v.rf), rl: num(v.rl), rp: num(v.rp),
  rb: num(v.rb), pmax: num(v.pmax), cosmax: num(v.cosmax), ef: num(v.ef), hp: num(v.hp),
});

/** Pedido al motor: con forma real va el lote preparado; sin ella, el motor usa el rectángulo frente × fondo. */
export function pedidoCalculo(loteBase: LoteBase | null, formaReal: boolean, frentes: number[], v: Valores): PedidoCalculo {
  const real = formaReal && !!loteBase;
  return { lote: real ? loteBase : null, frentes: real ? frentes : [], entradas: entradasDe(v) };
}
