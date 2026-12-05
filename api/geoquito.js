// Intermediario de solo lectura para la herramienta Cabida de doT+ Architects.
// Consulta el catastro (predio) y el PUGS (punto) públicos del Municipio de Quito (GeoQuito).
// Solo pide campos técnicos del lote: nunca nombre ni cédula del propietario.

const SERVIDOR = 'https://geoquito.quito.gob.ec/server/rest/services/';
const SIRES = JSON.stringify({
  wkt: 'PROJCS["SIRES-DMQ",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",10000000.0],PARAMETER["Central_Meridian",-78.5],PARAMETER["Scale_Factor",1.0004584],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]',
});
const ORIGENES = ['https://dotplusarchitects.com', 'https://www.dotplusarchitects.com'];
const AGENTE = 'Mozilla/5.0 (compatible; doTplus-Cabida/1.0; +https://dotplusarchitects.com/Principal/Cabida)';

function consulta(q) {
  const capa = String(q.capa || '');
  if (capa === 'predio') {
    const predio = String(q.predio || '');
    const clave = String(q.clave || '');
    let where;
    if (/^\d{1,8}$/.test(predio)) where = 'predio=' + predio;
    else if (/^\d{9,20}$/.test(clave)) where = "clavcatastral='" + clave + "'";
    else return null;
    return {
      ruta: 'web_reference_dmc/catastro_dmc_view/MapServer/14/query',
      params: {
        where,
        outFields: 'predio,clavcatastral,frente,arterrlote,arterrgraf,parroquia,admzonal,regareas,propiedad',
        returnGeometry: 'true',
        resultRecordCount: '1',
        outSR: SIRES,
      },
    };
  }
  if (capa === 'pugs') {
    const x = Number(q.x), y = Number(q.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return {
      ruta: 'web_reference_dmot/plan_de_uso_y_gestion_del_suelo_2024/MapServer/60/query',
      params: {
        geometry: JSON.stringify({ x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 }),
        geometryType: 'esriGeometryPoint',
        inSR: SIRES,
        spatialRel: 'esriSpatialRelIntersects',
        outFields: 'cod_edi_ba,edifi_ba,cod_ocu_ba,ocupa_ba,pisos_ba,lot_min_ba,cos_pb_ba,cod_edi_gm,pisos_gm,cos_pb_gm,uso_prin,leyenda,clasifica,subclasif,tratamient',
        returnGeometry: 'false',
      },
    };
  }
  return null;
}

module.exports = async function handler(req, res) {
  const origen = req.headers.origin;
  if (ORIGENES.includes(origen)) {
    res.setHeader('Access-Control-Allow-Origin', origen);
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET');
    res.setHeader('Access-Control-Allow-Headers', 'Accept');
    return res.status(204).end();
  }
  if (req.method !== 'GET') return res.status(405).json({ error: 'solo GET' });

  const c = consulta(req.query || {});
  if (!c) return res.status(400).json({ error: 'consulta no válida' });

  const ctl = new AbortController();
  const reloj = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(SERVIDOR + c.ruta, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': AGENTE },
      body: new URLSearchParams({ ...c.params, f: 'json' }).toString(),
      signal: ctl.signal,
    });
    const texto = await r.text();
    let datos;
    try { datos = JSON.parse(texto); } catch { datos = null; }
    if (!r.ok || !datos || datos.error) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(502).json({ error: 'el Municipio no respondió bien', status: r.status });
    }
    res.setHeader('Cache-Control', 'public, s-maxage=86400, max-age=3600');
    return res.status(200).json({ features: Array.isArray(datos.features) ? datos.features : [] });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: 'el Municipio no respondió' });
  } finally {
    clearTimeout(reloj);
  }
};
