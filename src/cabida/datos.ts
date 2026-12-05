/* ============================================================================
   Cabida · datos fijos de la herramienta de doT+ Architects: servidor, ejemplo y contacto.
   ============================================================================ */
import type { Anillo } from './geometria';
import type { ZonaNormativa } from './irm';

/** Donde viven las funciones (Vercel) y los archivos de la herramienta. */
export const API: string =
  (typeof window !== 'undefined' && (window as { CABIDA_API?: string }).CABIDA_API) || 'https://dotplus-cabida.vercel.app';

/** WhatsApp de doT+ Architects. */
export const WA_NUMBER = '593998547247';
export const WA_VISIBLE = '+593 99 854 7247';

/** Opciones del formulario del informe. */
export const RELACIONES: Array<{ valor: string; texto: string }> = [
  { valor: 'propietario', texto: 'Soy el propietario' },
  { valor: 'comprador', texto: 'Quiero comprarlo' },
  { valor: 'asesor', texto: 'Asesoro a un cliente' },
  { valor: 'otro', texto: 'Otro' },
];

export const CONTACTO = {
  web: 'dotplusarchitects.com',
  pagina: 'dotplusarchitects.com/Principal/Cabida',
  instagram: '@dotplusarchitects',
  ciudad: 'Quito, Ecuador',
};

/** Lote ficticio del ejemplo: un cuadrilátero algo irregular de unos 742 m² gráficos. */
export const EJEMPLO_LOTE: Anillo = [
  [0, 0],
  [19, 0],
  [21, 35],
  [-1.5, 36.5],
];
export const EJEMPLO_ZONA: ZonaNormativa = {
  codigo: 'A8 (A603-35)',
  zona: 'A603-35',
  uso: '(RUB-3) Residencial Urbano de Baja Densidad tipo 3',
  lotemin: 600,
  frentemin: 15,
  cospb: 35,
  costot: 105,
  forma: 'A',
  formaTxt: 'Aislada',
  rf: 5,
  rl: 3,
  rp: 3,
  rb: 6,
  altura: 12,
  pisos: 3,
  max: { codigo: null, pisos: null, altura: null, costot: null },
  valida: true,
};

export const EJEMPLO_FICHA = {
  predio: 'Ejemplo',
  clave: null as string | null,
  direccion: 'Lote ficticio de demostración',
  parroquia: '—',
  barrio: '—',
  clasificacion: '(SU) Suelo Urbano',
  areaEscritura: 750,
  areaGrafica: 742,
  areaLevantamiento: null as number | null,
  frente: 19,
  avaluoTotal: null as number | null,
};
