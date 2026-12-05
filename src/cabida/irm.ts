/* ============================================================================
   Cabida · lector del IRM de Quito (PDF con texto)
   ----------------------------------------------------------------------------
   Portado del aplicativo Cabida IRM (artifact de claude.ai). Lee el texto con sus
   coordenadas (pdf.js), arma pares etiqueta → valor por fila y separa las
   secciones: ficha del predio, aprovechamiento PUGS (uno o varios bloques de
   zonificación), afectaciones y observaciones.

   El PDF se procesa en el navegador; no se sube a ningún servidor. El nombre del
   titular no se extrae ni se guarda.
   ============================================================================ */
import type { Forma } from './geometria';
import { API } from './datos';

export type ItemTexto = { p: number; x: number; y: number; s: string };

export type ZonaNormativa = {
  nombre?: string;
  codigo: string;
  zona: string;
  uso?: string;
  lotemin: number | null;
  frentemin: number | null;
  cospb: number | null;
  costot: number | null;
  forma?: Forma;
  formaTxt?: string;
  rf: number | null;
  rl: number | null;
  rp: number | null;
  rb: number | null;
  altura: number | null;
  pisos: number | null;
  max: { codigo: string | null; pisos: number | null; altura: number | null; costot: number | null };
  valida: boolean;
  /** Fracción del lote que cubre (solo zonas leídas del PUGS por ubicación). */
  cobertura?: number;
};

export type DatosIRM = {
  predio?: string;
  clave?: string;
  geoclave?: string;
  direccion?: string;
  barrio?: string;
  parroquia?: string;
  fecha?: string;
  areaEscritura: number | null;
  areaGrafica: number | null;
  areaLevantamiento: number | null;
  frente: number | null;
  avaluoTerreno: number | null;
  avaluoTotal: number | null;
  clasificacion?: string;
  tratamiento?: string;
  zonas: ZonaNormativa[];
  afectaciones: string[];
  /** Filas de la tabla VÍAS (nombre, ancho, referencia de la línea de fábrica). */
  vias: string[];
  observaciones: string[];
};

export function irmNum(s: unknown): number | null {
  if (s == null) return null;
  const m = String(s).replace(/\$/g, '').match(/-?[0-9][0-9.,]*/);
  if (!m) return null;
  let t = m[0];
  if (/,\d{3}(\.|$)/.test(t) && t.indexOf('.') > t.indexOf(',')) t = t.replace(/,/g, '');
  else if (/\.\d{3}(,|$)/.test(t) && t.indexOf(',') > t.indexOf('.')) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,/g, '');
  const v = parseFloat(t);
  return Number.isFinite(v) ? v : null;
}

const irmNorm = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

type Item = ItemTexto & { n: string };
type Par = { p: number; x: number; y: number; k: string; v: string };

export function parseIRMItems(entrada: ItemTexto[]): DatosIRM {
  const items: Item[] = entrada
    .filter((i) => i.s && i.s.trim())
    .map((i) => ({ ...i, s: i.s.trim(), n: irmNorm(i.s) }));
  const isLabel = (i: Item) =>
    /:$/.test(i.s) || i.n === 'altura de' || i.n === 'factibilidad de servicios' || i.n === 'avaluo de construcciones';
  items.sort((a, b) => a.p - b.p || (Math.abs(a.y - b.y) > 3 ? b.y - a.y : a.x - b.x));
  const labels = items.filter(isLabel);
  const pairs: Par[] = [];
  for (const L of labels) {
    const rowLabels = labels.filter((o) => o !== L && o.p === L.p && Math.abs(o.y - L.y) <= 3 && o.x > L.x).map((o) => o.x);
    const lim = rowLabels.length ? Math.min(...rowLabels) : 1e9;
    const vals = items
      .filter((o) => !isLabel(o) && o.p === L.p && Math.abs(o.y - L.y) <= 3 && o.x > L.x && o.x < lim)
      .sort((a, b) => a.x - b.x);
    let v = vals.map((o) => o.s).join(' ');
    if (vals.length) {
      const v0 = vals[0];
      const cont = items.find(
        (o) =>
          !isLabel(o) && o.p === v0.p && Math.abs(o.x - v0.x) < 3 && o.y < v0.y - 4 && o.y > v0.y - 11 &&
          !labels.some((l) => l.p === o.p && Math.abs(l.y - o.y) <= 3 && l.x < o.x && l.x > L.x - 5),
      );
      if (cont && /[a-z]$/i.test(v) && /^[A-Za-zÁÉÍÓÚáéíóúñ]/.test(cont.s)) v += ' ' + cont.s;
    }
    pairs.push({ p: L.p, x: L.x, y: L.y, k: L.n.replace(/:$/, ''), v });
  }
  const marks = items.filter((i) =>
    /^(aprovechamiento urbanistico|ordenanza anterior|afectaciones\/protecciones|vias$|observaciones$|obligaciones pendientes|mapas$|edificabilidad basica)/.test(i.n),
  );
  const pos = (i: { p: number; y: number }) => i.p * 10000 + (1000 - i.y);
  const at = (name: string) => {
    const m = marks.find((x) => x.n.startsWith(name));
    return m ? pos(m) : null;
  };
  const pugsS = at('aprovechamiento urbanistico');
  const pugsE = at('ordenanza anterior') || at('afectaciones');
  const get = (k: string, from?: number | null, to?: number | null, colMin?: number | null, colMax?: number | null) => {
    const r = pairs.find(
      (q) =>
        q.k === k && (from == null || pos(q) > from - 2) && (to == null || pos(q) < to) &&
        (colMin == null || q.x >= colMin) && (colMax == null || q.x < colMax),
    );
    return r ? r.v : undefined;
  };

  const out: DatosIRM = {
    areaEscritura: null, areaGrafica: null, areaLevantamiento: null, frente: null,
    avaluoTerreno: null, avaluoTotal: null, zonas: [], afectaciones: [], vias: [], observaciones: [],
  };
  out.predio = get('numero de predio');
  out.clave = get('clave catastral anterior') || get('clave catastral');
  out.geoclave = get('geo clave');
  out.direccion = get('direccion');
  out.barrio = get('barrio/sector');
  out.parroquia = get('parroquia');
  const f = items.find((i) => /^fecha de consulta/.test(i.n));
  if (f) out.fecha = f.s.replace(/fecha de consulta/i, '').trim();
  out.areaEscritura = irmNum(get('area segun escritura'));
  out.areaGrafica = irmNum(get('area grafica (sistema catastral)'));
  out.areaLevantamiento = irmNum(get('area de levantamiento'));
  out.frente = irmNum(get('frente total'));
  out.avaluoTerreno = irmNum(get('avaluo del terreno'));
  out.avaluoTotal = irmNum(get('avaluo total del bien inmueble'));
  out.clasificacion = get('clasificacion suelo', pugsS, pugsE);
  out.tratamiento = get('tratamiento', pugsS, pugsE);

  const blocks = marks.filter(
    (m) => m.n.startsWith('edificabilidad basica') && (pugsS == null || pos(m) > pugsS) && (pugsE == null || pos(m) < pugsE),
  );
  out.zonas = blocks.map((b, bi) => {
    const from = pos(b);
    const to = bi + 1 < blocks.length ? pos(blocks[bi + 1]) : pugsE;
    const prevFrom = bi ? pos(blocks[bi - 1]) : pugsS;
    const usoQ = pairs.filter((q) => q.k === 'uso suelo especifico' && pos(q) > (prevFrom ?? -Infinity) && pos(q) < from).pop();
    const g = (k: string, right?: boolean) => get(k, from, to, right ? 280 : null, right ? null : 280);
    const N = (k: string, r?: boolean) => {
      const v = g(k, r);
      return v && !/n\/a/i.test(v) ? irmNum(v) : null;
    };
    const code = g('codigo edif. basica') || '';
    const cm = code.match(/\((.*)\)\s*$/);
    const fo = (g('forma de ocupacion') || '').match(/\(([A-Z/]+)\)\s*(.*)/i);
    const maxCode = g('codigo edif. maxima', true);
    const forma = fo ? (fo[1].toUpperCase() as Forma) : undefined;
    return {
      nombre: b.s.replace(/edificabilidad b[aá]sica/i, '').trim(),
      codigo: code,
      zona: cm ? cm[1] : code,
      uso: usoQ ? usoQ.v : undefined,
      lotemin: N('lote minimo'),
      frentemin: N('frente minimo'),
      cospb: N('cos pb'),
      costot: N('cos total'),
      forma: forma && ['A', 'B', 'C', 'D'].includes(forma) ? forma : undefined,
      formaTxt: fo ? fo[2] : undefined,
      rf: N('retiro frontal'),
      rl: N('retiro lateral'),
      rp: N('retiro posterior'),
      rb: N('entre bloques'),
      altura: N('altura de pisos'),
      pisos: N('numero de pisos'),
      max: {
        codigo: maxCode && !/n\/a/i.test(maxCode) ? maxCode : null,
        pisos: N('numero de pisos', true),
        altura: N('altura de', true),
        costot: N('cos total', true),
      },
      valida: N('cos pb') != null && N('numero de pisos') != null,
    };
  });

  const rowsBetween = (a: number | null, b: number | null) => {
    if (a == null) return [] as string[];
    const sel = items.filter((i) => pos(i) > a + 3 && (b == null || pos(i) < b - 1));
    const rows: Array<{ p: number; y: number; it: Item[] }> = [];
    sel.forEach((i) => {
      let r = rows.find((rr) => rr.p === i.p && Math.abs(rr.y - i.y) <= 3);
      if (!r) {
        r = { p: i.p, y: i.y, it: [] };
        rows.push(r);
      }
      r.it.push(i);
    });
    return rows
      .map((r) => r.it.sort((x, y) => x.x - y.x).map((i) => i.s).join('  '))
      .filter((t) => !/^descripci[oó]n/i.test(t) && !/^p[aá]gina \d/i.test(t));
  };
  const join = (lines: string[]) => {
    const o: string[] = [];
    lines.forEach((l) => {
      if (o.length && /^[a-záéíóúñ[(]/.test(l)) o[o.length - 1] += ' ' + l;
      else o.push(l);
    });
    return o;
  };
  out.afectaciones = join(rowsBetween(at('afectaciones'), at('vias')));
  // La tabla VÍAS (sin su encabezado): una referencia "a X m del eje" o "del bordillo" es trabajo vial.
  out.vias = rowsBetween(at('vias'), at('observaciones')).filter((t) => !/^fuente\b/i.test(t));
  out.observaciones = join(rowsBetween(at('observaciones'), at('obligaciones pendientes')));
  return out;
}

export type ResultadoLectura =
  | { ok: true; datos: DatosIRM }
  | { ok: false; motivo: 'sin-texto' | 'sin-pugs' | 'error'; detalle?: string };

/** Lee el PDF con pdf.js (se carga solo cuando alguien sube un IRM). */
export async function leerIRM(archivo: File): Promise<ResultadoLectura> {
  try {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = API + '/pdf.worker.min.js';
    // isEvalSupported: false — cierra el vector de CVE-2024-4367 en pdf.js 3.x.
    const pdf = await pdfjs.getDocument({ data: await archivo.arrayBuffer(), isEvalSupported: false }).promise;
    const items: ItemTexto[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent();
      for (const it of tc.items) {
        if ('str' in it) items.push({ p, x: it.transform[4], y: it.transform[5], s: it.str });
      }
    }
    if (!items.some((i) => i.s && i.s.trim())) return { ok: false, motivo: 'sin-texto' };
    const datos = parseIRMItems(items);
    if (!datos.zonas.length) return { ok: false, motivo: 'sin-pugs' };
    return { ok: true, datos };
  } catch (e) {
    return { ok: false, motivo: 'error', detalle: e instanceof Error ? e.message : String(e) };
  }
}
