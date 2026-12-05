/* ============================================================================
   Cabida · informe PDF (jsPDF, cargado solo al descargar)
   ----------------------------------------------------------------------------
   Informe impreso A4 de doT+ Architects: la secuencia de
   prefactibilidad más el cuadro de áreas, siete hojas que alternan densidad:
     1 A1 portada cartela · 2 B resumen ejecutivo · 3 C ficha técnica ·
     4 G cuadro de áreas · 5 D1 implantación y corte · 6 I pendientes · 7 J cierre
   A4 con márgenes 16/16/18 mm, todo en mm y pt. El título de cada hoja es la
   conclusión. Libre Baskerville en títulos y cifras, League Spartan en el texto, gris cálido solo
   como acento (filetes y cifras grandes; en texto chico va gold-100), cifras en
   formato Ecuador, sin renders ni emojis, y se lee igual en blanco y negro.
   Lo ya construido en el lote no se considera (decisión del 9-nov-2026).
   Fuentes: public/fonts/*.ttf (scripts/fuentes.py).
   ============================================================================ */
import type { jsPDF as JsPDF } from 'jspdf';
import { type Anillo, type LoteGeo, type Pt, areaAnillo, caja, centroide, dentro, distanciaAnillos } from './geometria';
import { type Afectacion, type Resultado, fmt } from './calculo';
import { API, CONTACTO, WA_NUMBER, WA_VISIBLE } from './datos';
import { margenTrazos, trazosDe, trazosLocales } from './trazos';

export type Verificacion = ['ok' | 'warn' | 'bad' | 'info', string, string];
export type Pendiente = { nombre: string; texto: string; emisor: string; plazo: string };

export type DatosInforme = {
  res: Resultado;
  lote: LoteGeo;
  ficha: {
    predio: string | null;
    ejemplo: boolean;
    clave: string | null;
    direccion?: string | null;
    parroquia?: string | null;
    barrio?: string | null;
    horizontal: boolean;
    areaEscritura: number | null;
    areaGrafica: number | null;
  };
  zona: { codigo: string; uso?: string };
  fuenteZona: 'irm' | 'pugs' | 'ejemplo';
  lotemin: number;
  frentemin: number;
  verificaciones: Verificacion[];
  pendientes: Pendiente[];
  /** Texto de la sección de afectaciones del IRM, tal cual. */
  afectaciones: string[];
  /** Afectaciones que detectó la herramienta (api/afectaciones.ts): su trazo va al plano. */
  detectadas?: Afectacion[];
  nombre: string | null;
};

// ── Tokens del sistema de diseño (colors_and_type.css · informe.css) ──────
type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
// Paleta de doT+: tinta, greige y un gris cálido como acento (los nombres se conservan del motor del informe).
const C = {
  white: hex('#ffffff'), teal: hex('#1a1a1a'), gold: hex('#8c8478'), earth: hex('#5e5a53'), ink: hex('#111111'),
  bone: hex('#f6f5f3'), sand: hex('#efebe4'), line: hex('#e3e0da'), border: hex('#e6e4e0'), teal10: hex('#ebe9e5'),
  teal40: hex('#9b978f'), gold100: hex('#4f483e'), muted: hex('#8f8a80'),
  /** Solo para el trazo de afectaciones en el plano. */
  rojo: hex('#9b3b32'),
};

const W = 210;
const H = 297;
const ML = 16;
const MR = 16;
const UW = W - ML - MR; // 178 mm de área útil
const PT = 0.3528; // mm por punto
const TOTAL_HOJAS = 7;

// ── Fuentes ────────────────────────────────────────────────────────────────
type Fam = 'MLight' | 'MSemi' | 'MBold' | 'OS' | 'OSSemi' | 'OSBold';
/** Nombre de cada fuente en el PDF (y de su archivo .ttf): así aparece en las propiedades del documento. */
// Títulos y cifras en Libre Baskerville; texto y rótulos en League Spartan (las letras de la web de doT+).
const NOMBRE: Record<Fam, string> = {
  MLight: 'LibreBaskerville-Regular',
  MSemi: 'LibreBaskerville-Regular',
  MBold: 'LibreBaskerville-Bold',
  OS: 'LeagueSpartan-Regular',
  OSSemi: 'LeagueSpartan-Medium',
  OSBold: 'LeagueSpartan-SemiBold',
};
const FAMILIAS = Object.keys(NOMBRE) as Fam[];
let cacheFuentes: string[] | null = null;

function aBase64(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

async function cargarFuentes(doc: JsPDF): Promise<boolean> {
  try {
    if (!cacheFuentes) {
      cacheFuentes = await Promise.all(FAMILIAS.map(async (fam) => {
        const r = await fetch(`${API}/fonts/${NOMBRE[fam]}.ttf`);
        if (!r.ok) throw new Error(NOMBRE[fam]);
        return aBase64(await r.arrayBuffer());
      }));
    }
    FAMILIAS.forEach((fam, i) => {
      doc.addFileToVFS(`${NOMBRE[fam]}.ttf`, cacheFuentes![i]);
      doc.addFont(`${NOMBRE[fam]}.ttf`, NOMBRE[fam], 'normal');
    });
    return true;
  } catch {
    cacheFuentes = null;
    return false;
  }
}

/** Ni Helvetica ni las fuentes de doT+ traen todos estos signos: se escriben con texto. */
const txt = (s: unknown) =>
  String(s ?? '').replace(/−/g, '-').replace(/≈/g, 'aprox. ').replace(/→/g, '>');

const titulo = (s: string | null | undefined) =>
  String(s || '').toLowerCase().replace(/(^|[\s(/-])([a-záéíóúñü])/g, (_, a, b) => a + b.toUpperCase())
    .replace(/\b(De|Del|La|Las|Los|Y|E)\b/g, (m, _a, i) => (i === 0 ? m : m.toLowerCase()));

const FORMAS: Record<string, string> = { A: '(A) Aislada', B: '(B) Pareada', C: '(C) Continua', D: '(D) Sobre línea de fábrica' };

/** Los mensajes de la página traen instrucciones de la herramienta; en papel no aplican. */
const paraInforme = (m: string) => m.replace(/, tócalos para marcarlos como frente\./, ', la huella se reduce.');

/** Filas del cuadro: pisos iguales y seguidos se agrupan ("Pisos 2 a 7"). */
export function filasPisos(areas: number[], desde: number, max: boolean): Array<{ etiqueta: string; calculo: string; area: number; max: boolean }> {
  const out: Array<{ etiqueta: string; calculo: string; area: number; max: boolean }> = [];
  let i = 0;
  while (i < areas.length) {
    let j = i;
    while (j + 1 < areas.length && Math.abs(areas[j + 1] - areas[i]) < 0.005) j++;
    const a = desde + i;
    const b = desde + j;
    const pb = a === 1 && !max ? ' (planta baja)' : '';
    if (a === 1 && !max && j > i) {
      out.push({ etiqueta: 'Piso 1 (planta baja)', calculo: '', area: areas[i], max });
      i += 1;
      continue;
    }
    out.push({
      etiqueta: j > i ? `Pisos ${a} a ${b}${max ? ' (edif. máxima)' : ''}` : `Piso ${a}${pb}${max ? ' (edif. máxima)' : ''}`,
      calculo: j > i ? `${j - i + 1} × ${fmt(areas[i], 2)}` : '',
      area: areas.slice(i, j + 1).reduce((s, x) => s + x, 0),
      max,
    });
    i = j + 1;
  }
  return out;
}

export function nombreArchivo(predio: string | null) {
  return `doT-cabida-predio-${(predio || 'ejemplo').toString().replace(/[^0-9A-Za-z-]/g, '')}.pdf`;
}

// ── El informe ─────────────────────────────────────────────────────────────

type Seg = { t: string; b?: boolean; c?: RGB; f?: Fam };
type Estilo = { fam: Fam; famB: Fam; size: number; lh: number; col: RGB; colB: RGB };

export async function generarInforme(d: DatosInforme): Promise<JsPDF> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const conMarca = await cargarFuentes(doc);
  const { res: c, lote } = d;

  // ── Primitivas ──
  const setF = (f: Fam, size: number) => {
    if (conMarca) doc.setFont(NOMBRE[f], 'normal');
    else doc.setFont('helvetica', f === 'MSemi' || f === 'MBold' || f === 'OSSemi' || f === 'OSBold' ? 'bold' : 'normal');
    doc.setFontSize(size);
  };
  const col = (x: RGB) => doc.setTextColor(x[0], x[1], x[2]);
  const fill = (x: RGB) => doc.setFillColor(x[0], x[1], x[2]);
  const draw = (x: RGB) => doc.setDrawColor(x[0], x[1], x[2]);
  const ancho = (t: string, f: Fam, size: number) => { setF(f, size); return doc.getTextWidth(txt(t)); };
  /** Texto en una línea; `cs` = espaciado de letra en em (eyebrows, rótulos). */
  const T = (t: string, x: number, y: number, f: Fam, size: number, color: RGB, o: { align?: 'left' | 'right' | 'center'; cs?: number; angle?: number } = {}) => {
    setF(f, size);
    col(color);
    const s = txt(t);
    const cs = (o.cs ?? 0) * size * PT;
    if (cs) {
      const w = doc.getTextWidth(s) + cs * Math.max(s.length - 1, 0);
      const x0 = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
      doc.text(s, x0, y, { charSpace: cs });
      return w;
    }
    if (o.angle === 90) {
      // Texto vertical (de abajo hacia arriba): se centra a mano sobre la cota.
      const w = doc.getTextWidth(s);
      doc.text(s, x, y + (o.align === 'center' ? w / 2 : o.align === 'right' ? w : 0), { angle: 90 });
      return w;
    }
    doc.text(s, x, y, { align: o.align });
    return doc.getTextWidth(s);
  };
  const rule = (x: number, y: number, w: number, alto = 0.4, color: RGB = C.gold) => { fill(color); doc.rect(x, y, w, alto, 'F'); };
  const lineH = (e: Estilo) => e.size * e.lh * PT;

  /** Párrafo con tramos en negrita (u otro color). Devuelve la línea base siguiente. */
  const parrafo = (segs: Seg[] | string, x: number, y: number, maxW: number, e: Estilo, dibujar = true) => {
    const S: Seg[] = typeof segs === 'string' ? [{ t: segs }] : segs;
    const tokens: Array<{ w: string; s: Seg }> = [];
    // La cifra y su unidad no se separan al cortar la línea ("2.083,00 m²", "6 pisos", "50 %").
    const pegar = (t: string) => txt(t).replace(/(\d) (?=m²|m\b|%|pisos?\b)/g, '$1 ');
    for (const s of S) for (const w of pegar(s.t).split(/([ \t\n]+)/)) if (w) tokens.push({ w, s });
    const famDe = (s: Seg): Fam => s.f ?? (s.b ? e.famB : e.fam);
    const espacio = ancho(' ', e.fam, e.size);
    const lineas: Array<Array<{ w: string; s: Seg; x: number }>> = [];
    let linea: Array<{ w: string; s: Seg; x: number }> = [];
    let cx = 0;
    for (const tk of tokens) {
      if (/^\s+$/.test(tk.w)) {
        if (/\n/.test(tk.w)) { if (linea.length) lineas.push(linea); linea = []; cx = 0; continue; }
        if (linea.length) cx += espacio;
        continue;
      }
      const w = ancho(tk.w, famDe(tk.s), e.size);
      if (cx + w > maxW + 0.01 && linea.length) {
        lineas.push(linea);
        linea = [];
        cx = 0;
      }
      linea.push({ ...tk, x: cx });
      cx += w;
    }
    if (linea.length) lineas.push(linea);
    const lh = lineH(e);
    if (dibujar) {
      lineas.forEach((ln, i) => {
        for (const tk of ln) {
          setF(famDe(tk.s), e.size);
          col(tk.s.c ?? (tk.s.b ? e.colB : e.col));
          doc.text(tk.w, x + tk.x, y + i * lh);
        }
      });
    }
    return { y: y + lineas.length * lh, lineas: lineas.length };
  };

  const OS96: Estilo = { fam: 'OS', famB: 'OSSemi', size: 9.6, lh: 1.58, col: C.earth, colB: C.ink };
  const OS84: Estilo = { fam: 'OS', famB: 'OSSemi', size: 8.4, lh: 1.5, col: C.earth, colB: C.ink };

  // ── Datos comunes ──
  const hoy = new Date();
  const fecha = hoy.toLocaleDateString('es-EC', { day: 'numeric', month: 'long', year: 'numeric' });
  const codigo = `CAB-${hoy.getFullYear()}${String(hoy.getMonth() + 1).padStart(2, '0')}${String(hoy.getDate()).padStart(2, '0')}-${d.ficha.predio || 'EJ'}`;
  const fuenteTxt = d.fuenteZona === 'irm' ? 'IRM del predio' : d.fuenteZona === 'pugs' ? 'PUGS 2024 por ubicación' : 'lote de ejemplo';
  const fondo = c.fondo;
  // El frente es el del catastro o del IRM, el mismo de las verificaciones; el plano acota el medido.
  const frenteTotal = c.F;
  const esquinero = lote.real && lote.lados.some((l) => l.calle && l.clase !== 'frente');
  const pisosTx = (n: number) => `${n} ${n === 1 ? 'piso' : 'pisos'}`;
  const limita = c.limPB === 'COS PB' ? 'la limita el COS de planta baja' : c.limPB === 'franja' ? 'la limitan los retiros y la franja de protección' : 'la limitan los retiros';
  const detectadas = d.detectadas ?? [];
  // Las que cambian la decisión: tocan el lote, su franja lo alcanza o las registra el IRM.
  const serias = detectadas.filter((a) => a.nivel !== 'bajo');
  const formaTxt = d.ficha.ejemplo ? 'lote de ejemplo' : lote.real ? 'catastro de Quito (GeoQuito)' : 'rectángulo de frente por fondo';
  const pieFuente = d.ficha.ejemplo ? 'Lote y zonificación de ejemplo, no es un predio real' : `Fuente: ${fuenteTxt}; forma: ${formaTxt}`;
  const vendible = c.total * c.ef;
  const pct = c.A > 0 ? Math.round((c.huella / c.A) * 100) : 0;
  const predioTx = d.ficha.ejemplo ? 'Lote de ejemplo' : d.ficha.predio ? `N.º ${d.ficha.predio}` : 'Sin número';
  const parroquia = d.ficha.parroquia && d.ficha.parroquia !== '—' ? titulo(d.ficha.parroquia) : null;

  // ── Piezas de hoja ──
  const eyebrow = (t: string) => T(t.toUpperCase(), ML, 19.5, 'OSSemi', 7.2, C.gold100, { cs: 0.18 });
  /** Título de acción: 20 pt, tinta, 152 mm. Devuelve dónde termina. */
  const accion = (t: string) => {
    const e: Estilo = { fam: 'MSemi', famB: 'MSemi', size: 20, lh: 1.2, col: C.teal, colB: C.teal };
    const r = parrafo(t, ML, 29.5, 152, e);
    return r.y - lineH(e) + 3;
  };
  const pie = (n: number, fuente: string) => {
    draw(C.border);
    doc.setLineWidth(0.3);
    doc.line(ML, 273.5, W - MR, 273.5);
    const wMarca = T('doT+ ARCHITECTS', ML, 278, 'OSBold', 7, C.earth, { cs: 0.1 });
    const folio = `${n} / ${TOTAL_HOJAS}`;
    const wFolio = ancho(folio, 'OS', 7.2);
    setF('OS', 7.2);
    const linea = doc.splitTextToSize(txt(fuente), UW - wMarca - wFolio - 14)[0] as string;
    T(linea, ML + wMarca + 7, 278, 'OS', 7.2, C.earth);
    T(folio, W - MR, 278, 'OS', 7.2, C.earth, { align: 'right' });
  };
  /** Par clave-valor con puntos de guía. Devuelve el alto usado. */
  const kv = (x: number, y: number, w: number, dt: string, dd: string, ultimo = false) => {
    const ddMax = w * 0.58;
    setF('OSSemi', 8.8);
    const ddLineas = doc.splitTextToSize(txt(dd), ddMax) as string[];
    const ddW = Math.max(...ddLineas.map((l) => doc.getTextWidth(l)));
    setF('OS', 8.4);
    const dtLineas = doc.splitTextToSize(txt(dt), w - ddW - 4) as string[];
    const lh = 8.4 * 1.3 * PT;
    const n = Math.max(dtLineas.length, ddLineas.length);
    const base = y + 1.6 + 2.9;
    dtLineas.forEach((l, i) => T(l, x, base + i * lh, 'OS', 8.4, C.earth));
    ddLineas.forEach((l, i) => T(l, x + w, base + i * lh, 'OSSemi', 8.8, C.ink, { align: 'right' }));
    const alto = 1.6 + n * lh + 1.6;
    if (!ultimo) {
      draw(C.line);
      doc.setLineWidth(0.25);
      doc.setLineDashPattern([0.3, 0.7], 0);
      doc.line(x, y + alto, x + w, y + alto);
      doc.setLineDashPattern([], 0);
    }
    return alto;
  };
  const grupo = (x: number, y: number, w: number, tit: string, filas: Array<[string, string]>) => {
    T(tit, x, y + 3.2, 'MSemi', 9, C.teal);
    rule(x, y + 5, w, 0.4);
    let yy = y + 6.4;
    filas.forEach(([a, b], i) => { yy += kv(x, yy, w, a, b, i === filas.length - 1); });
    return yy + 6;
  };
  const etiquetaVoz = (t: string, x: number, y: number, color: RGB) => T(t.toUpperCase(), x, y, 'OSBold', 6.8, color, { cs: 0.2 });

  // ════ 1 · A1 PORTADA CARTELA ═════════════════════════════════════════════
  {
    const wm = T('doT', ML, 18.5, 'MBold', 15, C.ink);
    T('+', ML + wm + 0.3, 16.2, 'MBold', 9, C.ink);
    T('ARCHITECTS', ML + wm + 4.2, 18.5, 'OSSemi', 7.4, C.ink, { cs: 0.22 });
    T('ARQUITECTURA · DESARROLLO · CONSTRUCCIÓN', ML, 23.6, 'OS', 7, C.muted, { cs: 0.14 });
    T(`Informe n.º ${codigo}`, W - MR, 17.2, 'OS', 7.6, C.muted, { align: 'right' });
    T(`Emisión ${fecha}`, W - MR, 20.6, 'OS', 7.6, C.muted, { align: 'right' });
    T(`${TOTAL_HOJAS} páginas`, W - MR, 24, 'OS', 7.6, C.muted, { align: 'right' });
    rule(ML, 31, UW, 0.4);

    // Bloque inferior: pie a 12 mm del borde, ficha 14 mm arriba y el título 16 mm sobre la ficha.
    const yPie = 262;
    const yMeta = yPie - 14 - 4 * 7.05;
    const eTit: Estilo = { fam: 'MSemi', famB: 'MSemi', size: 29, lh: 1.16, col: C.teal, colB: C.ink };
    const segsTit: Seg[] = c.total > 0
      ? [{ t: `El lote admite ${fmt(c.total)} m² de construcción ` }, { t: `en ${pisosTx(c.pisos)} sobre ${fmt(c.huella)} m² de huella`, b: true }]
      : [{ t: 'Con esta norma el lote no admite área edificable ' }, { t: 'por sus retiros o su zonificación', b: true }];
    const eSub: Estilo = { fam: 'OS', famB: 'OSSemi', size: 11, lh: 1.45, col: C.earth, colB: C.ink };
    const sub = `Cálculo referencial de la capacidad edificatoria del predio según ${d.fuenteZona === 'irm' ? 'la zonificación de su IRM' : d.fuenteZona === 'pugs' ? 'la zonificación del PUGS 2024 en su ubicación' : 'una zonificación de ejemplo'}, sobre la forma ${lote.real && !d.ficha.ejemplo ? 'real del lote en el catastro municipal' : lote.real ? 'del lote' : 'de un rectángulo de frente por fondo'}.`;
    const nTit = parrafo(segsTit, ML, 0, 158, eTit, false).lineas;
    const nSub = parrafo(sub, ML, 0, 130, eSub, false).lineas;
    const altoBloque = 3 + 29 * PT + (nTit - 1) * lineH(eTit) + 6 + nSub * lineH(eSub);
    let y = yMeta - 16 - altoBloque;
    T('CABIDA NORMATIVA · PREFACTIBILIDAD', ML, y, 'OSSemi', 7.2, C.gold100, { cs: 0.18 });
    y += 3 + 29 * PT * 0.95;
    y = parrafo(segsTit, ML, y, 158, eTit).y - lineH(eTit);
    parrafo(sub, ML, y + 8.5, 130, eSub);

    const colW = (UW - 12) / 2;
    const izq: Array<[string, string]> = [
      ['Predio', predioTx],
      ['Parroquia', parroquia || 'No consta'],
      ['Superficie', `${fmt(c.A, 2)} m²`],
      ['Frente / fondo', `${fmt(frenteTotal, 2)} / ${fmt(fondo, 2)} m`],
    ];
    const lat = c.forma === 'A' || c.forma === 'B' ? fmt(c.rl, 2) : '0,00';
    const der: Array<[string, string]> = [
      ['Zonificación', d.zona.codigo],
      ['Ocupación', FORMAS[c.forma] ?? c.forma],
      ['Retiros F / L / P', `${fmt(c.rf, 2)} / ${lat} / ${fmt(c.rp, 2)} m`],
      ['Pisos · COS PB', `${c.pisos} · ${fmt(c.cospb * 100)} %`],
    ];
    let yl = yMeta;
    izq.forEach(([a, b], i) => { yl += kv(ML, yl, colW, a, b, i === izq.length - 1); });
    let yr = yMeta;
    der.forEach(([a, b], i) => { yr += kv(ML + colW + 12, yr, colW, a, b, i === der.length - 1); });

    rule(ML, yPie, UW, 0.4);
    T('PREPARADO PARA', ML, yPie + 8, 'OS', 6.8, C.muted, { cs: 0.18 });
    T(d.nombre || `Consulta en ${CONTACTO.web}`, ML, yPie + 13, 'OSSemi', 9.2, C.ink);
    T('Informe de cabida normativa', ML, yPie + 17.2, 'OS', 8.4, C.earth);
    T('ELABORADO POR', W - MR, yPie + 8, 'OS', 6.8, C.muted, { cs: 0.18, align: 'right' });
    T('doT+ Architects', W - MR, yPie + 13, 'OSSemi', 9.2, C.ink, { align: 'right' });
    T(`Herramienta de cabida · ${CONTACTO.pagina}`, W - MR, yPie + 17.2, 'OS', 8.4, C.earth, { align: 'right' });
  }

  // ════ 2 · B RESUMEN EJECUTIVO ════════════════════════════════════════════
  doc.addPage();
  {
    eyebrow('Resumen ejecutivo');
    let y = accion(c.total > 0
      ? `El lote admite ${fmt(c.total)} m² en ${pisosTx(c.pisos)}; la huella de ${fmt(c.huella)} m² ${limita}`
      : 'Con esta norma y estos retiros el lote no admite área edificable');

    // Conclusión: filete dorado arriba, fondo bone, cifra grande.
    y += 9;
    const segs: Seg[] = [
      { t: `Con un lote de ${fmt(c.A, 2)} m² y la zonificación ${d.zona.codigo}, el COS de planta baja (${fmt(c.cospb * 100)} %) permite ${fmt(c.huellaCOS, 2)} m² de huella y los retiros dejan ${fmt(c.areaLibre, 2)} m² libres. ` },
      { t: `La huella máxima es de ${fmt(c.huella, 2)} m²`, b: true },
      { t: `, y repetida en ${pisosTx(c.pisos)} hasta el COS total de ${fmt(c.costot * 100)} % da ${fmt(c.total, 2)} m² de área edificable. Con un ${fmt(c.ef * 100)} % de eficiencia, unos ${fmt(vendible)} m² serían vendibles.` },
    ];
    if (c.ext.length) segs.push({ t: ` Con la edificabilidad general máxima (${pisosTx(c.pmax)}, previo pago de la concesión onerosa de derechos) el lote llegaría a ${fmt(c.total + c.extra)} m²; doT+ calcula cuánto costaría esa concesión.` });
    const xTexto = ML + 7 + 58 + 9;
    const wTexto = W - MR - 7 - xTexto;
    const nLin = parrafo(segs, xTexto, 0, wTexto, OS96, false).lineas;
    const altoTexto = nLin * lineH(OS96);
    const altoCaja = 6 + 6.5 + Math.max(altoTexto, 32) + 6;
    fill(C.bone);
    doc.rect(ML, y, UW, altoCaja, 'F');
    rule(ML, y, UW, 0.7);
    etiquetaVoz('Conclusión', ML + 7, y + 8.5, C.gold100);
    const yc = y + 6 + 6.5;
    const cifra = fmt(c.total);
    // 46 pt como pide el kit; una cifra de seis dígitos se achica para no invadir el texto.
    const tam = Math.min(46, (46 * 56) / Math.max(ancho(cifra, 'MLight', 46) + ancho(' m²', 'MLight', 16), 1));
    const yCifra = yc + tam * PT * 0.78;
    const wCifra = T(cifra, ML + 7, yCifra, 'MLight', tam, C.teal);
    T(' m²', ML + 7 + wCifra, yCifra, 'MLight', 16, C.teal);
    T('Área edificable total', ML + 7, yCifra + 6, 'OS', 8.2, C.earth);
    T(`en ${pisosTx(c.pisos)}`, ML + 7, yCifra + 9.8, 'OS', 8.2, C.earth);
    parrafo(segs, xTexto, yc + 3.4, wTexto, OS96);
    y += altoCaja + 9;

    // Datos de apoyo: tres cifras separadas por filete dorado vertical.
    etiquetaVoz('Datos de apoyo', ML, y + 2, C.muted);
    y += 7;
    const kpis: Array<[string, string, string]> = [
      [fmt(c.huella), 'm²', `Huella máxima en planta baja; ${limita}`],
      [fmt(c.alt, 1), 'm', `Altura en ${pisosTx(c.pisos)} de ${fmt(c.hp, 2)} m de entrepiso`],
      [fmt(vendible), 'm²', `Área vendible estimada al ${fmt(c.ef * 100)} % del área edificable`],
    ];
    const kw = (UW - 12) / 3;
    kpis.forEach(([v, u, l], i) => {
      const x = ML + i * (kw + 6) + (i ? 5 : 0);
      if (i) rule(ML + i * (kw + 6), y - 1, 0.4, 19, C.gold);
      const wv = T(v, x, y + 5.5, 'MSemi', 17, C.teal);
      T(` ${u}`, x + wv, y + 5.5, 'OSSemi', 9, C.earth);
      parrafo(l, x, y + 11, kw - (i ? 5 : 0), { fam: 'OS', famB: 'OSSemi', size: 7.6, lh: 1.3, col: C.earth, colB: C.ink });
    });
    y += 26;

    // Condicionante: barra ink a la izquierda, fondo sand.
    const cond: Seg[] = (() => {
      const malo = d.verificaciones.find((v) => v[0] === 'bad');
      if (serias.length) {
        const nombres = serias.slice(0, 3).map((a) => a.titulo);
        const lista = nombres.length > 1 ? `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}` : nombres[0];
        const franja = serias.some((a) => a.clase === 'franja');
        const vial = serias.some((a) => a.clase === 'vial');
        return [
          { t: `El lote tiene ${serias.length === 1 ? 'una afectación' : `${serias.length} afectaciones`}: ${lista}. ` },
          franja
            ? { t: 'Las franjas de protección no cambian el COS, pero sí dónde se construye', b: true }
            : vial ? { t: 'Si la vía se ejecuta, el lote se reduce', b: true } : { t: 'Condicionan el permiso de construcción', b: true },
          { t: vial && franja ? '; y si la vía se ejecuta, el lote se reduce. ' : '. ' },
          { t: 'doT+ mide su efecto sobre el lote y gestiona su resolución.' },
          ...(d.fuenteZona === 'pugs' ? [{ t: ' Sin IRM, los retiros y la altura de este cálculo son supuestos.' }] : []),
        ];
      }
      if (d.fuenteZona === 'pugs') {
        return [{ t: 'La zonificación se leyó del PUGS 2024 en la ubicación del lote, sin IRM. ' }, { t: 'Los retiros y la altura son supuestos', b: true }, { t: ' según la forma de ocupación; con el IRM del predio el cálculo usa los valores oficiales y puede cambiar.' }];
      }
      if (malo) return [{ t: paraInforme(malo[2]) }];
      if (d.ficha.areaEscritura && d.ficha.areaGrafica && Math.abs(d.ficha.areaEscritura - d.ficha.areaGrafica) / d.ficha.areaEscritura > 0.05) {
        return [{ t: `La escritura dice ${fmt(d.ficha.areaEscritura, 2)} m² y el catastro ${fmt(d.ficha.areaGrafica, 2)} m². ` }, { t: 'Conviene regularizar la diferencia de áreas', b: true }, { t: ' antes de vender o de aprobar planos: el cálculo puede variar con el área definitiva.' }];
      }
      if (d.ficha.horizontal) return [{ t: 'El predio está en propiedad horizontal: ' }, { t: 'la edificabilidad corresponde a todo el lote', b: true }, { t: ' y se comparte con los demás copropietarios.' }];
      return [{ t: 'El cálculo es referencial. ' }, { t: 'El proyecto definitivo depende del levantamiento topográfico', b: true }, { t: ', del estudio de suelos y de la aprobación municipal.' }];
    })();
    const nCond = parrafo(cond, ML + 8.2, 0, UW - 15.2, OS96, false).lineas;
    const altoCond = 6 + 6.5 + nCond * lineH(OS96) + 4;
    fill(C.sand);
    doc.rect(ML, y, UW, altoCond, 'F');
    fill(C.ink);
    doc.rect(ML, y, 1.2, altoCond, 'F');
    etiquetaVoz('Condicionante', ML + 8.2, y + 8.5, C.ink);
    parrafo(cond, ML + 8.2, y + 6 + 6.5 + 3.4, UW - 15.2, OS96);
    y += altoCond + 8;

    const origen = d.ficha.ejemplo
      ? `Es un lote de ejemplo con una zonificación ilustrativa: para un predio real, escriba su número o suba el IRM en ${CONTACTO.pagina}.`
      : lote.real
        ? `La forma del lote proviene del catastro municipal (GeoQuito) y la norma, del ${fuenteTxt}.`
        : `El lote se dibuja como un rectángulo de frente por fondo y la norma proviene del ${fuenteTxt}.`;
    y = parrafo(`${origen} Las cifras están en metros cuadrados, con punto de miles y coma decimal.`, ML, y + 3, UW, OS96).y + 5;
    const indice: Array<[string, string]> = [
      ['Ficha técnica del predio y verificaciones', 'Página 3'],
      ['Cuadro de áreas, piso por piso', 'Página 4'],
      ['Implantación y corte esquemático', 'Página 5'],
      ['Pendientes para decidir', 'Página 6'],
      ['Siguiente paso, contacto y alcance', 'Página 7'],
    ];
    if (y < 222) {
      etiquetaVoz('En este informe', ML, y, C.muted);
      y += 2;
      indice.forEach(([a, b], i) => { y += kv(ML, y, UW, a, b, i === indice.length - 1); });
    }
    pie(2, `Informe ${codigo} · ${pieFuente}`);
  }

  // ════ 3 · C FICHA TÉCNICA ═════════════════════════════════════════════════
  doc.addPage();
  {
    eyebrow('Ficha técnica');
    let y = accion(`Lote de ${fmt(c.A)} m²${parroquia ? ` en ${parroquia}` : ''} con ${fmt(frenteTotal, 2)} m de frente y zonificación ${d.zona.codigo}`);
    y += 7;
    const colW = (UW - 11) / 2;
    const xR = ML + colW + 11;
    const lat = c.forma === 'A' || c.forma === 'B' ? `${fmt(c.rl, 2)} m` : 'No aplica';
    let yl = grupo(ML, y, colW, 'Identificación', [
      ['Número de predio', predioTx],
      ['Clave catastral', d.ficha.clave || 'No consta'],
      ['Parroquia', parroquia || 'No consta'],
      ['Barrio o sector', d.ficha.barrio && d.ficha.barrio !== '—' ? titulo(d.ficha.barrio) : 'No consta'],
      ['Dirección', d.ficha.direccion && d.ficha.direccion !== 'Lote ficticio de demostración' ? d.ficha.direccion : 'No consta'],
      ['Régimen de propiedad', d.ficha.horizontal ? 'Propiedad horizontal' : 'Unipropiedad'],
    ]);
    yl = grupo(ML, yl, colW, 'Superficies y dimensiones', [
      ['Área según escritura', d.ficha.areaEscritura != null ? `${fmt(d.ficha.areaEscritura, 2)} m²` : 'No consta'],
      ['Área gráfica (catastro)', d.ficha.areaGrafica != null ? `${fmt(d.ficha.areaGrafica, 2)} m²` : 'No consta'],
      ['Área usada en el cálculo', `${fmt(c.A, 2)} m²`],
      ['Otra zonificación o vía expropiada', c.af ? `${fmt(c.af, 2)} m²` : 'Ninguna'],
      ['Franja de protección ingresada', c.franja ? `${fmt(c.franja, 2)} m²` : serias.some((a) => a.clase === 'franja') ? 'Sin medir' : 'Ninguna'],
      ['Frente a la calle', `${fmt(frenteTotal, 2)} m`],
      ['Fondo máximo', `${fmt(fondo, 2)} m`],
      ['Forma del lote', lote.real ? (d.ficha.ejemplo ? 'Irregular (ejemplo)' : 'Real, catastro') : 'Rectángulo'],
    ]);
    let yr = grupo(xR, y, colW, 'Zonificación', [
      ['Código', d.zona.codigo],
      ['Uso de suelo', d.zona.uso || 'No consta'],
      ['Forma de ocupación', FORMAS[c.forma] ?? c.forma],
      ['Lote mínimo', d.lotemin ? `${fmt(d.lotemin)} m²` : 'No consta'],
      ['Frente mínimo', d.frentemin ? `${fmt(d.frentemin, 2)} m` : 'No consta'],
      ['Fuente de la norma', fuenteTxt.charAt(0).toUpperCase() + fuenteTxt.slice(1)],
    ]);
    yr = grupo(xR, yr, colW, 'Edificabilidad básica', [
      ['Número de pisos', String(c.pisos)],
      ['Altura', `${fmt(c.alt, 2)} m`],
      ['COS planta baja', `${fmt(c.cospb * 100)} %`],
      ['COS total', `${fmt(c.costot * 100)} %`],
      ['Retiro frontal', `${fmt(c.rf, 2)} m`],
      ['Retiros laterales', lat],
      ['Retiro posterior', `${fmt(c.rp, 2)} m`],
      ['Edificabilidad máxima', c.pmax > c.pisos ? `${pisosTx(c.pmax)} (concesión onerosa)` : 'No aplica'],
    ]);
    y = Math.max(yl, yr);
    if (d.verificaciones.length) {
      T('Verificaciones', ML, y + 3.2, 'MSemi', 9, C.teal);
      rule(ML, y + 5, UW, 0.4);
      let yv = y + 6.4;
      d.verificaciones.slice(0, 8).forEach(([, et, m], i, a) => {
        if (yv > 262) return;
        yv += kv(ML, yv, UW, paraInforme(m), et, i === a.length - 1);
      });
    }
    pie(3, `Informe ${codigo} · ${pieFuente}`);
  }

  // ════ 4 · G CUADRO DE ÁREAS ══════════════════════════════════════════════
  doc.addPage();
  {
    eyebrow('Cuadro de áreas');
    let y = accion(c.total > 0
      ? `El COS total de ${fmt(c.costot * 100)} % reparte ${fmt(c.total)} m² en ${pisosTx(c.pisos)} de hasta ${fmt(c.huella)} m²`
      : 'Sin huella posible, el COS total no reparte área edificable');
    y += 4;
    y = parrafo('El COS se calcula sobre el área del lote (menos lo que tenga otra zonificación). La huella es la menor entre el COS de planta baja y el área aprovechable, libre de retiros y de franjas de protección, y se repite piso por piso hasta el COS total.',
      ML, y + 4.5, 140, { fam: 'OS', famB: 'OSSemi', size: 11.5, lh: 1.5, col: C.earth, colB: C.ink }).y;
    y += 4;
    type Fila = { a: string; b: string; v: string; tipo?: 'destacada' | 'total' };
    const filas: Fila[] = [{ a: 'Área del lote', b: 'para el cálculo', v: fmt(c.A, 2) }];
    if (c.af) filas.push({ a: 'Otra zonificación o vía expropiada', b: 'se descuenta', v: `−${fmt(c.af, 2)}` }, { a: 'Área útil', b: 'base del COS', v: fmt(c.util, 2) });
    filas.push(
      { a: 'Huella por COS de planta baja', b: `${fmt(c.util, 2)} × ${fmt(c.cospb * 100, 1)} %`, v: fmt(c.huellaCOS, 2) },
      { a: 'Área libre de retiros', b: lote.real ? 'sobre la forma real del lote' : `rectángulo de ${fmt(c.F, 2)} m de frente`, v: fmt(c.areaLibre, 2) },
    );
    if (c.franja) {
      filas.push(
        { a: 'Franja de protección', b: 'no cambia el COS', v: `−${fmt(c.franja, 2)}` },
        { a: 'Área aprovechable', b: 'libre de retiros y franjas', v: fmt(c.aprovechable, 2) },
      );
    }
    filas.push(
      { a: 'Huella máxima en planta baja', b: 'la menor de las dos', v: fmt(c.huella, 2), tipo: 'destacada' },
      { a: 'Tope por COS total', b: `${fmt(c.util, 2)} × ${fmt(c.costot * 100, 1)} %`, v: fmt(c.totCOS, 2) },
    );
    for (const f of filasPisos(c.fl, 1, false)) filas.push({ a: f.etiqueta, b: f.calculo, v: fmt(f.area, 2) });
    filas.push({ a: 'Área edificable', b: pisosTx(c.pisos), v: fmt(c.total, 2), tipo: 'total' });
    filas.push({ a: 'Área vendible estimada', b: `× ${fmt(c.ef * 100)} % de eficiencia`, v: fmt(vendible, 2) });
    if (c.ext.length) {
      for (const f of filasPisos(c.ext, c.pisos + 1, true)) filas.push({ a: f.etiqueta, b: f.calculo, v: fmt(f.area, 2) });
      filas.push({ a: 'Área edificable máxima', b: `${pisosTx(c.pmax)} · concesión onerosa`, v: fmt(c.total + c.extra, 2), tipo: 'total' });
    }
    // Encabezado: capitulares con filete dorado.
    T('CONCEPTO', ML, y + 4, 'OSSemi', 7, C.earth, { cs: 0.12 });
    T('CÁLCULO', ML + 92, y + 4, 'OSSemi', 7, C.earth, { cs: 0.12 });
    T('M²', W - MR, y + 4, 'OSSemi', 7, C.earth, { cs: 0.12, align: 'right' });
    rule(ML, y + 6, UW, 0.4);
    y += 6.4;
    for (const f of filas) {
      if (y > 262) break;
      const alto = f.tipo === 'total' ? 9 : 7.6;
      if (f.tipo === 'destacada') { fill(C.bone); doc.rect(ML, y, UW, alto, 'F'); }
      if (f.tipo === 'total') { fill(C.ink); doc.rect(ML, y, UW, 0.4, 'F'); }
      const b = y + (f.tipo === 'total' ? 6 : 5);
      const fam: Fam = f.tipo ? 'OSSemi' : 'OS';
      const size = f.tipo === 'total' ? 9 : 8.4;
      T(f.a, ML + (f.tipo === 'destacada' ? 2 : 0), b, f.tipo === 'total' ? 'OSBold' : fam, size, C.ink);
      T(f.b, ML + 92, b, 'OS', 8.4, C.earth);
      T(f.v, W - MR - (f.tipo === 'destacada' ? 2 : 0), b, f.tipo === 'total' ? 'OSBold' : fam, size, C.ink, { align: 'right' });
      if (f.tipo !== 'total') { draw(C.border); doc.setLineWidth(0.25); doc.line(ML, y + alto, W - MR, y + alto); }
      y += alto;
    }
    y += 6;
    parrafo(`${pieFuente}. La eficiencia vendible es un supuesto de prefactibilidad; la altura se reparte en pisos de ${fmt(c.hp, 2)} m.`,
      ML, y + 2, 150, { fam: 'OS', famB: 'OSSemi', size: 7.4, lh: 1.4, col: C.earth, colB: C.ink });
    pie(4, `Informe ${codigo} · Cifras en m² · ${pieFuente}`);
  }

  // ════ 5 · D1 IMPLANTACIÓN Y CORTE ════════════════════════════════════════
  doc.addPage();
  {
    eyebrow('Implantación y corte');
    let y = accion(c.areaLibre > 0
      ? `Los retiros dejan ${fmt(c.areaLibre)} m² libres y la huella ocupa el ${pct} % del lote`
      : 'Con estos retiros no queda área libre para construir en el lote');
    y += 7;
    const xDer = ML + 108;
    const wDer = W - MR - xDer;
    plano(doc, d, ML, y, 102, 268 - y, { fill, draw, T, rule });
    T('Corte esquemático', xDer, y + 3.2, 'MSemi', 9, C.teal);
    rule(xDer, y + 5, wDer, 0.4);
    const hCorte = corte(doc, d, xDer, y + 8, wDer, 62, { fill, draw, T, rule });
    let yy = y + 8 + hCorte + 10;
    // Leyenda: se distingue por geometría (relleno, trazo, rayado), no solo por color.
    const ley: Array<[string, (x: number, yb: number) => void]> = [
      ['Huella en planta baja', (x, yb) => { fill(C.teal10); draw(C.teal); doc.setLineWidth(0.3); doc.rect(x, yb - 2.6, 5, 3.2, 'FD'); }],
      ['Área libre de retiros', (x, yb) => { draw(C.teal); doc.setLineWidth(0.3); doc.setLineDashPattern([0.8, 0.6], 0); doc.rect(x, yb - 2.6, 5, 3.2, 'S'); doc.setLineDashPattern([], 0); }],
      ['Retiros (no edificable)', (x, yb) => {
        draw(C.earth); doc.setLineWidth(0.12);
        for (let k = 0; k < 5; k += 1.1) doc.line(x + k, yb + 0.6, x + Math.min(k + 3.2, 5), yb + 0.6 - Math.min(3.2, 5 - k));
        draw(C.ink); doc.setLineWidth(0.2); doc.rect(x, yb - 2.6, 5, 3.2, 'S');
      }],
      ['Frente a la calle', (x, yb) => { fill(C.gold); doc.rect(x, yb - 1.3, 5, 0.8, 'F'); }],
    ];
    if (esquinero) ley.push(['Otro lado a la calle', (x, yb) => { draw(C.gold); doc.setLineWidth(0.6); doc.setLineDashPattern([1.2, 0.9], 0); doc.line(x, yb - 0.9, x + 5, yb - 0.9); doc.setLineDashPattern([], 0); }]);
    if (c.ext.length) ley.push(['Pisos de edificabilidad máxima', (x, yb) => { draw(C.gold); doc.setLineWidth(0.4); doc.setLineDashPattern([0.8, 0.6], 0); doc.rect(x, yb - 2.6, 5, 3.2, 'S'); doc.setLineDashPattern([], 0); }]);
    if (trazosLocales(lote, trazosDe(detectadas)).length) {
      ley.push(['Afectación (trazo referencial)', (x, yb) => { draw(C.rojo); doc.setLineWidth(0.7); doc.setLineDashPattern([2.4, 1.1], 0); doc.line(x, yb - 0.9, x + 5, yb - 0.9); doc.setLineDashPattern([], 0); }]);
    }
    for (const [l, dib] of ley) {
      dib(xDer, yy);
      T(l, xDer + 7.5, yy, 'OS', 7.8, C.earth);
      yy += 5.4;
    }
    yy += 4;
    const lat = c.forma === 'A' ? `${fmt(c.rl, 2)} m a cada lado` : c.forma === 'B' ? `${fmt(c.rl, 2)} m a un lado` : 'sin retiros laterales';
    parrafo([
      { t: 'Lectura. ', b: true },
      { t: `El rayado es lo que los retiros no permiten ocupar: ${fmt(c.rf, 2)} m al frente, ${lat} y ${fmt(c.rp, 2)} m al fondo. Quedan ${fmt(c.areaLibre, 2)} m² libres; la huella de ${fmt(c.huella, 2)} m² se ubica desde el retiro frontal. El corte repite esa huella en ${pisosTx(c.pisos)} de ${fmt(c.hp, 2)} m, ${fmt(c.alt, 1)} m de altura.` },
    ], xDer, yy, wDer, { fam: 'OS', famB: 'OSSemi', size: 8.6, lh: 1.5, col: C.earth, colB: C.ink });
    pie(5, `Informe ${codigo} · Dibujo a escala gráfica · Forma del lote: ${formaTxt}`);
  }

  // ════ 6 · I PENDIENTES ═══════════════════════════════════════════════════
  doc.addPage();
  {
    eyebrow('Pendientes');
    const n = d.pendientes.length;
    let y = accion(n === 1
      ? 'Queda un paso para convertir esta cabida en una decisión sobre el lote'
      : `Quedan ${n} pasos para convertir esta cabida en una decisión sobre el lote`);
    y += 6;
    const eNom: Estilo = { fam: 'MSemi', famB: 'MSemi', size: 9.4, lh: 1.25, col: C.ink, colB: C.ink };
    const eMeta: Estilo = { fam: 'OSSemi', famB: 'OSSemi', size: 7.8, lh: 1.35, col: C.ink, colB: C.ink };
    const xT = ML + 13;
    const xM = W - MR - 42;
    const wT = xM - 6 - xT;
    d.pendientes.forEach((p, i) => {
      if (y > 244) return;
      T(String(i + 1), ML, y + 9.5, 'MLight', 15, C.gold);
      // Nombre y descripción; a la derecha, quién lo emite y cuándo.
      const finNom = parrafo(p.nombre, xT, y + 7.2, wT, eNom).y;
      const finTexto = parrafo(p.texto, xT, finNom + 0.8, wT, OS84).y - lineH(OS84);
      T('EMISOR', xM, y + 6.2, 'OS', 6.6, C.muted, { cs: 0.16 });
      const finEm = parrafo(p.emisor, xM, y + 10, 42, eMeta).y;
      T('PLAZO', xM, finEm + 2.2, 'OS', 6.6, C.muted, { cs: 0.16 });
      const finPl = parrafo(p.plazo, xM, finEm + 6, 42, eMeta).y - lineH(eMeta);
      const fin = Math.max(finTexto, finPl) + 4.5;
      if (i < n - 1) { draw(C.border); doc.setLineWidth(0.25); doc.line(ML, fin, W - MR, fin); }
      y = fin + 0.5;
    });
    if (d.afectaciones.length && y < 236) {
      y += 6;
      const af = d.afectaciones.join(' ');
      const nAf = parrafo(af, ML + 8.2, 0, UW - 15.2, OS84, false).lineas;
      const altoAf = Math.min(6 + 6.5 + nAf * lineH(OS84) + 4, 262 - y);
      fill(C.sand);
      doc.rect(ML, y, UW, altoAf, 'F');
      fill(C.ink);
      doc.rect(ML, y, 1.2, altoAf, 'F');
      etiquetaVoz('Lo que dice el IRM', ML + 8.2, y + 8.5, C.ink);
      parrafo(af, ML + 8.2, y + 6 + 6.5 + 3, UW - 15.2, OS84);
    }
    pie(6, `Informe ${codigo} · Pendientes a la fecha de emisión`);
  }

  // ════ 7 · J CIERRE ═══════════════════════════════════════════════════════
  doc.addPage();
  {
    eyebrow('Cierre');
    let y = accion('El siguiente paso es saber qué proyecto conviene en el lote y cuánto costaría');
    y += 9;
    // Lo que incluye el diagnóstico: voz de conclusión.
    const items: Array<[string, string]> = [
      ['Estudio de cabida', 'Qué conviene construir: unidades, áreas, etapas y rendimiento del lote.'],
      ['Anteproyecto', 'Diseño arquitectónico a partir de la norma, el terreno y su presupuesto.'],
      ['Construcción', 'Permisos, licencia y obra, con un solo equipo de principio a fin.'],
    ];
    const altoCaja = 6 + 6.5 + 26 + 6;
    fill(C.bone);
    doc.rect(ML, y, UW, altoCaja, 'F');
    rule(ML, y, UW, 0.7);
    etiquetaVoz('Primera reunión sin costo', ML + 7, y + 8.5, C.gold100);
    const iw = (UW - 14 - 12) / 3;
    items.forEach(([t, dsc], i) => {
      const x = ML + 7 + i * (iw + 6);
      T(t, x, y + 19, 'MSemi', 10, C.teal);
      parrafo(dsc, x, y + 24.5, iw, OS84);
    });
    y += altoCaja + 10;

    const colW = (UW - 11) / 2;
    T('CONVERSEMOS', ML, y, 'OS', 6.8, C.muted, { cs: 0.18 });
    const lineas: Array<[string, string]> = [
      [`WhatsApp ${WA_VISIBLE}`, `https://wa.me/${WA_NUMBER}`],
      [CONTACTO.web, `https://${CONTACTO.web}`],
      [`Instagram ${CONTACTO.instagram}`, `https://instagram.com/${CONTACTO.instagram.replace('@', '')}`],
    ];
    lineas.forEach(([t, url], i) => {
      const yb = y + 7 + i * 6.2;
      const w = T(t, ML, yb, 'MSemi', 11, C.ink);
      doc.link(ML, yb - 4, w, 5.5, { url });
    });
    const xR = ML + colW + 11;
    T('doT+ ARCHITECTS', xR, y, 'OS', 6.8, C.muted, { cs: 0.18 });
    [CONTACTO.ciudad, 'Arquitectura, desarrollo y construcción', 'Latinoamérica y Europa'].forEach((t, i) => T(t, xR, y + 6.5 + i * 5.2, 'OS', 8.4, C.ink));
    T(`Emitido en Quito, ${fecha}`, xR, y + 6.5 + 3 * 5.2 + 2, 'OS', 7.6, C.muted);

    // Alcance y límites: filete dorado arriba, al pie de la hoja.
    const parrafosAlcance: Seg[][] = [
      d.ficha.ejemplo
        ? [{ t: 'Este informe es un ' }, { t: 'ejemplo', b: true }, { t: ': el lote y su zonificación son ilustrativos y no corresponden a un predio real. Con un predio real, la herramienta de cabida de doT+ Architects usa datos públicos del Municipio de Quito: el catastro (GeoQuito) y el PUGS 2024 o el IRM.' }]
        : [{ t: 'Este informe es un ' }, { t: 'cálculo referencial de prefactibilidad', b: true }, { t: ` generado por la herramienta de cabida de doT+ Architects con datos públicos del Municipio de Quito: ${lote.real ? 'el catastro (GeoQuito) para la forma del lote' : 'el frente y el área del lote, dibujado como rectángulo,'} y ${d.fuenteZona === 'irm' ? 'el IRM entregado por el usuario' : 'el PUGS 2024 en la ubicación del lote'} para la norma.` }],
      [{ t: 'Cuando la zonificación proviene del PUGS, ' }, { t: 'los retiros y la altura son supuestos', b: true }, { t: ' según la forma de ocupación. La forma del catastro puede diferir del levantamiento. Las afectaciones se detectan en las capas del PUGS 2024 y en el IRM; ' }, { t: 'las franjas de protección no cambian el COS', b: true }, { t: ' y solo se descuentan del área aprovechable cuando se ingresa su área: medirlas sobre el lote requiere un levantamiento.' }],
      [{ t: 'No sustituye al IRM, al PUGS vigente, al levantamiento topográfico ni a la revisión de un profesional, y ' }, { t: 'no constituye un avalúo ni una oferta', b: true }, { t: '. La edificabilidad general máxima requiere el pago de la concesión onerosa de derechos.' }],
      [{ t: `Preparado para ${d.nombre || 'el usuario de la herramienta'} el ${fecha}. Su uso es referencial; la reproducción con otro fin requiere autorización de doT+ Architects.` }],
    ];
    const eAl: Estilo = { fam: 'OS', famB: 'OSSemi', size: 7.6, lh: 1.55, col: C.earth, colB: C.ink };
    const altoAl = 5 + 6 + parrafosAlcance.reduce((s, p) => s + parrafo(p, ML, 0, 152, eAl, false).lineas * lineH(eAl) + 2.5, 0);
    let ya = 279 - altoAl;
    rule(ML, ya, UW, 0.4);
    T('Alcance y límites', ML, ya + 8, 'MSemi', 9, C.teal);
    ya += 13.5;
    for (const p of parrafosAlcance) ya = parrafo(p, ML, ya, 152, eAl).y + 2.5;
  }

  return doc;
}

// ── Dibujos ────────────────────────────────────────────────────────────────

type Pincel = {
  fill: (x: RGB) => void;
  draw: (x: RGB) => void;
  T: (t: string, x: number, y: number, f: Fam, size: number, color: RGB, o?: { align?: 'left' | 'right' | 'center'; cs?: number; angle?: number }) => number;
  rule: (x: number, y: number, w: number, alto?: number, color?: RGB) => void;
};

const CALLE = 6;

/** Dónde rotular un polígono: el centroide si queda holgado; si no (lotes en L o en U), el punto
 *  interior más alejado del borde. */
function polo(r: Anillo): Pt {
  const { minx, miny, maxx, maxy } = caja([r]);
  let mejor: Pt = r[0];
  let dMejor = -1;
  const n = 24;
  for (let i = 1; i < n; i++) {
    for (let j = 1; j < n; j++) {
      const p: Pt = [minx + ((maxx - minx) * i) / n, miny + ((maxy - miny) * j) / n];
      if (!dentro(p, r)) continue;
      const dd = distanciaAnillos(p, [r]);
      if (dd > dMejor) { mejor = p; dMejor = dd; }
    }
  }
  const c = centroide(r);
  return dentro(c, r) && distanciaAnillos(c, [r]) >= 0.8 * dMejor ? c : mejor;
}

/** Planta acotada: calle, lote, retiros rayados, área libre, huella, frente, cotas, norte y escala. */
function plano(doc: JsPDF, d: DatosInforme, bx: number, by: number, bw: number, bh: number, k: Pincel) {
  const { lote, res } = d;
  const { minx, miny, maxx, maxy } = caja([lote.anillo]);
  // Con trazos de afectaciones, el dibujo se abre unos metros alrededor del lote para mostrarlos.
  const trazos = trazosLocales(lote, trazosDe(d.detectadas ?? []));
  const m = margenTrazos(lote, trazos.length > 0);
  const bajoLote = Math.max(CALLE, m);
  const w = Math.max(maxx - minx + 2 * m, 1);
  const h = Math.max(maxy - miny + m + bajoLote, 1);
  const s = Math.min((bw - 18) / w, (bh - 30) / h);
  const ox = bx + 4 + (bw - 18 - w * s) / 2 - (minx - m) * s;
  const oy = by + 12 + (maxy + m) * s;
  const P = ([x, y]: Pt): Pt => [ox + x * s, oy - y * s];
  const camino = (r: Anillo) => {
    const p = r.map(P);
    doc.moveTo(p[0][0], p[0][1]);
    for (let i = 1; i < p.length; i++) doc.lineTo(p[i][0], p[i][1]);
    doc.close();
  };
  const frentes = lote.lados.filter((l) => l.clase === 'frente');

  // Calle.
  k.fill(C.sand);
  for (const l of frentes) {
    camino([l.a, [l.a[0] + l.normal[0] * CALLE, l.a[1] + l.normal[1] * CALLE], [l.b[0] + l.normal[0] * CALLE, l.b[1] + l.normal[1] * CALLE], l.b]);
    doc.fill();
  }
  // Lote en blanco y retiros rayados (lote menos área libre, regla par-impar).
  k.fill(C.white);
  camino(lote.anillo);
  doc.fill();
  doc.saveGraphicsState();
  camino(lote.anillo);
  for (const r of res.libre) camino(r);
  doc.clipEvenOdd();
  doc.discardPath();
  k.draw(C.earth);
  doc.setLineWidth(0.13);
  const [x0, y0] = P([minx, maxy]);
  const [x1, y1] = P([maxx, miny]);
  const alto = y1 - y0;
  for (let t = x0 - alto; t < x1; t += 1.3) doc.line(t, y1, t + alto, y0);
  doc.restoreGraphicsState();
  // Área libre (trazo discontinuo) y huella de planta baja.
  k.draw(C.teal);
  doc.setLineWidth(0.3);
  doc.setLineDashPattern([1.1, 0.8], 0);
  for (const r of res.libre) { camino(r); doc.stroke(); }
  doc.setLineDashPattern([], 0);
  const pb = res.pisosGeo.find((p) => !p.max && p.n === 1);
  k.fill(C.teal10);
  for (const r of pb?.anillos ?? []) { camino(r); doc.fillStroke(); }
  // Lindero y frente.
  k.draw(C.ink);
  doc.setLineWidth(0.35);
  camino(lote.anillo);
  doc.stroke();
  k.draw(C.gold);
  doc.setLineWidth(0.9);
  for (const l of frentes) { const [a, b] = [P(l.a), P(l.b)]; doc.line(a[0], a[1], b[0], b[1]); }
  if (lote.real) {
    doc.setLineWidth(0.6);
    doc.setLineDashPattern([1.2, 0.9], 0);
    for (const l of lote.lados.filter((x) => x.calle && x.clase !== 'frente')) { const [a, b] = [P(l.a), P(l.b)]; doc.line(a[0], a[1], b[0], b[1]); }
    doc.setLineDashPattern([], 0);
  }

  // Afectaciones: eje de ductos y vías, borde de quebradas. Referencial, recortado a la ventana del dibujo;
  // se distingue por el trazo (raya larga) y no solo por el color, para leerse en blanco y negro.
  if (trazos.length) {
    doc.saveGraphicsState();
    camino([[minx - m, maxy + m], [maxx + m, maxy + m], [maxx + m, miny - bajoLote], [minx - m, miny - bajoLote]]);
    doc.clip();
    doc.discardPath();
    for (const t of trazos) {
      k.draw(t.nivel === 'bajo' ? C.earth : C.rojo);
      doc.setLineWidth(0.35);
      doc.setLineDashPattern([0.9, 0.7], 0);
      for (const r of t.areas) { camino(r); doc.stroke(); }
      doc.setLineWidth(t.nivel === 'bajo' ? 0.45 : 0.7);
      doc.setLineDashPattern([2.4, 1.1], 0);
      for (const l of t.lineas) {
        for (let i = 0; i + 1 < l.length; i++) {
          const [a, b] = [P(l[i]), P(l[i + 1])];
          doc.line(a[0], a[1], b[0], b[1]);
        }
      }
    }
    doc.setLineDashPattern([], 0);
    doc.restoreGraphicsState();
  }

  // Rótulos.
  if (pb?.anillos.length) {
    const mayor = pb.anillos.reduce((m, r) => (areaAnillo(r) > areaAnillo(m) ? r : m), pb.anillos[0]);
    const [cx, cy] = P(polo(mayor));
    k.T(`${fmt(res.huella)} m²`, cx, cy, 'MSemi', 9, C.teal, { align: 'center' });
    k.T('HUELLA PB', cx, cy + 3.4, 'OSSemi', 5.8, C.teal, { align: 'center', cs: 0.14 });
  }
  const principal = frentes.reduce<typeof frentes[number] | null>((m, l) => (!m || l.largo > m.largo ? l : m), null);
  if (principal) {
    const mid: Pt = [(principal.a[0] + principal.b[0]) / 2, (principal.a[1] + principal.b[1]) / 2];
    const [lx, ly] = P([mid[0] + principal.normal[0] * CALLE * 0.5, mid[1] + principal.normal[1] * CALLE * 0.5]);
    k.T('CALLE', lx, ly + 1, 'OSSemi', 6.2, C.earth, { align: 'center', cs: 0.2 });
    // Cota del retiro frontal (oro): del lindero hacia adentro.
    if (res.rf > 0) {
      const a = P(mid);
      const b = P([mid[0] - principal.normal[0] * res.rf, mid[1] - principal.normal[1] * res.rf]);
      k.draw(C.gold);
      doc.setLineWidth(0.3);
      doc.line(a[0], a[1], b[0], b[1]);
      for (const p of [a, b]) doc.line(p[0] - 0.7, p[1] + 0.7, p[0] + 0.7, p[1] - 0.7);
      k.T(`${fmt(res.rf, 2)} m`, (a[0] + b[0]) / 2 + 1.6, (a[1] + b[1]) / 2 + 1, 'OSSemi', 6.6, C.gold100);
    }
  }
  // Cotas generales: el frente de abajo (medido en el plano) bajo la calle y el fondo a la derecha.
  const abajo = frentes.filter((l) => l.normal[1] < -0.7);
  let yFin = P([0, miny])[1] + (abajo.length ? CALLE * s : 0);
  if (abajo.length) {
    const xs = abajo.flatMap((l) => [P(l.a)[0], P(l.b)[0]]);
    const yCota = Math.max(...abajo.flatMap((l) => [P(l.a)[1], P(l.b)[1]])) + CALLE * s + 5;
    cota(doc, k, Math.min(...xs), yCota, Math.max(...xs), yCota, `${fmt(abajo.reduce((t, l) => t + l.largo, 0), 2)} m`, 'abajo');
    yFin = yCota;
  }
  const xF = P([maxx, 0])[0] + 6;
  cota(doc, k, xF, P([0, maxy])[1], xF, P([0, miny])[1], `${fmt(maxy - miny, 2)} m`, 'derecha');

  // Norte.
  const nx = bx + bw - 7;
  const ny = by + 7;
  k.draw(C.ink);
  doc.setLineWidth(0.2);
  doc.circle(nx, ny, 3, 'S');
  const [vx, vy] = [lote.norte[0], -lote.norte[1]];
  k.fill(C.ink);
  doc.triangle(nx + vx * 2.6, ny + vy * 2.6, nx - vy * 1.1, ny + vx * 1.1, nx + vy * 1.1, ny - vx * 1.1, 'F');
  k.T('N', nx + vx * 5.4, ny + vy * 5.4 + 1, 'OSSemi', 6.4, C.ink, { align: 'center' });

  // Escala gráfica.
  const opciones = [1, 2, 5, 10, 20, 50, 100, 200];
  const L = opciones.find((o) => o * s >= 18) ?? 200;
  const ex = bx + 4;
  const ey = Math.min(by + bh - 2, yFin + 11);
  k.draw(C.ink);
  doc.setLineWidth(0.2);
  k.fill(C.ink);
  doc.rect(ex, ey - 1.2, (L * s) / 2, 1.2, 'FD');
  doc.rect(ex + (L * s) / 2, ey - 1.2, (L * s) / 2, 1.2, 'S');
  k.T('0', ex, ey - 2.2, 'OS', 6.2, C.earth, { align: 'center' });
  k.T(`${L} m`, ex + L * s, ey - 2.2, 'OS', 6.2, C.earth, { align: 'center' });
}

function cota(doc: JsPDF, k: Pincel, xa: number, ya: number, xb: number, yb: number, texto: string, lado: 'abajo' | 'derecha') {
  k.draw(C.ink);
  doc.setLineWidth(0.18);
  doc.line(xa, ya, xb, yb);
  for (const [x, y] of [[xa, ya], [xb, yb]]) doc.line(x - 0.7, y + 0.7, x + 0.7, y - 0.7);
  if (lado === 'abajo') k.T(texto, (xa + xb) / 2, ya - 1.2, 'OSSemi', 7, C.ink, { align: 'center' });
  else k.T(texto, xa + 3.2, (ya + yb) / 2, 'OSSemi', 7, C.ink, { align: 'center', angle: 90 });
}

/** Corte esquemático a lo largo del fondo: calle, retiros, pisos y altura, a escala real.
 *  Devuelve el alto que ocupó (un lote hondo con pocos pisos deja un corte bajo). */
function corte(doc: JsPDF, d: DatosInforme, bx: number, by: number, bw: number, bh: number, k: Pincel): number {
  const { res, lote } = d;
  const { miny, maxy } = caja([lote.anillo]);
  const fondo = Math.max(maxy - miny, 1);
  const basicos = res.pisosGeo.filter((p) => !p.max && p.area > 0 && p.anillos.length);
  const maximos = res.pisosGeo.filter((p) => p.max && p.area > 0 && p.anillos.length);
  const n = basicos.length + maximos.length;
  const Hm = Math.max(n * res.hp, 3);
  const s = Math.min((bw - 16) / (fondo + CALLE), (bh - 14) / (Hm * 1.12));
  const usado = Math.min(bh, Hm * 1.12 * s + 16);
  const gx = bx + 12 + CALLE * s;
  const gy = by + usado - 6;
  // Suelo y calle.
  k.fill(C.sand);
  doc.rect(gx - CALLE * s, gy, CALLE * s, 1.4, 'F');
  k.draw(C.ink);
  doc.setLineWidth(0.3);
  doc.line(gx - CALLE * s, gy, gx + fondo * s + 2, gy);
  doc.setLineWidth(0.2);
  doc.line(gx, gy, gx, gy + 2.4);
  doc.line(gx + fondo * s, gy, gx + fondo * s, gy + 2.4);
  k.T('CALLE', gx - (CALLE * s) / 2, gy + 4.8, 'OSSemi', 5.6, C.earth, { align: 'center', cs: 0.14 });
  k.T(`${fmt(fondo, 2)} m de fondo`, gx + (fondo * s) / 2, gy + 4.8, 'OS', 6.4, C.earth, { align: 'center' });
  // Pisos: cada uno con la profundidad de su huella.
  const prof = (anillos: Anillo[]) => { const b = caja(anillos); return [b.miny - miny, b.maxy - miny]; };
  [...basicos, ...maximos].forEach((p, i) => {
    const [a, b] = prof(p.anillos);
    const x = gx + a * s;
    const ancho = (b - a) * s;
    const y = gy - (i + 1) * res.hp * s;
    const altoP = res.hp * s;
    if (p.max) {
      k.draw(C.gold);
      doc.setLineWidth(0.35);
      doc.setLineDashPattern([0.8, 0.6], 0);
      doc.rect(x, y, ancho, altoP, 'S');
      doc.setLineDashPattern([], 0);
    } else {
      k.fill(C.teal10);
      k.draw(C.teal);
      doc.setLineWidth(0.3);
      doc.rect(x, y, ancho, altoP, 'FD');
    }
  });
  // Cota de altura (oro) a la izquierda del volumen básico.
  if (basicos.length) {
    const [a] = prof(basicos[0].anillos);
    const xc = gx + a * s - 3;
    const top = gy - basicos.length * res.hp * s;
    k.draw(C.gold);
    doc.setLineWidth(0.3);
    doc.line(xc, gy, xc, top);
    for (const y of [gy, top]) doc.line(xc - 0.7, y + 0.7, xc + 0.7, y - 0.7);
    k.T(`${fmt(basicos.length * res.hp, 1)} m`, xc - 1.6, (gy + top) / 2, 'OSSemi', 6.6, C.gold100, { align: 'center', angle: 90 });
    const [aa, bb] = prof(basicos[0].anillos);
    const pisosB = `${basicos.length} ${basicos.length === 1 ? 'piso' : 'pisos'}`;
    const rotulo = maximos.length ? `${pisosB} + ${maximos.length} con concesión` : pisosB;
    k.T(rotulo, gx + ((aa + bb) / 2) * s, gy - n * res.hp * s - 2, 'OSSemi', 7, C.teal, { align: 'center' });
  }
  return usado;
}
