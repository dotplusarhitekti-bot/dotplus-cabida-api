import type { VercelRequest, VercelResponse } from '@vercel/node';
import { cors } from './_cabida/cors.js';

// ─────────────────────────────────────────────────────────────────────────────
// /api/geoquito · intermediario de la herramienta de cabida de doT+ hacia GeoQuito.
//
// Dentro de la red del Municipio, geoquito.quito.gob.ec resuelve a una IP interna
// (172.30.9.108) y Chrome/Edge bloquean que una página pública consulte la red interna
// (Local Network Access, desde Chrome 142): la búsqueda por predio fallaba ahí con "El
// servicio del Municipio no respondió" (9-nov-2026). Desde internet GeoQuito sale por
// Radware y responde también a servidores fuera de Ecuador. Con este intermediario el
// navegador solo habla con este intermediario; si falla, cabida/geoquito.ts consulta directo.
//
// Lista cerrada: tres capas, parámetros y campos fijos, y la respuesta se filtra campo por
// campo. Nunca pasan `denominacion` ni `identificacion` (nombre y cédula del propietario).
// Va por GET para que la CDN de Vercel guarde las respuestas: el catastro cambia poco.
// ─────────────────────────────────────────────────────────────────────────────

const SERVIDOR = 'https://geoquito.quito.gob.ec/server/rest/services/';

export const CAPAS_GEOQUITO = {
  predio: {
    ruta: 'web_reference_dmc/catastro_dmc_view/MapServer/14',
    campos: ['predio', 'clavcatastral', 'frente', 'arterrlote', 'arterrgraf', 'parroquia', 'admzonal', 'regareas', 'propiedad'],
    porUbicacion: false,
  },
  manzana: {
    ruta: 'web_reference_dmc/catastro_dmc_view/MapServer/16',
    campos: ['clave_manz'],
    porUbicacion: true,
  },
  pugs: {
    ruta: 'web_reference_dmot/plan_de_uso_y_gestion_del_suelo_2024/MapServer/60',
    campos: [
      'cod_edi_ba', 'edifi_ba', 'cod_ocu_ba', 'ocupa_ba', 'pisos_ba', 'lot_min_ba', 'cos_pb_ba',
      'cod_edi_gm', 'pisos_gm', 'cos_pb_gm', 'uso_prin', 'leyenda', 'clasifica', 'subclasif', 'tratamient',
    ],
    porUbicacion: true,
  },
} as const;
export type CapaGeoQuito = keyof typeof CAPAS_GEOQUITO;
export type ConsultaGeoQuito = { capa: CapaGeoQuito; params: Record<string, string> };

const ESPERA_MS = 10_000;
const AGENTE = 'Mozilla/5.0 (compatible; doTplus-Cabida/1.0; +https://dotplusarchitects.com/Principal/Cabida)';
const PERMITIDOS = new Set([
  'capa', 'f', 'where', 'outFields', 'returnGeometry', 'outSR', 'inSR', 'geometry', 'geometryType', 'spatialRel', 'resultRecordCount',
]);
const WHERE = /^(predio=\d{1,8}|clavcatastral='\d{9,20}')$/;

const objeto = (v: string): Record<string, unknown> | null => {
  try {
    const o = JSON.parse(v);
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** Sistema de referencia: solo `{"wkid":n}` o `{"wkt":"PROJCS[...]"}`. */
function srValido(v: string): string | null {
  const o = objeto(v);
  if (!o || Object.keys(o).length !== 1) return null;
  if (Number.isInteger(o.wkid)) return JSON.stringify({ wkid: o.wkid });
  if (typeof o.wkt === 'string' && o.wkt.length <= 2000 && /^(PROJCS|GEOGCS)\[[\x20-\x7e]+\]$/.test(o.wkt)) {
    return JSON.stringify({ wkt: o.wkt });
  }
  return null;
}

/** Un punto `{"x":n,"y":n}` y nada más: sin sobres ni polígonos que barran media ciudad. */
function puntoValido(v: string): string | null {
  const o = objeto(v);
  if (!o || Object.keys(o).sort().join(',') !== 'x,y') return null;
  const { x, y } = o;
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
    ? JSON.stringify({ x, y })
    : null;
}

/** La consulta normalizada, o el motivo del rechazo (texto). */
export function validarConsulta(query: Record<string, unknown>): ConsultaGeoQuito | string {
  const q: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) {
    if (!PERMITIDOS.has(k)) return `parámetro no permitido: ${k}`;
    if (typeof v !== 'string') return `parámetro repetido: ${k}`;
    q[k] = v;
  }
  if (!Object.prototype.hasOwnProperty.call(CAPAS_GEOQUITO, q.capa)) return 'capa no permitida';
  const capa = q.capa as CapaGeoQuito;
  const def = CAPAS_GEOQUITO[capa];
  if (q.f !== undefined && q.f !== 'json') return 'solo f=json';

  const lista: readonly string[] = def.campos;
  const campos = (q.outFields ?? '').split(',').map((c) => c.trim()).filter(Boolean);
  if (!campos.length || campos.some((c) => !lista.includes(c))) return 'campos no permitidos';
  const params: Record<string, string> = { outFields: campos.join(',') };

  if (def.porUbicacion) {
    if (q.where !== undefined) return 'esta capa se consulta por ubicación';
    const punto = q.geometry !== undefined ? puntoValido(q.geometry) : null;
    if (!punto) return 'falta un punto válido';
    if ((q.geometryType ?? 'esriGeometryPoint') !== 'esriGeometryPoint') return 'solo puntos';
    if ((q.spatialRel ?? 'esriSpatialRelIntersects') !== 'esriSpatialRelIntersects') return 'solo intersección';
    params.geometry = punto;
    params.geometryType = 'esriGeometryPoint';
    params.spatialRel = 'esriSpatialRelIntersects';
  } else {
    if (q.geometry !== undefined || q.geometryType !== undefined || q.spatialRel !== undefined) {
      return 'esta capa se consulta por número de predio';
    }
    if (!WHERE.test(q.where ?? '')) return "solo predio=<número> o clavcatastral='<dígitos>'";
    params.where = q.where;
  }
  for (const k of ['inSR', 'outSR']) {
    if (q[k] === undefined) continue;
    const sr = srValido(q[k]);
    if (!sr) return `${k} no válido`;
    params[k] = sr;
  }
  if (q.returnGeometry !== undefined) {
    if (q.returnGeometry !== 'true' && q.returnGeometry !== 'false') return 'returnGeometry no válido';
    params.returnGeometry = q.returnGeometry;
  }
  if (q.resultRecordCount !== undefined) {
    if (!/^([1-9]|10)$/.test(q.resultRecordCount)) return 'resultRecordCount de 1 a 10';
    params.resultRecordCount = q.resultRecordCount;
  }
  return { capa, params };
}

type Rasgo = { attributes: Record<string, unknown>; geometry?: { rings: unknown[] } };

/** Solo los campos de la lista cerrada y, si viene, el polígono: lo demás no sale de aquí. */
function limpiar(features: unknown, campos: readonly string[]): Rasgo[] {
  if (!Array.isArray(features)) return [];
  return features.map((f) => {
    const a = ((f as { attributes?: unknown } | null)?.attributes ?? {}) as Record<string, unknown>;
    const attributes: Record<string, unknown> = {};
    for (const c of campos) if (Object.prototype.hasOwnProperty.call(a, c)) attributes[c] = a[c];
    const rings = (f as { geometry?: { rings?: unknown } } | null)?.geometry?.rings;
    return Array.isArray(rings) ? { attributes, geometry: { rings } } : { attributes };
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (cors(req, res, 'GET')) return;
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'solo GET' });
  }
  const v = validarConsulta((req.query ?? {}) as Record<string, unknown>);
  if (typeof v === 'string') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).json({ error: v });
  }
  const { capa, params } = v;
  const ctl = new AbortController();
  const reloj = setTimeout(() => ctl.abort(), ESPERA_MS);
  try {
    const r = await fetch(`${SERVIDOR}${CAPAS_GEOQUITO[capa].ruta}/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': AGENTE },
      body: new URLSearchParams({ ...params, f: 'json' }).toString(),
      signal: ctl.signal,
    });
    const texto = await r.text();
    const d = objeto(texto) as { error?: { code?: unknown; message?: unknown }; features?: unknown } | null;
    if (!r.ok || !d) {
      console.warn(`[geoquito] ${capa}: HTTP ${r.status}, sin JSON válido: ${texto.slice(0, 160).replace(/\s+/g, ' ')}`);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(502).json({ error: 'GeoQuito no respondió bien', status: r.status });
    }
    if (d.error) {
      console.warn(`[geoquito] ${capa}: error de ArcGIS ${JSON.stringify(d.error).slice(0, 200)}`);
      res.setHeader('Cache-Control', 'no-store');
      const message = typeof d.error.message === 'string' ? d.error.message : 'GeoQuito devolvió un error';
      return res.status(200).json({ error: { code: d.error.code ?? null, message } });
    }
    const features = limpiar(d.features, CAPAS_GEOQUITO[capa].campos);
    res.setHeader(
      'Cache-Control',
      features.length ? 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800' : 'public, max-age=60, s-maxage=600',
    );
    return res.status(200).json({ features });
  } catch (e) {
    const motivo = ctl.signal.aborted ? `sin respuesta en ${ESPERA_MS / 1000} s` : String((e as Error)?.message ?? e);
    console.warn(`[geoquito] ${capa}: ${motivo}`);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(ctl.signal.aborted ? 504 : 502).json({ error: 'GeoQuito no respondió', detalle: motivo });
  } finally {
    clearTimeout(reloj);
  }
}
