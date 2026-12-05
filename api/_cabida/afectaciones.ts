/* ============================================================================
   Cabida · afectaciones del lote (solo en el servidor)
   ----------------------------------------------------------------------------
   Lo usa api/afectaciones.ts (la página).
   Busca en las capas del PUGS 2024 (GeoQuito) lo que toca el lote o pasa cerca,
   lee las secciones del IRM (afectaciones, vías y observaciones) y devuelve cada
   hallazgo con lo que cambia en la cabida y con qué ayuda doT+.

   El catálogo (capa o frase del IRM → qué es → qué cambia → qué servicio la
   resuelve) es criterio propio y no viaja al navegador: la página recibe solo
   lo que aplica a su lote, sin códigos de servicio ni precios.

   Regla: una franja de
   protección o una servidumbre no cambia cuánto se construye (el COS va sobre el
   área del lote), solo dónde. La afectación vial sí reduce el lote cuando se
   expropia. Detectar y explicar es gratis; medir la franja sobre el lote y
   resolverla es el servicio.

   Capas (MapServer del PUGS 2024, revisadas el 10-nov-2026):
     11 red hídrica · 12 cuerpo de agua · 14 quebrada viva (protección de quebradas)
     68 vía principal existente · 69 vía proyectada · 70 trazado aprobado
     73 acueducto · 74 oleoducto · 75 poliducto · 76 líneas eléctricas · 77 colector
     (protec_eje = franja a cada lado del eje: 10, 15, 4 o 15, 8 a 30 según voltaje, 3)
     18 movimientos en masa y 19 inundaciones: solo nivel alto o muy alto
     81 superficies limitadoras del aeropuerto
   La 72 (protección especial) no se deja consultar.
   ============================================================================ */
import {
  type Anillo, type Pt, areaFirmada, caja, centroide, dentro, distanciaSegmento,
} from '../../src/cabida/geometria.js';
import type { Afectacion, Afectaciones, TextosIRM } from '../../src/cabida/calculo.js';

const PUGS = 'https://geoquito.quito.gob.ec/server/rest/services/web_reference_dmot/plan_de_uso_y_gestion_del_suelo_2024/MapServer/';
const WKT_SIRES =
  'PROJCS["SIRES-DMQ",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],' +
  'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],' +
  'PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-78.5],' +
  'PARAMETER["Scale_Factor",1.0004584],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
const SR = JSON.stringify({ wkt: WKT_SIRES });
const AGENTE = 'Mozilla/5.0 (compatible; doTplus-Cabida/1.0; +https://dotplusarchitects.com/Principal/Cabida)';
/** Todas las capas van a la vez; GeoQuito suele responder cada una en 0,15 s. */
const ESPERA_MS = 8000;
/** Hasta dónde se recorta el trazo alrededor del lote (m): lo que el plano puede llegar a mostrar. */
const MARGEN_TRAZO = 40;
const MAX_RASGOS = 40;
const MAX_LISTA = 8;

type Nivel = Afectacion['nivel'];
type Relacion = Afectacion['relacion'];

// ── Catálogo ───────────────────────────────────────────────────────────────

type Ficha = {
  titulo: string;
  corto: string;
  clase: Afectacion['clase'];
  servicio: string;
  /** Catálogo de Servicios (Airtable). Solo para la nota del lead. */
  codigos: string[];
  entidad: string;
  efecto: string;
};

const FRANJA =
  'No cambia cuánto se puede construir: el COS se calcula sobre todo el lote. Cambia dónde: dentro de la franja no se ' +
  'edifica y, si la construcción no cabe fuera de ella, se evalúa el adosamiento.';
const VIAL =
  'Si la vía se abre o se ensancha, el Municipio expropia esa franja y el lote se reduce: ahí sí baja lo que se puede ' +
  'construir. El replanteo vial define cuánto.';
const RIESGO =
  'No cambia el COS, pero el permiso de construcción puede quedar condicionado a un criterio técnico de riesgos y a un ' +
  'estudio de suelos.';
const ALTURA = 'La altura del edificio necesita el informe favorable de la Aviación Civil (DGAC), que puede limitar los pisos.';
const PROTEGIDA =
  'Para habilitar el suelo o edificar se necesita el criterio técnico del área protegida, que puede restringir lo que se construye.';
const LINEA =
  'Si el lindero del frente no coincide con la línea de fábrica, el lote pierde esa franja y se reduce. El replanteo vial lo confirma.';

const BSQ = { clase: 'franja', servicio: 'Definición del borde superior de quebrada', codigos: ['SRV-BSQ-001'], entidad: 'Dirección Metropolitana de Catastro', efecto: FRANJA } as const;
const SERVIDUMBRE = { clase: 'franja', servicio: 'Medición de la franja sobre el lote y, si la construcción no cabe, adosamiento', codigos: ['SRV-LEV-001', 'SRV-ADO-002'], efecto: FRANJA } as const;
const REPLANTEO = { clase: 'vial', servicio: 'Replanteo vial', codigos: ['SRV-RVI-001'], entidad: 'EPMMOP', efecto: VIAL } as const;
const RIESGOS = { clase: 'riesgo', servicio: 'Criterio técnico de riesgos', codigos: ['SRV-SEG-001'], entidad: 'Secretaría de Seguridad y Gobernabilidad', efecto: RIESGO } as const;

const ficha = (f: Omit<Ficha, 'codigos'> & { codigos: readonly string[] }): Ficha => ({ ...f, codigos: [...f.codigos] });

export const CATALOGO: Record<string, Ficha> = {
  quebrada: ficha({ titulo: 'Quebrada', corto: 'una quebrada', ...BSQ }),
  rio: ficha({ titulo: 'Río o curso de agua', corto: 'un curso de agua', ...BSQ }),
  'cuerpo-agua': ficha({ titulo: 'Cuerpo de agua', corto: 'un cuerpo de agua', ...BSQ }),
  oleoducto: ficha({ titulo: 'Oleoducto', corto: 'un oleoducto', entidad: 'EP Petroecuador', ...SERVIDUMBRE }),
  poliducto: ficha({ titulo: 'Poliducto', corto: 'un poliducto', entidad: 'EP Petroecuador', ...SERVIDUMBRE }),
  'alta-tension': ficha({ titulo: 'Línea eléctrica de alta tensión', corto: 'una línea de alta tensión', entidad: 'Empresa Eléctrica Quito o CELEC EP', ...SERVIDUMBRE }),
  acueducto: ficha({ titulo: 'Acueducto', corto: 'un acueducto', entidad: 'EPMAPS', ...SERVIDUMBRE }),
  colector: ficha({ titulo: 'Colector', corto: 'un colector', entidad: 'EPMAPS', ...SERVIDUMBRE }),
  'via-proyectada': ficha({ titulo: 'Vía proyectada', corto: 'una vía proyectada', ...REPLANTEO }),
  'via-trazado': ficha({ titulo: 'Trazado vial aprobado', corto: 'un trazado vial aprobado', ...REPLANTEO }),
  'via-ensanchamiento': ficha({ titulo: 'Posible ensanchamiento vial', corto: 'un posible ensanchamiento de la vía', ...REPLANTEO }),
  // EPMMOP (red arterial), Prefectura (rural) o Administración zonal (vía local): lo dice el IRM.
  vial: ficha({
    ...REPLANTEO, titulo: 'Afectación vial', corto: 'una afectación vial',
    codigos: ['SRV-RVI-001', 'SRV-RVI-002', 'SRV-RVI-003'], entidad: 'EPMMOP, Prefectura o Administración zonal',
  }),
  'linea-fabrica': ficha({
    ...REPLANTEO, titulo: 'Línea de fábrica desde el eje o el bordillo', corto: 'la línea de fábrica por confirmar',
    codigos: ['SRV-RVI-003'], entidad: 'Administración zonal', efecto: LINEA,
  }),
  'riesgo-masa': ficha({ titulo: 'Susceptibilidad alta a movimientos en masa', corto: 'riesgo de movimientos en masa', ...RIESGOS }),
  'riesgo-inundacion': ficha({ titulo: 'Susceptibilidad alta a inundaciones', corto: 'riesgo de inundación', ...RIESGOS }),
  aeropuerto: ficha({
    titulo: 'Restricción de altura del aeropuerto', corto: 'la restricción de altura del aeropuerto', clase: 'altura',
    servicio: 'Informe de altura de la DGAC', codigos: ['SRV-DGAC-001'], entidad: 'Dirección General de Aviación Civil', efecto: ALTURA,
  }),
  'canal-riego': ficha({
    titulo: 'Canales de riego', corto: 'canales de riego', clase: 'franja', servicio: 'Topografía y pronunciamiento de la junta de riego',
    codigos: ['SRV-LEV-001', 'SRV-RIE-001'], entidad: 'Junta de riego del sector', efecto: FRANJA,
  }),
  'area-protegida': ficha({
    titulo: 'Área natural protegida', corto: 'un área natural protegida', clase: 'protegida', servicio: 'Criterio técnico del área protegida',
    codigos: ['SRV-APH-001'], entidad: 'Secretaría de Ambiente', efecto: PROTEGIDA,
  }),
};

/** Afectaciones que se unen si vienen de GeoQuito y del IRM a la vez. */
const GRUPO: Record<string, string> = {
  quebrada: 'agua', rio: 'agua', 'cuerpo-agua': 'agua',
  'via-proyectada': 'vial', 'via-trazado': 'vial', 'via-ensanchamiento': 'vial', vial: 'vial', 'linea-fabrica': 'vial',
};
const grupo = (tipo: string) => GRUPO[tipo] ?? tipo;

// ── Formato (Ecuador) ──────────────────────────────────────────────────────

/** "12", "8,5", "menos de 1". */
export function metros(x: number): string {
  if (x < 1) return 'menos de 1';
  const r = Math.round(x * 10) / 10;
  return (Number.isInteger(r) || r >= 10 ? String(Math.round(r)) : r.toFixed(1)).replace('.', ',');
}
const titular = (s: string) =>
  s.toLowerCase().replace(/(^|[\s(/-])([a-záéíóúñü])/g, (_, a: string, b: string) => a + b.toUpperCase())
    .replace(/\b(De|Del|La|Las|Los|Y|E)\b/g, (m, _a, i: number) => (i === 0 ? m : m.toLowerCase()));
/** Texto limpio de un atributo: espacios simples y guiones parejos ("Shushufindi -Quito" → "Shushufindi - Quito"). */
const texto = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').replace(/\s*-\s*/g, ' - ').trim() : '');
const numero = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v.replace(',', '.')) : NaN;
  return Number.isFinite(n) ? n : NaN;
};

// ── Geometría ──────────────────────────────────────────────────────────────

type Caja = { minx: number; miny: number; maxx: number; maxy: number };

const orientar = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Distancia entre los segmentos a–b y c–d: 0 si se cruzan. */
function distanciaTramos(a: Pt, b: Pt, c: Pt, d: Pt): number {
  const d1 = orientar(c, d, a);
  const d2 = orientar(c, d, b);
  const d3 = orientar(a, b, c);
  const d4 = orientar(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(distanciaSegmento(a, c, d), distanciaSegmento(b, c, d), distanciaSegmento(c, a, b), distanciaSegmento(d, a, b));
}

/** Dentro de un polígono con huecos (par-impar sobre todos sus anillos). */
export function dentroDeAnillos(p: Pt, anillos: Pt[][]): boolean {
  let n = 0;
  for (const r of anillos) if (r.length >= 3 && dentro(p, r)) n++;
  return n % 2 === 1;
}

/** Metros del lote a una línea (`area` false) o a un polígono (`area` true); 0 si se tocan. */
export function distanciaAlLote(lote: Anillo, partes: Pt[][], area: boolean): number {
  for (const parte of partes) for (const p of parte) if (dentro(p, lote)) return 0;
  if (area) for (const p of lote) if (dentroDeAnillos(p, partes)) return 0;
  let m = Infinity;
  for (const parte of partes) {
    const n = parte.length;
    const tramos = area ? n : n - 1;
    for (let i = 0; i < tramos; i++) {
      const a = parte[i];
      const b = parte[(i + 1) % n];
      for (let j = 0; j < lote.length; j++) {
        const d = distanciaTramos(a, b, lote[j], lote[(j + 1) % lote.length]);
        if (d < m) m = d;
        if (m <= 0) return 0;
      }
    }
  }
  return m;
}

/** Puntos repartidos dentro del lote, para medir qué parte cae en una zona. */
export function muestras(lote: Anillo, cuantas = 400): Pt[] {
  const { minx, miny, maxx, maxy } = caja([lote]);
  const paso = Math.sqrt(((maxx - minx) * (maxy - miny)) / cuantas) || 1;
  const out: Pt[] = [];
  for (let y = miny + paso / 2; y < maxy; y += paso) {
    for (let x = minx + paso / 2; x < maxx; x += paso) if (dentro([x, y], lote)) out.push([x, y]);
  }
  return out.length ? out : [centroide(lote)];
}

/** Liang–Barsky: la parte del tramo a–b dentro de la caja, o null. */
function recortarTramo(a: Pt, b: Pt, k: Caja): [Pt, Pt] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] - k.minx, k.maxx - a[0], a[1] - k.miny, k.maxy - a[1]];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
      continue;
    }
    const t = q[i] / p[i];
    if (p[i] < 0) {
      if (t > t1) return null;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return null;
      if (t < t1) t1 = t;
    }
  }
  return [[a[0] + t0 * dx, a[1] + t0 * dy], [a[0] + t1 * dx, a[1] + t1 * dy]];
}

const igual = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

/** Una polilínea recortada a la caja: los tramos que quedan, encadenados. */
export function recortarLinea(ruta: Pt[], k: Caja): Pt[][] {
  const out: Pt[][] = [];
  let actual: Pt[] | null = null;
  for (let i = 0; i + 1 < ruta.length; i++) {
    const r = recortarTramo(ruta[i], ruta[i + 1], k);
    if (!r) {
      actual = null;
      continue;
    }
    if (actual && igual(actual[actual.length - 1], r[0])) actual.push(r[1]);
    else {
      actual = [r[0], r[1]];
      out.push(actual);
    }
    // Si el tramo salió de la caja, lo que sigue es otra cadena.
    if (!igual(r[1], ruta[i + 1])) actual = null;
  }
  return out;
}

/** Sutherland–Hodgman contra los cuatro bordes de la caja (sirve para anillos cóncavos). */
export function recortarAnillo(r: Pt[], k: Caja): Pt[] {
  const bordes: Array<(p: Pt) => number> = [(p) => p[0] - k.minx, (p) => k.maxx - p[0], (p) => p[1] - k.miny, (p) => k.maxy - p[1]];
  let poli = r;
  for (const f of bordes) {
    if (poli.length < 3) return [];
    const out: Pt[] = [];
    for (let i = 0; i < poli.length; i++) {
      const p = poli[i];
      const q = poli[(i + 1) % poli.length];
      const fp = f(p);
      const fq = f(q);
      if (fp >= 0) out.push(p);
      if ((fp >= 0) !== (fq >= 0)) {
        const t = fp / (fp - fq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    poli = out;
  }
  return poli.length >= 3 ? poli : [];
}

const cm = (p: Pt): Pt => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];

// ── GeoQuito ───────────────────────────────────────────────────────────────

type Rasgo = { attributes?: Record<string, unknown>; geometry?: { paths?: unknown; rings?: unknown } };
/** Consulta una capa del PUGS; se reemplaza en las pruebas. */
export type ConsultaPUGS = (capa: number, params: Record<string, string>, signal: AbortSignal) => Promise<Rasgo[]>;

export const consultarPUGS: ConsultaPUGS = async (capa, params, signal) => {
  const r = await fetch(`${PUGS}${capa}/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': AGENTE },
    body: new URLSearchParams({ ...params, f: 'json' }).toString(),
    signal,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`capa ${capa}: HTTP ${r.status}`);
  if (t.length > 4_000_000) throw new Error(`capa ${capa}: respuesta demasiado grande`);
  const d = JSON.parse(t) as { error?: { message?: string }; features?: unknown };
  if (d?.error) throw new Error(`capa ${capa}: ${d.error.message ?? 'error de ArcGIS'}`);
  return Array.isArray(d?.features) ? (d.features as Rasgo[]) : [];
};

type Capa = {
  id: number;
  tipo: string;
  campos: string;
  where?: string;
  /** Radio de búsqueda (m); 0 = solo lo que toca el lote. */
  radio: number;
  area: boolean;
  /** Se dibuja en el plano. */
  dibujo: boolean;
};

export const CAPAS_AFECTACION: Capa[] = [
  { id: 14, tipo: 'quebrada', campos: 'OBJECTID', radio: 30, area: true, dibujo: true },
  { id: 11, tipo: 'rio', campos: 'nam', radio: 30, area: false, dibujo: true },
  { id: 12, tipo: 'cuerpo-agua', campos: 'nam', radio: 30, area: true, dibujo: true },
  { id: 73, tipo: 'acueducto', campos: 'nam,protec_eje', radio: 20, area: false, dibujo: true },
  { id: 74, tipo: 'oleoducto', campos: 'nam,protec_eje', radio: 25, area: false, dibujo: true },
  { id: 75, tipo: 'poliducto', campos: 'nam,protec_eje', radio: 25, area: false, dibujo: true },
  { id: 76, tipo: 'alta-tension', campos: 'vol,protec_eje', radio: 40, area: false, dibujo: true },
  { id: 77, tipo: 'colector', campos: 'nam,protec_eje', radio: 6, area: false, dibujo: true },
  { id: 69, tipo: 'via-proyectada', campos: 'nam,catg_via,wdu,wdu_eje', radio: 40, area: false, dibujo: true },
  { id: 70, tipo: 'via-trazado', campos: 'nam,catg_via,wdu,wdu_eje', radio: 40, area: false, dibujo: true },
  { id: 68, tipo: 'via-ensanchamiento', campos: 'nam,catg_via,wdu,wdu_eje', radio: 30, area: false, dibujo: true },
  { id: 18, tipo: 'riesgo-masa', campos: 'nvl_vazmm,nvl_dazmm', where: 'nvl_vazmm>=3', radio: 0, area: true, dibujo: false },
  { id: 19, tipo: 'riesgo-inundacion', campos: 'nvl_vaz,nvl_dazin', where: 'nvl_vaz>=16', radio: 0, area: true, dibujo: false },
  { id: 81, tipo: 'aeropuerto', campos: 'tso,altura', radio: 0, area: true, dibujo: false },
];

/** La consulta de una capa alrededor del lote (anillo en sentido horario, como lo espera ArcGIS). */
export function paramsCapa(c: Capa, lote: Anillo): Record<string, string> {
  const horario = areaFirmada(lote) > 0 ? [...lote].reverse() : lote;
  const p: Record<string, string> = {
    geometry: JSON.stringify({ rings: [[...horario, horario[0]]] }),
    geometryType: 'esriGeometryPolygon', inSR: SR, outSR: SR, spatialRel: 'esriSpatialRelIntersects',
    outFields: c.campos, returnGeometry: 'true', maxAllowableOffset: '0.5', geometryPrecision: '2',
  };
  if (c.radio > 0) {
    p.distance = String(c.radio);
    p.units = 'esriSRUnit_Meter';
  }
  if (c.where) p.where = c.where;
  return p;
}

function partesDe(f: Rasgo): Pt[][] {
  const g = f.geometry;
  const crudo = (Array.isArray(g?.paths) ? g.paths : Array.isArray(g?.rings) ? g.rings : []) as unknown[];
  const out: Pt[][] = [];
  for (const parte of crudo) {
    if (!Array.isArray(parte)) continue;
    const pts: Pt[] = [];
    for (const p of parte) {
      if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) pts.push([p[0] as number, p[1] as number]);
    }
    if (pts.length >= 2) out.push(pts);
  }
  return out;
}

type Evaluado = { f: Rasgo; partes: Pt[][]; d: number; rel: Relacion | null; ancho: number };
const RANGO: Record<Relacion, number> = { cruza: 0, franja: 1, irm: 2, cerca: 3 };
const NIVEL: Record<Nivel, number> = { alto: 0, medio: 1, bajo: 2 };

/** Franja de protección a cada lado del eje cuando GeoQuito no la trae (m). */
const FRANJA_DEFECTO: Record<string, number> = { oleoducto: 15, poliducto: 15, 'alta-tension': 8, acueducto: 10, colector: 3 };
/** Medio ancho de una vía principal sin dato, por categoría (m). */
const MEDIO_ANCHO: Record<string, number> = { expresa: 20, arterial: 12, colectora: 8 };

function nuevo(tipo: string, extra: Partial<Afectacion> & Pick<Afectacion, 'relacion' | 'distancia' | 'nivel' | 'detalle'>): Afectacion {
  const c = CATALOGO[tipo];
  return {
    tipo, titulo: c.titulo, corto: c.corto, clase: c.clase, efecto: c.efecto, servicio: c.servicio, entidad: c.entidad, fuente: 'geoquito', ...extra,
  };
}

function trazoDe(evaluados: Evaluado[], area: boolean, ventana: Caja): Afectacion['trazo'] {
  const lineas: Pt[][] = [];
  const areas: Anillo[] = [];
  for (const e of evaluados) {
    for (const parte of e.partes) {
      if (area) {
        const r = recortarAnillo(parte.length > 1 && igual(parte[0], parte[parte.length - 1]) ? parte.slice(0, -1) : parte, ventana);
        if (r.length >= 3) areas.push(r.map(cm));
      } else {
        for (const l of recortarLinea(parte, ventana)) lineas.push(l.map(cm));
      }
    }
  }
  return lineas.length || areas.length ? { lineas, areas } : undefined;
}

const mejor = (xs: Evaluado[]) =>
  xs.filter((x) => x.rel).sort((a, b) => RANGO[a.rel!] - RANGO[b.rel!] || a.d - b.d)[0];

/** Una capa → una afectación (la más cercana de sus rasgos, con el trazo de todos los relevantes), o null. */
function evaluarCapa(c: Capa, rasgos: Rasgo[], lote: Anillo, pts: Pt[], ventana: Caja): Afectacion | null {
  const ev: Evaluado[] = rasgos.slice(0, MAX_RASGOS).map((f) => {
    const partes = partesDe(f);
    return { f, partes, d: partes.length ? distanciaAlLote(lote, partes, c.area) : Infinity, rel: null, ancho: 0 };
  }).filter((e) => Number.isFinite(e.d));
  if (!ev.length) return null;
  const a = (e: Evaluado) => e.f.attributes ?? {};

  // ── Zonas (riesgo y aeropuerto): qué parte del lote cubren ──
  if (c.tipo === 'riesgo-masa' || c.tipo === 'riesgo-inundacion' || c.tipo === 'aeropuerto') {
    const dentroDe = (e: Evaluado) => pts.filter((p) => dentroDeAnillos(p, e.partes)).length / pts.length;
    const cubren = ev.map((e) => ({ e, cob: dentroDe(e) })).filter((x) => x.cob > 0);
    const cob = pts.filter((p) => cubren.some((x) => dentroDeAnillos(p, x.e.partes))).length / pts.length;
    // Menos del 10 %: el borde de la zona roza el lote por la escala del mapa (1:25.000).
    if (cob < 0.1) return null;
    const parte = cob >= 0.95 ? 'El lote está' : `Cerca del ${Math.round(cob * 100)} % del lote está`;
    if (c.tipo === 'aeropuerto') {
      const sup = cubren.map(({ e }) => ({ tso: texto(a(e).tso), h: numero(/H\s*=\s*([\d.,]+)/i.exec(texto(a(e).altura))?.[1]) }))
        .sort((x, y) => (Number.isFinite(x.h) ? x.h : 1e9) - (Number.isFinite(y.h) ? y.h : 1e9))[0];
      const tso = sup.tso ? sup.tso.toLowerCase() : 'superficie limitadora';
      const seguridad = sup.h === 0;
      return nuevo('aeropuerto', {
        titulo: `Aeropuerto: ${tso}`,
        relacion: 'cruza', distancia: 0, nivel: seguridad ? 'alto' : 'medio',
        detalle: seguridad
          ? `${parte} en la franja de seguridad del aeropuerto, que debe quedar libre de obstáculos.`
          : `${parte} bajo la ${tso} del aeropuerto${Number.isFinite(sup.h) ? ` (${metros(sup.h)} m sobre la cota del aeródromo)` : ''}: la DGAC fija la altura máxima.`,
      });
    }
    const muyAlto = c.tipo === 'riesgo-masa' && cubren.some(({ e }) => numero(a(e).nvl_vazmm) >= 4);
    const zona = c.tipo === 'riesgo-masa' ? 'movimientos en masa' : 'inundaciones';
    return nuevo(c.tipo, {
      titulo: `Susceptibilidad ${muyAlto ? 'muy alta' : 'alta'} a ${zona}`,
      relacion: 'cruza', distancia: 0, nivel: cob >= 0.5 ? 'alto' : 'medio',
      detalle: `${parte} en una zona de susceptibilidad ${muyAlto ? 'muy alta' : 'alta'} a ${zona} según el PUGS 2024.`,
    });
  }

  // ── Agua: quebradas, ríos y cuerpos de agua ──
  if (c.tipo === 'quebrada' || c.tipo === 'rio' || c.tipo === 'cuerpo-agua') {
    for (const e of ev) e.rel = e.d === 0 ? 'cruza' : e.d <= c.radio ? 'cerca' : null;
    const m = mejor(ev);
    if (!m) return null;
    const nam = texto(a(m).nam);
    const titulo = c.tipo === 'quebrada' ? 'Quebrada' : c.tipo === 'rio' ? (nam ? `Curso de agua: ${titular(nam)}` : 'Río o curso de agua') : nam ? `Cuerpo de agua: ${titular(nam)}` : 'Cuerpo de agua';
    const que = c.tipo === 'quebrada' ? 'una quebrada' : c.tipo === 'rio' ? 'un curso de agua' : 'un cuerpo de agua';
    const detalle = m.rel === 'cruza'
      ? c.tipo === 'quebrada'
        ? 'El área de protección de quebradas del PUGS 2024 toca el lote.'
        : `${que.charAt(0).toUpperCase()}${que.slice(1)} toca el lote.`
      : `Hay ${que} a ${metros(m.d)} m del lote: ${c.tipo === 'quebrada' ? 'su borde superior y su franja de protección pueden' : 'su margen de protección puede'} llegar a él.`;
    return nuevo(c.tipo, {
      titulo, relacion: m.rel!, distancia: m.d, nivel: m.rel === 'cruza' ? 'alto' : m.d <= 15 ? 'medio' : 'bajo', detalle,
      trazo: trazoDe(ev.filter((e) => e.rel), c.area, ventana),
    });
  }

  // ── Servidumbres: ductos, líneas eléctricas, acueducto, colector ──
  if (FRANJA_DEFECTO[c.tipo] != null) {
    for (const e of ev) {
      const pe = numero(a(e).protec_eje);
      e.ancho = pe > 0 ? pe : FRANJA_DEFECTO[c.tipo];
      const holgura = c.tipo === 'colector' ? 1 : 5;
      e.rel = e.d === 0 ? 'cruza' : e.d < e.ancho ? 'franja' : e.d <= e.ancho + holgura ? 'cerca' : null;
    }
    const m = mejor(ev);
    if (!m) return null;
    const nam = texto(a(m).nam);
    const vol = numero(a(m).vol);
    const titulo = c.tipo === 'oleoducto'
      ? /sote/i.test(nam) ? 'Oleoducto SOTE' : /ocp/i.test(nam) ? 'Oleoducto OCP' : 'Oleoducto'
      : c.tipo === 'poliducto' ? (nam ? `Poliducto ${nam}` : 'Poliducto')
        : c.tipo === 'alta-tension' ? (vol > 0 ? `Línea eléctrica de ${metros(vol)} kV` : 'Línea eléctrica de alta tensión')
          : nam ? `${CATALOGO[c.tipo].titulo} ${titular(nam)}` : CATALOGO[c.tipo].titulo;
    const franja = `${metros(m.ancho)} m a cada lado del eje`;
    const detalle = m.rel === 'cruza'
      ? `Atraviesa el lote. Su franja de protección es de ${franja}.`
      : m.rel === 'franja'
        ? `Pasa a ${metros(m.d)} m del lote y su franja de protección es de ${franja}: alcanza el lote.`
        : `Pasa a ${metros(m.d)} m del lote. Su franja de protección (${franja}) no llega al lote según el catastro; conviene confirmarlo con un levantamiento.`;
    return nuevo(c.tipo, {
      titulo, relacion: m.rel!, distancia: m.d, nivel: m.rel === 'cerca' ? 'bajo' : 'alto', detalle,
      trazo: trazoDe(ev.filter((e) => e.rel), false, ventana),
    });
  }

  // ── Vías principales: proyectadas, trazados aprobados y ensanchamientos ──
  const medioAncho = (e: Evaluado) => {
    const we = numero(a(e).wdu_eje);
    const w = numero(a(e).wdu);
    return we > 0 ? we : w > 0 ? w / 2 : NaN;
  };
  const nombreVia = (e: Evaluado) => {
    const nam = texto(a(e).nam);
    const cat = texto(a(e).catg_via).toLowerCase();
    return { nam: nam ? titular(nam) : '', cat };
  };
  if (c.tipo === 'via-ensanchamiento') {
    // Solo si se conoce el ancho normativo y el lote está más cerca del eje que eso (1 m de holgura por la escala).
    for (const e of ev) {
      e.ancho = medioAncho(e);
      e.rel = Number.isFinite(e.ancho) && e.d < e.ancho - 1 ? 'franja' : null;
    }
    const m = mejor(ev);
    if (!m) return null;
    const { nam, cat } = nombreVia(m);
    const ancho = `${metros(m.ancho * 2)} m de ancho normativo (${metros(m.ancho)} m desde el eje)`;
    return nuevo(c.tipo, {
      titulo: `Posible ensanchamiento de ${nam ? `la vía ${nam}` : 'la vía'}${cat ? ` (${cat})` : ''}`,
      relacion: 'franja', distancia: m.d, nivel: 'medio',
      detalle: m.d === 0
        ? `El eje de la vía toca el lote y la vía tiene ${ancho}: puede haber afectación vial.`
        : `La vía tiene ${ancho} y el lote está a ${metros(m.d)} m del eje: puede haber afectación por ensanchamiento.`,
      trazo: trazoDe([m], false, ventana),
    });
  }
  // Proyectada o trazado aprobado.
  for (const e of ev) {
    const ma = medioAncho(e);
    e.ancho = Number.isFinite(ma) ? ma : MEDIO_ANCHO[nombreVia(e).cat] ?? 6;
    e.rel = e.d === 0 ? 'cruza' : e.d < e.ancho ? 'franja' : e.d <= e.ancho + 10 ? 'cerca' : null;
  }
  const m = mejor(ev);
  if (!m) return null;
  const { nam, cat } = nombreVia(m);
  const base = c.tipo === 'via-trazado' ? 'Trazado vial aprobado' : `Vía${cat ? ` ${cat}` : ''} proyectada`;
  const ancho = `${metros(m.ancho * 2)} m de ancho previsto`;
  return nuevo(c.tipo, {
    titulo: nam ? `${base}: ${nam}` : base,
    relacion: m.rel!, distancia: m.d, nivel: m.rel === 'cerca' ? 'bajo' : 'alto',
    detalle: m.rel === 'cruza'
      ? `El eje de la vía atraviesa el lote (${ancho}).`
      : m.rel === 'franja'
        ? `El eje pasa a ${metros(m.d)} m del lote y la vía tiene ${ancho} (${metros(m.ancho)} m a cada lado): alcanza el lote.`
        : `El eje pasa a ${metros(m.d)} m del lote; con ${ancho} no lo alcanzaría, pero el trazado se ajusta en el replanteo vial.`,
    trazo: trazoDe(ev.filter((e) => e.rel), false, ventana),
  });
}

// ── IRM ────────────────────────────────────────────────────────────────────

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** "No existe afectación por regulación vial", "sin afectación": la línea no marca nada ("calle sin nombre" sí). */
const NEGACION = /\b(no existe|no existen|no presenta|no registra|no tiene)\b[^.;]{0,40}\bafectaci|\bsin afectaci/;
const NO_VIAL = /\bno existe afectacion\b[^.;]{0,30}\bvial\b|\bno existe afectacion por regulacion vial\b/;

type Regla = { tipo: string; re: RegExp; detalle: string; nivel?: (n: string) => Nivel };

const REGLAS: Regla[] = [
  {
    tipo: 'quebrada', re: /quebrada|accidente geografico|borde superior|\btaludes?\b/,
    detalle: 'El IRM registra una quebrada, un talud o un accidente geográfico que afecta al lote.',
    nivel: (n) => (/no se permite edificar|quebrada rellena|zona de relleno/.test(n) ? 'alto' : 'medio'),
  },
  {
    tipo: 'vial', re: /afectad[oa] por el trazado|replanteo vial|afectacion (parcial|variable|vial)|ensanchamiento|regularizacion de (la )?via|derecho de via/,
    detalle: 'El IRM registra una afectación vial sobre el lote.', nivel: () => 'alto',
  },
  {
    tipo: 'aeropuerto', re: /aeroportuari|aeropuerto|aviacion civil|\bdgac\b|cono de aproximacion|superficie (conica|horizontal|de transicion|de aproximacion)/,
    detalle: 'El IRM ubica el lote en la zona de restricción del aeropuerto.',
  },
  { tipo: 'riesgo-masa', re: /movimientos? en masa|deslizamiento|susceptibilidad/, detalle: 'El IRM ubica el lote en una zona de movimientos en masa.' },
  { tipo: 'riesgo-inundacion', re: /inundaci/, detalle: 'El IRM ubica el lote en una zona inundable.' },
  { tipo: 'oleoducto', re: /oleoducto|\bsote\b|\bocp\b/, detalle: 'El IRM registra un oleoducto sobre el lote.', nivel: () => 'alto' },
  { tipo: 'poliducto', re: /poliducto/, detalle: 'El IRM registra un poliducto sobre el lote.', nivel: () => 'alto' },
  {
    tipo: 'alta-tension', re: /alta tension|lineas? de (transmision|subtransmision)|\d+(?:[.,]\d+)? ?kv\b/,
    detalle: 'El IRM registra una línea eléctrica de alta tensión sobre el lote.', nivel: () => 'alto',
  },
  { tipo: 'acueducto', re: /acueducto/, detalle: 'El IRM registra un acueducto sobre el lote.' },
  { tipo: 'colector', re: /\bcolector\b(?! de (basura|desechos))/, detalle: 'El IRM registra un colector sobre el lote.' },
  {
    tipo: 'canal-riego', re: /canal(es)? de riego|acequia/,
    detalle: 'El IRM pide respetar la protección de los canales de riego (1,50 m o 3,00 m del borde) si existen en el predio.',
    nivel: (n) => (/en caso de que/.test(n) ? 'bajo' : 'medio'),
  },
  {
    tipo: 'area-protegida', re: /areas? naturales? protegidas?|proteccion ecologica|bosque protector|\baph\b/,
    detalle: 'El IRM ubica el lote en un área natural protegida.',
  },
];

const cita = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > 220 ? `${t.slice(0, 217).trimEnd()}…` : t;
};

/** Lo que registra el IRM, una afectación por tipo (la primera frase que la nombra queda como cita). */
export function leerIRM(t: TextosIRM): Afectacion[] {
  const lineas = [...t.afectaciones, ...t.observaciones].map((s) => ({ s, n: norm(s) })).filter((l) => l.n);
  const sinVial = lineas.some((l) => NO_VIAL.test(l.n));
  const out = new Map<string, Afectacion>();
  for (const l of lineas) {
    if (NEGACION.test(l.n)) continue;
    for (const r of REGLAS) {
      if (out.has(r.tipo) || !r.re.test(l.n)) continue;
      out.set(r.tipo, {
        ...nuevo(r.tipo, { relacion: 'irm', distancia: null, nivel: r.nivel?.(l.n) ?? 'medio', detalle: r.detalle }),
        fuente: 'irm', cita: cita(l.s),
      });
    }
  }
  // Una vía de la tabla VÍAS con línea de fábrica "a X m del eje" o "del bordillo": trabajo vial,
  // salvo que el IRM diga que no hay afectación vial.
  if (!sinVial && !out.has('vial')) {
    const v = t.vias.find((s) => /\d\s*(m|mts?|mtrs?)?\.?\s*del (eje|bordillo)/.test(norm(s)));
    if (v) {
      out.set('linea-fabrica', {
        ...nuevo('linea-fabrica', {
          relacion: 'irm', distancia: null, nivel: 'bajo',
          detalle: 'El IRM define la línea de fábrica desde el eje o el bordillo de la vía.',
        }),
        fuente: 'irm', cita: cita(v),
      });
    }
  }
  return [...out.values()];
}

// ── Todo junto ─────────────────────────────────────────────────────────────

/** GeoQuito e IRM en una lista: si los dos marcan lo mismo, queda lo de GeoQuito con la cita del IRM. */
export function unirAfectaciones(geo: Afectacion[], irm: Afectacion[]): Afectacion[] {
  const lista = geo.map((a) => ({ ...a }));
  for (const i of irm) {
    const mismos = lista.filter((g) => g.fuente !== 'irm' && (g.tipo === i.tipo || grupo(g.tipo) === grupo(i.tipo)));
    if (mismos.length) {
      const g = mismos.sort((x, y) => NIVEL[x.nivel] - NIVEL[y.nivel] || RANGO[x.relacion] - RANGO[y.relacion])[0];
      g.fuente = 'ambos';
      g.cita = i.cita;
      if (NIVEL[i.nivel] < NIVEL[g.nivel]) g.nivel = i.nivel;
    } else lista.push(i);
  }
  return lista
    .sort((x, y) => NIVEL[x.nivel] - NIVEL[y.nivel] || RANGO[x.relacion] - RANGO[y.relacion] || (x.distancia ?? 0) - (y.distancia ?? 0))
    .slice(0, MAX_LISTA);
}

/** Las afectaciones del lote (GeoQuito, si hay forma) y del IRM (si se subió). */
export async function detectarAfectaciones(
  p: { anillo: Anillo | null; irm: TextosIRM | null },
  consultar: ConsultaPUGS = consultarPUGS,
): Promise<Afectaciones> {
  const geo: Afectacion[] = [];
  let estado: Afectaciones['geoquito'] = 'no-consultado';
  if (p.anillo && p.anillo.length >= 3) {
    const lote = areaFirmada(p.anillo) < 0 ? [...p.anillo].reverse() : p.anillo;
    const ctl = new AbortController();
    const reloj = setTimeout(() => ctl.abort(), ESPERA_MS);
    try {
      const res = await Promise.allSettled(CAPAS_AFECTACION.map((c) => consultar(c.id, paramsCapa(c, lote), ctl.signal)));
      const fallos = res.filter((r) => r.status === 'rejected');
      fallos.forEach((r) => console.warn('[afectaciones]', (r as PromiseRejectedResult).reason?.message ?? r));
      estado = !fallos.length ? 'ok' : fallos.length === res.length ? 'sin-respuesta' : 'parcial';
      const pts = muestras(lote);
      const k = caja([lote]);
      const ventana = { minx: k.minx - MARGEN_TRAZO, miny: k.miny - MARGEN_TRAZO, maxx: k.maxx + MARGEN_TRAZO, maxy: k.maxy + MARGEN_TRAZO };
      res.forEach((r, i) => {
        if (r.status !== 'fulfilled') return;
        const a = evaluarCapa(CAPAS_AFECTACION[i], r.value, lote, pts, ventana);
        if (a) geo.push(a);
      });
    } finally {
      clearTimeout(reloj);
    }
  }
  return { lista: unirAfectaciones(geo, p.irm ? leerIRM(p.irm) : []), geoquito: estado };
}

// ── Nota del lead (api/register.ts) ────────────────────────────────────────

const RELACION_NOTA: Record<Relacion, string> = { cruza: 'en el lote', franja: 'su franja alcanza el lote', cerca: 'cerca', irm: 'según el IRM' };

/** Una línea por afectación, con los códigos del catálogo de Servicios. Ignora tipos desconocidos. */
export function lineasNotaAfectaciones(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  for (const it of items.slice(0, MAX_LISTA)) {
    const o = it && typeof it === 'object' ? (it as Record<string, unknown>) : null;
    const tipo = typeof o?.tipo === 'string' ? o.tipo : '';
    if (!Object.prototype.hasOwnProperty.call(CATALOGO, tipo)) continue;
    const c = CATALOGO[tipo];
    const rel = typeof o?.relacion === 'string' && Object.prototype.hasOwnProperty.call(RELACION_NOTA, o.relacion) ? (o.relacion as Relacion) : null;
    const d = typeof o?.distancia === 'number' && Number.isFinite(o.distancia) && o.distancia > 0 && o.distancia < 1000 ? o.distancia : null;
    const donde = rel === 'cerca' && d != null ? `a ${metros(d)} m` : rel ? RELACION_NOTA[rel] : '';
    out.push(`· ${c.titulo}${donde ? ` (${donde})` : ''} → ${c.codigos.join(' + ')}`);
  }
  return out;
}
