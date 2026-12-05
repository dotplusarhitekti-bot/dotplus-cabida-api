/* ============================================================================
   Cabida · geoservicios del Municipio de Quito (GeoQuito, ArcGIS REST)
   ----------------------------------------------------------------------------
   Los mismos servicios que usan los scripts de clientes del proyecto
   (Clientes\…\03_Geo\scripts\geoquito_captura.py):
     · catastro_dmc_view/14  Predio regularizado → polígono del lote y su ficha
     · catastro_dmc_view/16  Manzana             → qué lados dan a la calle
     · PUGS 2024 /60         Uso de suelo y edificabilidad → zonificación por ubicación
   Todo en SIRES-DMQ (metros).

   RUTA: primero por el intermediario propio (api/geoquito.ts, GET a la misma página).
   Dentro de la red del Municipio GeoQuito resuelve a una IP interna y Chrome/Edge bloquean
   que una página pública la consulte: la consulta directa fallaba ahí (9-nov-2026). Si el
   intermediario no responde (o no existe, como en `vite dev`), se consulta directo desde el
   navegador: CORS abierto y POST form-urlencoded, petición simple sin preflight.

   PRIVACIDAD: las capas de predio también traen `denominacion` e `identificacion`
   (nombre y cédula del propietario). NUNCA se piden: los campos van en listas
   cerradas, el intermediario rechaza cualquier otro y filtra la respuesta, y
   tests/unit + tests/e2e/cabida.spec.ts fallan si una consulta los nombra.
   ============================================================================ */
import { type Anillo, type Forma, type Pt, antihorario, areaAnillo, centroide, dentro } from './geometria';
import type { ZonaNormativa } from './irm';
import { API } from './datos';

const SERVIDOR = 'https://geoquito.quito.gob.ec/server/rest/services/';
export const CAPAS = {
  predio: SERVIDOR + 'web_reference_dmc/catastro_dmc_view/MapServer/14',
  manzana: SERVIDOR + 'web_reference_dmc/catastro_dmc_view/MapServer/16',
  pugs: SERVIDOR + 'web_reference_dmot/plan_de_uso_y_gestion_del_suelo_2024/MapServer/60',
};

const WKT_SIRES =
  'PROJCS["SIRES-DMQ",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],' +
  'PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],' +
  'PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-78.5],' +
  'PARAMETER["Scale_Factor",1.0004584],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]';
const SR = JSON.stringify({ wkt: WKT_SIRES });

export const CAMPOS_PREDIO = [
  'predio', 'clavcatastral', 'frente', 'arterrlote', 'arterrgraf',
  'parroquia', 'admzonal', 'regareas', 'propiedad',
].join(',');
export const CAMPOS_PUGS = [
  'cod_edi_ba', 'edifi_ba', 'cod_ocu_ba', 'ocupa_ba', 'pisos_ba', 'lot_min_ba', 'cos_pb_ba',
  'cod_edi_gm', 'pisos_gm', 'cos_pb_gm', 'uso_prin', 'leyenda', 'clasifica', 'subclasif', 'tratamient',
].join(',');

export type Capa = keyof typeof CAPAS;

const INTERMEDIARIO = API + '/api/geoquito';
/** El intermediario espera 10 s a GeoQuito; aquí, eso más el arranque de la función. */
const ESPERA_INTERMEDIARIO_MS = 14000;
const ESPERA_MS = 15000;

type Feature = { attributes: Record<string, unknown>; geometry?: { rings?: number[][][] } };

/** GeoQuito respondió, pero con un error propio: por la otra ruta la respuesta sería la misma. */
class ErrorDeGeoQuito extends Error {}

async function pedir(url: string, init: RequestInit, espera: number, signal?: AbortSignal): Promise<Feature[]> {
  const ctl = new AbortController();
  const reloj = setTimeout(() => ctl.abort(), espera);
  const cortar = () => ctl.abort();
  signal?.addEventListener('abort', cortar);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    if (!r.ok) throw new Error(`GeoQuito respondió ${r.status}`);
    const d = await r.json();
    if (d?.error) throw new ErrorDeGeoQuito(d.error.message || 'GeoQuito devolvió un error');
    return (d?.features ?? []) as Feature[];
  } finally {
    clearTimeout(reloj);
    signal?.removeEventListener('abort', cortar);
  }
}

async function consultar(capa: Capa, params: Record<string, string>, signal?: AbortSignal): Promise<Feature[]> {
  try {
    return await pedir(`${INTERMEDIARIO}?${new URLSearchParams({ capa, ...params })}`, {}, ESPERA_INTERMEDIARIO_MS, signal);
  } catch (e) {
    if (signal?.aborted || e instanceof ErrorDeGeoQuito) throw e;
    // Sin intermediario (vite dev) o sin respuesta de GeoQuito por esa ruta: directo.
  }
  return pedir(CAPAS[capa] + '/query', { method: 'POST', body: new URLSearchParams({ ...params, f: 'json' }) }, ESPERA_MS, signal);
}

/** Las tres consultas de la cabida. api/geoquito.ts acepta exactamente estas (tests/unit/cabida.spec.ts). */
export const paramsPredio = (q: { campo: 'predio' | 'clavcatastral'; valor: string }): Record<string, string> => ({
  where: q.campo === 'predio' ? `predio=${q.valor}` : `clavcatastral='${q.valor}'`,
  outFields: CAMPOS_PREDIO, returnGeometry: 'true', outSR: SR, resultRecordCount: '1',
});
export const paramsManzana = ([x, y]: Pt): Record<string, string> => ({
  geometry: JSON.stringify({ x, y }), geometryType: 'esriGeometryPoint', inSR: SR, outSR: SR,
  spatialRel: 'esriSpatialRelIntersects', outFields: 'clave_manz', returnGeometry: 'true',
});
export const paramsPUGS = ([x, y]: Pt): Record<string, string> => ({
  geometry: JSON.stringify({ x, y }), geometryType: 'esriGeometryPoint', inSR: SR,
  spatialRel: 'esriSpatialRelIntersects', outFields: CAMPOS_PUGS, returnGeometry: 'false',
});

const anillosDe = (f: Feature): Anillo[] =>
  (f.geometry?.rings ?? []).map((r) => r.map(([x, y]) => [x, y] as Pt)).filter((r) => r.length >= 3);

const nOrNull = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v.replace(',', '.')) : NaN;
  return Number.isFinite(n) ? n : null;
};
const sOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export type PredioCatastro = {
  predio: string;
  clave: string | null;
  parroquia: string | null;
  admzonal: string | null;
  frente: number | null;
  areaEscritura: number | null;
  areaGrafica: number | null;
  horizontal: boolean;
  regularizacion: boolean;
  /** Anillo exterior del lote, SIRES-DMQ. */
  anillo: Anillo;
};

/** Número de predio (hasta 8 dígitos) o clave catastral (9 o más). Solo dígitos. */
export function normalizarBusqueda(texto: string): { campo: 'predio' | 'clavcatastral'; valor: string } | null {
  const d = (texto || '').replace(/\D/g, '');
  if (!d || d.length > 20) return null;
  return d.length >= 9 ? { campo: 'clavcatastral', valor: d } : { campo: 'predio', valor: String(Number(d)) };
}

export async function buscarPredio(texto: string, signal?: AbortSignal): Promise<PredioCatastro | null> {
  const q = normalizarBusqueda(texto);
  if (!q) return null;
  const fs = await consultar('predio', paramsPredio(q), signal);
  const f = fs[0];
  if (!f) return null;
  const anillos = anillosDe(f);
  if (!anillos.length) return null;
  const anillo = antihorario(anillos.reduce((m, r) => (areaAnillo(r) > areaAnillo(m) ? r : m), anillos[0]));
  const a = f.attributes;
  return {
    predio: String(nOrNull(a.predio) ?? q.valor),
    clave: sOrNull(a.clavcatastral),
    parroquia: sOrNull(a.parroquia),
    admzonal: sOrNull(a.admzonal),
    frente: nOrNull(a.frente),
    areaEscritura: nOrNull(a.arterrlote),
    areaGrafica: nOrNull(a.arterrgraf),
    horizontal: sOrNull(a.propiedad)?.toUpperCase() === 'HOR',
    regularizacion: sOrNull(a.regareas)?.toUpperCase() === 'SI',
    anillo,
  };
}

/** La manzana que contiene al lote: los lados del lote sobre su borde dan a la calle. */
export async function manzanaDelLote(lote: Anillo, signal?: AbortSignal): Promise<Anillo[] | null> {
  let interior = centroide(lote);
  if (!dentro(interior, lote)) interior = lote[0];
  const fs = await consultar('manzana', paramsManzana(interior), signal).catch(() => [] as Feature[]);
  return fs.length ? anillosDe(fs[0]) : null;
}

const FORMAS: Record<string, Forma> = { A: 'A', B: 'B', C: 'C', D: 'D' };

/** Zonificación del PUGS en cada punto; devuelve las zonas ordenadas por cobertura. */
export async function zonasPUGS(puntos: Pt[], signal?: AbortSignal): Promise<ZonaNormativa[]> {
  const respuestas: Feature[][] = [];
  // De a cuatro: el servidor del Municipio no necesita más presión que esa.
  for (let i = 0; i < puntos.length; i += 4) {
    const tanda = puntos.slice(i, i + 4).map((pt) => consultar('pugs', paramsPUGS(pt), signal).catch(() => [] as Feature[]));
    respuestas.push(...(await Promise.all(tanda)));
  }
  const conteo = new Map<string, { n: number; a: Record<string, unknown> }>();
  let validos = 0;
  for (const fs of respuestas) {
    const a = fs[0]?.attributes;
    if (!a) continue;
    validos++;
    const clave = `${sOrNull(a.cod_edi_ba) ?? '?'}|${sOrNull(a.uso_prin) ?? ''}`;
    const c = conteo.get(clave);
    if (c) c.n++;
    else conteo.set(clave, { n: 1, a });
  }
  return [...conteo.values()]
    .sort((x, y) => y.n - x.n)
    .map(({ n, a }) => zonaDesdePUGS(a, validos ? n / validos : 0));
}

export function zonaDesdePUGS(a: Record<string, unknown>, cobertura: number): ZonaNormativa {
  const codigo = sOrNull(a.cod_edi_ba) ?? sOrNull(a.edifi_ba) ?? '—';
  const forma = FORMAS[(sOrNull(a.cod_ocu_ba) ?? '').toUpperCase()];
  const pisos = nOrNull(a.pisos_ba);
  const cospb = nOrNull(a.cos_pb_ba);
  const pisosMax = nOrNull(a.pisos_gm);
  const cosMaxPb = nOrNull(a.cos_pb_gm);
  const uso = [sOrNull(a.uso_prin), sOrNull(a.leyenda)].filter(Boolean).join(' · ') || undefined;
  return {
    codigo,
    zona: codigo,
    uso,
    lotemin: nOrNull(a.lot_min_ba),
    frentemin: null,
    cospb,
    costot: cospb != null && pisos != null ? cospb * pisos : null,
    forma,
    formaTxt: sOrNull(a.ocupa_ba) ?? undefined,
    rf: null,
    rl: null,
    rp: null,
    rb: null,
    altura: null,
    pisos,
    max: {
      codigo: sOrNull(a.cod_edi_gm) && !/n\/d|no aplica/i.test(String(a.cod_edi_gm)) ? sOrNull(a.cod_edi_gm) : null,
      pisos: pisosMax,
      altura: null,
      costot: pisosMax != null && cosMaxPb != null ? cosMaxPb * pisosMax : null,
    },
    valida: pisos != null && pisos > 0 && cospb != null && cospb > 0,
    cobertura,
  };
}
