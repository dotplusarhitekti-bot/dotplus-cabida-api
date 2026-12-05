/* ============================================================================
   Herramienta de cabida de doT+ Architects · "¿Cuánto se puede construir en tu terreno?"
   ----------------------------------------------------------------------------
     · número de predio → forma real del lote, calle y zonificación del PUGS 2024
       por ubicación (sin IRM);
     · IRM en PDF → zonificación y retiros oficiales + la forma del catastro.
   El cálculo corre en las funciones de dotplus-cabida (Vercel); three, pdf.js y jsPDF
   se cargan solo cuando hacen falta. El informe PDF pide nombre, correo y WhatsApp y
   avisa a la oficina de doT+ (/Principal/EnviarCabida del sitio).
   ============================================================================ */
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from 'react';
import type { Anillo, Forma, LoteBase, LoteGeo } from './cabida/geometria';
import { type Afectacion, type Resultado, type TextosIRM, fmt } from './cabida/calculo';
import { type PredioCatastro, buscarPredio, manzanaDelLote, normalizarBusqueda, zonasPUGS } from './cabida/geoquito';
import { type ZonaNormativa, leerIRM } from './cabida/irm';
import { CONTACTO, EJEMPLO_ZONA, WA_NUMBER } from './cabida/datos';
import {
  type AreaSrc, type Campo, type Ficha, type FuenteDato, type Fuentes, type Origen, type Valores,
  FICHA_EJEMPLO, areaDe, armarValores, formaDe, fuenteDeOrigen, pedidoCalculo, valoresDeZona,
} from './cabida/valores';
import { afectacionesEnServidor, prepararEnServidor, useCalculo } from './cabida/servidor';
import ejemploJson from './ejemplo.json';
import { Implantacion } from './cabida/Implantacion';
import { trazosDe } from './cabida/trazos';
import { Visor3D, type Visor3DHandle } from './cabida/Visor3D';
import { FormularioInforme, type LeadCabida } from './cabida/FormularioInforme';
import { AfectacionesLote, type EstadoAfectaciones, SIN_AFECTACIONES, enumerar } from './cabida/AfectacionesLote';
import { type Pendiente, type Verificacion, filasPisos, generarInforme, nombreArchivo } from './cabida/informePdf';

// ── Tipos y constantes ─────────────────────────────────────────────────────
// Los valores del formulario y su origen viven en cabida/valores.ts; el cálculo, en el servidor
// (api/cabida.ts, vía cabida/servidor.ts).

type Estado = { tipo: 'info' | 'cargando' | 'ok' | 'error'; texto: ReactNode };

const ETIQUETA_FUENTE: Record<FuenteDato, string> = {
  irm: 'IRM', pugs: 'PUGS', catastro: 'catastro', derivado: 'derivado', supuesto: 'supuesto', ejemplo: 'ejemplo', manual: 'editado',
};

const FORMAS: Record<Forma, string> = { A: '(A) Aislada', B: '(B) Pareada', C: '(C) Continua', D: '(D) Sobre línea de fábrica' };

/** Qué limita la huella de planta baja, como se lee en la tarjeta. */
const LIMITA: Record<Resultado['limPB'], string> = { 'COS PB': 'COS PB', retiros: 'retiros', franja: 'retiros y franja de protección' };

/** Hay edificabilidad general máxima: los pisos de más se pagan con la concesión onerosa de derechos (COD). */
const conCOD = (c: Resultado) => c.ext.length > 0 && c.extra > 0;

const LEAD_KEY = 'cabida_lead';
/** El ejemplo ya calculado (scripts/ejemplo.ts, al compilar): al abrir no se llama al servidor. */
const ejemplo = ejemploJson as unknown as { clave: string; lote: LoteBase; calc: import('./cabida/calculo').Calculado };
const trackWaClick = (donde: string) => fbq('trackCustom', 'ClickWhatsAppCabida', { donde });
const Eyebrow = ({ children }: { children: ReactNode; teal?: boolean }) => <span className="cab-eyebrow">{children}</span>;

const fbq = (...args: unknown[]) => {
  const f = (window as { fbq?: (...a: unknown[]) => void }).fbq;
  if (typeof f === 'function') f(...args);
};

// ── Verificaciones ─────────────────────────────────────────────────────────

function verificaciones(
  c: Resultado, lote: LoteGeo, ficha: Ficha,
  zona: ZonaNormativa | undefined, origen: Origen, lotemin: number, frentemin: number, afects: Afectacion[] = [],
): Verificacion[] {
  const L: Verificacion[] = [];
  if (lotemin) {
    L.push(c.A >= lotemin
      ? ['ok', 'Cumple', `El lote (${fmt(c.A)} m²) cumple el lote mínimo de ${fmt(lotemin)} m².`]
      : ['warn', 'Bajo mínimo', `El lote (${fmt(c.A)} m²) es menor al lote mínimo de ${fmt(lotemin)} m²: se puede edificar como lote existente, pero no subdividir.`]);
    if (c.A >= 2 * lotemin) L.push(['info', 'Nota', `El área permitiría subdividir en hasta ${Math.floor(c.A / lotemin)} lotes, si se cumplen los frentes mínimos.`]);
  }
  if (frentemin) {
    L.push(c.F >= frentemin
      ? ['ok', 'Cumple', `El frente (${fmt(c.F, 2)} m) cumple el mínimo de ${fmt(frentemin)} m.`]
      : ['warn', 'Revisar', `El frente (${fmt(c.F, 2)} m) es menor al mínimo de ${fmt(frentemin)} m.`]);
  }
  if (c.limPB === 'retiros') {
    L.push(['warn', 'Límite', `Los retiros reducen la huella: el COS PB permitiría ${fmt(c.huellaCOS)} m², pero con la forma del lote solo quedan ${fmt(c.areaLibre)} m² libres de retiros.`]);
  } else if (c.limPB === 'franja') {
    // Regla del 26-ago-2026: la franja no baja el COS; si la huella no cabe, el lote no agota su COS.
    L.push(['warn', 'Adosamiento', `Descontada la franja de protección quedan ${fmt(c.aprovechable)} m² aprovechables y la huella del COS PB (${fmt(c.huellaCOS)} m²) no cabe: el lote no agota su COS. La salida es evaluar el adosamiento, con informe técnico de la Administración zonal.`]);
  } else {
    L.push(['ok', 'Cumple', c.franja > 0
      ? `Descontada la franja de protección, la huella del COS PB cabe en los ${fmt(c.aprovechable)} m² aprovechables.`
      : 'Los retiros dejan espacio para toda la huella del COS PB.']);
  }
  if (c.areaLibre <= 0.01) L.push(['bad', 'Sin área', 'Con estos retiros y esta forma de lote no queda área edificable.']);
  const franjas = afects.filter((a) => a.clase === 'franja' && (a.relacion === 'cruza' || a.relacion === 'franja'));
  if (franjas.length && c.franja <= 0) {
    L.push(['info', 'Franja', `${franjas.length === 1 ? 'Una franja de protección toca' : 'Franjas de protección tocan'} el lote (ver Afectaciones). No cambian el COS, pero sí dónde se construye: si sabes cuánto del lote ocupan, ingrésalo en “Franja de protección” y verás si la construcción cabe.`]);
  }
  if (afects.some((a) => a.clase === 'vial' && a.nivel !== 'bajo')) {
    L.push(['warn', 'Vía', 'Hay una afectación vial (ver Afectaciones). Si la vía se abre o se ensancha, el lote se reduce y con él lo que se puede construir.']);
  }
  const sum = c.cospb * c.pisos;
  if (c.pisos && Math.abs(sum - c.costot) > 0.011) {
    L.push(['info', 'Nota', `El COS total (${fmt(c.costot * 100)} %) difiere de COS PB × pisos (${fmt(sum * 100)} %). Se aplica el menor.`]);
  }
  if (c.ext.length) L.push(['info', 'Nota', `Los pisos ${c.pisos + 1} a ${c.pmax} requieren pago de Concesión Onerosa de Derechos.`]);
  if (zona && !zona.valida && origen !== 'ejemplo') L.push(['bad', 'No edificable', 'La zonificación elegida no tiene aprovechamiento constructivo (protección).']);
  const otrosCalle = lote.lados.filter((l) => l.calle && l.clase !== 'frente');
  if (lote.real && otrosCalle.length) {
    L.push(['info', 'Esquinero', `${otrosCalle.length === 1 ? 'Otro lado del lote da' : 'Otros lados del lote dan'} a la calle (línea dorada punteada en la implantación). Si el IRM pide retiro frontal también ahí, tócalos para marcarlos como frente.`]);
  }
  if (ficha.horizontal) {
    L.push(['info', 'Prop. horizontal', 'El predio es una unidad en propiedad horizontal: la edificabilidad corresponde a todo el lote y se comparte con los demás copropietarios.']);
  }
  if (ficha.areaEscritura && ficha.areaGrafica) {
    const dif = Math.abs(ficha.areaEscritura - ficha.areaGrafica) / ficha.areaEscritura;
    if (dif > 0.05) {
      L.push(['warn', 'Áreas', `El área de escritura (${fmt(ficha.areaEscritura, 2)} m²) y la gráfica (${fmt(ficha.areaGrafica, 2)} m²) difieren ${fmt(dif * 100, 1)} %: puede requerir regularización de áreas antes de vender o construir.`]);
    }
  }
  return L;
}

/** Lo que falta para pasar de la cabida a una decisión: va a la hoja de pendientes del informe. */
function pendientesDe(
  c: Resultado, lote: LoteGeo, ficha: Ficha, fuenteZona: FuenteDato, zonas: ZonaNormativa[], afects: Afectacion[] = [],
): Pendiente[] {
  const P: Pendiente[] = [];
  // Primero las afectaciones: son lo que más cambia la decisión sobre el lote. Ocupan hasta tres
  // lugares (con más de tres, dos y un resumen) para que entren la COD y el diagnóstico.
  const serias = afects.filter((a) => a.nivel !== 'bajo');
  const primeras = serias.length > 3 ? serias.slice(0, 2) : serias;
  for (const a of primeras) {
    P.push({
      nombre: a.titulo,
      texto: `${a.detalle} ${a.efecto} doT+: ${a.servicio.charAt(0).toLowerCase()}${a.servicio.slice(1)}.`,
      emisor: a.entidad, plazo: a.clase === 'altura' || a.clase === 'riesgo' ? 'Antes de diseñar' : 'Antes del anteproyecto',
    });
  }
  if (serias.length > 3) {
    P.push({
      nombre: `${serias.length - 2} afectaciones más`,
      texto: `${enumerar(serias.slice(2).map((a) => a.titulo))}. El detalle está en la herramienta y doT+ las revisa en la primera reunión.`,
      emisor: 'Municipio de Quito · varias entidades', plazo: 'Antes del anteproyecto',
    });
  }
  if (conCOD(c)) {
    P.push({
      nombre: 'Calcular la concesión onerosa de derechos',
      texto: `Los pisos ${c.pisos + 1} a ${c.pmax} de la edificabilidad máxima (${fmt(c.extra)} m² más) se habilitan pagando la concesión onerosa al Municipio. doT+ calcula cuánto pagaría por este predio.`,
      emisor: 'Municipio de Quito · doT+ calcula el monto', plazo: 'Antes de decidir la altura',
    });
  }
  if (c.limPB === 'franja') {
    P.push({
      nombre: 'Evaluar el adosamiento',
      texto: `Descontada la franja de protección, la huella del COS PB no cabe en el área aprovechable (${fmt(c.aprovechable)} m²). El adosamiento permite recuperarla, con informe técnico de la Administración zonal.`,
      emisor: 'Administración zonal · doT+ lo gestiona', plazo: 'Antes del anteproyecto',
    });
  }
  if (fuenteZona === 'pugs') {
    P.push({
      nombre: 'Confirmar la norma con el IRM del predio',
      texto: 'La zonificación se leyó del PUGS 2024 en la ubicación del lote. El IRM fija los retiros, la altura y las afectaciones oficiales; con él este cálculo deja de ser estimado.',
      emisor: 'Municipio de Quito · consulta del IRM', plazo: 'Antes de decidir',
    });
  } else if (ficha.afectaciones.length && !serias.length) {
    P.push({
      nombre: 'Revisar las afectaciones del IRM',
      texto: 'El IRM registra afectaciones o protecciones sobre el lote. Las franjas no cambian el COS, pero sí dónde se construye; la afectación vial puede reducir el lote.',
      emisor: 'Municipio de Quito · entidad que la emite', plazo: 'Antes del anteproyecto',
    });
  }
  if (zonas.length > 1) {
    P.push({
      nombre: 'Definir qué parte del lote corresponde a cada zonificación',
      texto: `El lote toca ${zonas.length} zonificaciones. El cálculo usa una sola; el área de las demás se descuenta del COS como otra zonificación.`,
      emisor: 'Municipio de Quito · IRM', plazo: 'Antes de decidir',
    });
  }
  if (ficha.areaEscritura && ficha.areaGrafica && Math.abs(ficha.areaEscritura - ficha.areaGrafica) / ficha.areaEscritura > 0.05) {
    P.push({
      nombre: 'Regularizar la diferencia de áreas',
      texto: `La escritura dice ${fmt(ficha.areaEscritura, 2)} m² y el catastro ${fmt(ficha.areaGrafica, 2)} m². La diferencia se regulariza antes de vender o de aprobar planos.`,
      emisor: 'Administración zonal', plazo: 'Antes de vender o construir',
    });
  }
  if (lote.real && lote.lados.some((l) => l.calle && l.clase !== 'frente')) {
    P.push({
      nombre: 'Confirmar los retiros de un lote esquinero',
      texto: 'Otro lado del lote da a la calle. Si el IRM pide retiro frontal también ahí, la huella se reduce.',
      emisor: 'Municipio de Quito · IRM', plazo: 'Antes del anteproyecto',
    });
  }
  // La hoja de pendientes tiene lugar para seis: el valor del suelo (el diagnóstico) siempre entra.
  const cierre: Pendiente[] = [
    {
      nombre: 'Estudio de cabida y anteproyecto',
      texto: 'Con la norma clara se prueba qué proyecto conviene en el lote: número de unidades, áreas, costos y etapas.',
      emisor: 'doT+ Architects · primera reunión sin costo', plazo: 'Antes de invertir',
    },
    {
      nombre: 'Levantamiento topográfico',
      texto: 'La forma del catastro es referencial. Un levantamiento confirma linderos, áreas y pendientes antes de diseñar.',
      emisor: 'Topógrafo · doT+ lo coordina', plazo: 'Antes del anteproyecto',
    },
  ];
  return [...P.slice(0, 5), ...cierre].slice(0, 6);
}

// ── Página ─────────────────────────────────────────────────────────────────


export default function CabidaPage() {
  const visor = useRef<Visor3DHandle>(null);
  const ctlBusqueda = useRef<AbortController | null>(null);

  const inicial = useMemo(() => armarValores(FICHA_EJEMPLO, EJEMPLO_ZONA, 'ejemplo', 'ejemplo', 'esc'), []);
  const [origen, setOrigen] = useState<Origen>('ejemplo');
  const [ficha, setFicha] = useState<Ficha>(FICHA_EJEMPLO);
  const [zonas, setZonas] = useState<ZonaNormativa[]>([EJEMPLO_ZONA]);
  const [fuenteZona, setFuenteZona] = useState<FuenteDato>('ejemplo');
  const [zonaIdx, setZonaIdx] = useState(0);
  const [loteBase, setLoteBase] = useState<LoteBase | null>(ejemplo.lote);
  const [frentes, setFrentes] = useState<number[]>(ejemplo.lote.frentes);
  const [formaReal, setFormaReal] = useState(true);
  const [areaSrc, setAreaSrc] = useState<AreaSrc>('esc');
  const [valores, setValores] = useState<Valores>(inicial.valores);
  const [fuentes, setFuentes] = useState<Fuentes>(inicial.fuentes);
  const [estado, setEstado] = useState<Estado>({
    tipo: 'info',
    texto: <>Estás viendo un <b>ejemplo</b> (lote ficticio de 750 m², zonificación A603-35). Escribe tu número de predio o sube tu IRM para analizar tu terreno.</>,
  });
  const [texto, setTexto] = useState('');
  const [ver, setVer] = useState({ girar: true, max: true });
  const [arrastrando, setArrastrando] = useState(false);
  const [copiado, setCopiado] = useState('');
  const [form, setForm] = useState<{ abierto: boolean; paso: 'form' | 'gracias'; generando: boolean; error: string | null; lead: LeadCabida | null }>({
    abierto: false, paso: 'form', generando: false, error: null, lead: null,
  });
  // Afectaciones del lote (api/afectaciones.ts): llegan después de la cabida y no la frenan.
  const [afect, setAfect] = useState<EstadoAfectaciones>(SIN_AFECTACIONES);

  // ── Cálculo: en el servidor (api/cabida.ts). Mientras llega, queda el resultado anterior. ──
  const forma = formaDe(valores);
  const pedido = useMemo(() => pedidoCalculo(loteBase, formaReal, frentes, valores), [loteBase, formaReal, frentes, valores]);
  const entradas = pedido.entradas;
  const calculo = useCalculo(pedido, ejemplo);
  const { lote, res } = calculo;
  const zona = zonas[zonaIdx];
  const checks = useMemo(
    () => verificaciones(res, lote, ficha, zona, origen, entradas.lotemin, entradas.frentemin, afect.lista),
    [res, lote, ficha, zona, origen, entradas.lotemin, entradas.frentemin, afect.lista],
  );
  const trazos = useMemo(() => trazosDe(afect.lista), [afect.lista]);
  const cargando = estado.tipo === 'cargando';

  // ── Aplicar un predio nuevo (consulta o IRM) ──
  const aplicar = (n: { origen: Origen; ficha: Ficha; zonas: ZonaNormativa[]; fuenteZona: FuenteDato; zonaIdx: number; loteBase: LoteBase | null }) => {
    const src: AreaSrc = n.ficha.areaEscritura != null ? 'esc' : 'graf';
    const a = armarValores(n.ficha, n.zonas[n.zonaIdx], n.fuenteZona, n.origen, src);
    setOrigen(n.origen);
    setFicha(n.ficha);
    setZonas(n.zonas);
    setFuenteZona(n.fuenteZona);
    setZonaIdx(n.zonaIdx);
    setLoteBase(n.loteBase);
    setFrentes(n.loteBase?.frentes ?? []);
    setFormaReal(!!n.loteBase);
    setAreaSrc(src);
    setValores(a.valores);
    setFuentes(a.fuentes);
  };

  const nuevoControl = () => {
    ctlBusqueda.current?.abort();
    const ctl = new AbortController();
    ctlBusqueda.current = ctl;
    return ctl;
  };

  /** Busca las afectaciones del lote que se acaba de aplicar (en segundo plano: la cabida ya está en pantalla). */
  const detectar = (anillo: Anillo | null, irm: TextosIRM | null, ctl: AbortController) => {
    if (!anillo && !irm) {
      setAfect(SIN_AFECTACIONES);
      return;
    }
    setAfect({ estado: 'buscando', lista: [], geoquito: null });
    afectacionesEnServidor({ anillo, irm }, ctl.signal).then(
      (r) => {
        if (!ctl.signal.aborted) setAfect({ estado: 'listo', lista: r.lista, geoquito: r.geoquito });
      },
      (e) => {
        if (ctl.signal.aborted) return;
        console.error('cabida: no se pudieron revisar las afectaciones', e);
        setAfect({ estado: 'error', lista: [], geoquito: null });
      },
    );
  };

  const fichaDeCatastro = (p: PredioCatastro): Ficha => ({
    predio: p.predio, clave: p.clave, direccion: null, barrio: null, parroquia: p.parroquia, admzonal: p.admzonal,
    clasificacion: null, fecha: null, areaEscritura: p.areaEscritura, areaGrafica: p.areaGrafica, areaLevantamiento: null,
    frente: p.frente, avaluoTotal: null, horizontal: p.horizontal, afectaciones: [], vias: [], observaciones: [],
  });

  const buscar = async (valor: string) => {
    if (!normalizarBusqueda(valor)) {
      setEstado({ tipo: 'error', texto: 'Escribe el número de predio (solo números) o la clave catastral.' });
      return;
    }
    const ctl = nuevoControl();
    setEstado({ tipo: 'cargando', texto: 'Buscando el predio en el catastro de Quito…' });
    let paso: 'catastro' | 'calculo' = 'catastro';
    try {
      const p = await buscarPredio(valor, ctl.signal);
      if (ctl.signal.aborted) return;
      if (!p) {
        setEstado({
          tipo: 'error',
          texto: <>No encontramos el predio <b>{valor.trim()}</b> en el catastro de Quito. Revisa el número (está en el IRM o en la carta del impuesto predial) o sube el IRM.</>,
        });
        return;
      }
      setEstado({ tipo: 'cargando', texto: 'Leyendo la forma del lote y la zonificación del PUGS…' });
      const manzana = await manzanaDelLote(p.anillo, ctl.signal);
      paso = 'calculo';
      const prep = await prepararEnServidor(p.anillo, { frente: p.frente, manzana }, ctl.signal);
      paso = 'catastro';
      const zs = await zonasPUGS(prep.puntos, ctl.signal);
      if (ctl.signal.aborted) return;
      const idx = Math.max(0, zs.findIndex((z) => z.valida));
      aplicar({ origen: 'predio', ficha: fichaDeCatastro(p), zonas: zs, fuenteZona: 'pugs', zonaIdx: idx, loteBase: prep.lote });
      detectar(p.anillo, null, ctl);
      fbq('trackCustom', 'CabidaConsulta', { metodo: 'predio' });
      if (!zs.length) {
        setEstado({ tipo: 'error', texto: <>Encontramos el lote <b>{p.predio}</b>, pero el PUGS no respondió. Ingresa la zonificación a mano o sube el IRM.</> });
        return;
      }
      setEstado({
        tipo: 'ok',
        texto: (
          <>
            Listo: predio <b>{p.predio}</b>{p.parroquia ? <> en {p.parroquia}</> : null}, zonificación <b>{zs[idx].zona}</b> según el PUGS 2024.
            {' '}Los retiros y la altura son <b>supuestos</b>: sube tu IRM para usar los oficiales.
            {zs.length > 1 ? <> El lote toca {zs.length} zonificaciones: elige cuál analizar en “Datos para el cálculo”.</> : null}
          </>
        ),
      });
    } catch {
      if (ctl.signal.aborted) return;
      setEstado({
        tipo: 'error',
        texto: paso === 'calculo'
          ? 'No pudimos procesar la forma del lote. Prueba de nuevo en un momento o sube el IRM en PDF.'
          : 'El servicio del Municipio no respondió. Prueba de nuevo en un momento o sube el IRM en PDF.',
      });
    }
  };

  const subirIRM = async (archivo: File) => {
    const ctl = nuevoControl();
    setEstado({ tipo: 'cargando', texto: `Leyendo ${archivo.name}…` });
    const r = await leerIRM(archivo);
    if (ctl.signal.aborted) return;
    // `=== false` y no `!r.ok`: sin strictNullChecks, TypeScript no estrecha la unión con `!`.
    if (r.ok === false) {
      const fallo = r as Extract<typeof r, { ok: false }>;
      const motivo = {
        'sin-texto': 'Este PDF no tiene texto seleccionable (parece escaneado). Escribe el número de predio o ingresa los datos a mano en “Datos para el cálculo”.',
        'sin-pugs': 'No encontramos la sección de zonificación PUGS en este PDF. ¿Es un IRM del Distrito Metropolitano de Quito?',
        error: `No se pudo leer el PDF${fallo.detalle ? ` (${fallo.detalle})` : ''}. Prueba con otro archivo o escribe el número de predio.`,
      }[fallo.motivo];
      setEstado({ tipo: 'error', texto: motivo });
      return;
    }
    const D = (r as Extract<typeof r, { ok: true }>).datos;
    let base: LoteBase | null = null;
    let cat: PredioCatastro | null = null;
    if (D.predio) {
      setEstado({ tipo: 'cargando', texto: 'IRM leído. Buscando la forma del lote en el catastro…' });
      try {
        cat = await buscarPredio(D.predio, ctl.signal);
        if (cat) {
          const manzana = await manzanaDelLote(cat.anillo, ctl.signal);
          base = (await prepararEnServidor(cat.anillo, { frente: D.frente ?? cat.frente, manzana }, ctl.signal)).lote;
        }
      } catch {
        // Sin forma real: se modela como rectángulo.
      }
    }
    if (ctl.signal.aborted) return;
    const nueva: Ficha = {
      predio: D.predio ?? null, clave: D.clave ?? null, direccion: D.direccion ?? null, barrio: D.barrio ?? null,
      parroquia: D.parroquia ?? cat?.parroquia ?? null, admzonal: cat?.admzonal ?? null, clasificacion: D.clasificacion ?? null,
      fecha: D.fecha ?? null, areaEscritura: D.areaEscritura, areaGrafica: D.areaGrafica, areaLevantamiento: D.areaLevantamiento,
      frente: D.frente ?? cat?.frente ?? null, avaluoTotal: D.avaluoTotal, horizontal: cat?.horizontal ?? false,
      afectaciones: D.afectaciones, vias: D.vias, observaciones: D.observaciones,
    };
    const idx = Math.max(0, D.zonas.findIndex((z) => z.valida));
    aplicar({ origen: 'irm', ficha: nueva, zonas: D.zonas, fuenteZona: 'irm', zonaIdx: idx, loteBase: base });
    // Del IRM viajan solo sus secciones de afectaciones, vías y observaciones (nada de la ficha del titular).
    detectar(cat?.anillo ?? null, { afectaciones: D.afectaciones, vias: D.vias, observaciones: D.observaciones }, ctl);
    fbq('trackCustom', 'CabidaConsulta', { metodo: 'irm' });
    setEstado({
      tipo: 'ok',
      texto: (
        <>
          Listo: predio <b>{D.predio || '—'}</b>, zonificación <b>{D.zonas[idx].zona}</b> (IRM).{' '}
          {base ? 'La forma del lote viene del catastro.' : 'No encontramos la forma en el catastro: usamos un rectángulo de frente × fondo.'}
          {' '}Revisa los datos marcados como “derivado” o “supuesto”.
        </>
      ),
    });
  };

  // Enlace directo: dotplusarchitects.com/Principal/Cabida?predio=1234567
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('predio');
    if (p && normalizarBusqueda(p)) {
      setTexto(p);
      void buscar(p);
    }
    return () => ctlBusqueda.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Edición manual ──
  const cambiar = (k: Campo) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const val = e.target.value;
    setValores((v) => ({ ...v, [k]: val }));
    setFuentes((f) => ({ ...f, [k]: 'manual' }));
    if (k === 'area') setAreaSrc('man');
  };

  const cambiarZona = (i: number) => {
    setZonaIdx(i);
    const z = valoresDeZona(zonas[i], fuenteZona);
    setValores((v) => ({ ...v, ...z.v }));
    setFuentes((f) => ({ ...f, ...z.f }));
  };

  const cambiarAreaSrc = (src: AreaSrc) => {
    setAreaSrc(src);
    if (src === 'man') return;
    const a = areaDe(ficha, src);
    if (a != null) {
      setValores((v) => ({ ...v, area: String(Math.round(a * 100) / 100) }));
      setFuentes((f) => ({ ...f, area: fuenteDeOrigen(origen) }));
    }
  };

  const tocarLado = (i: number) => {
    setFrentes((f) => (f.includes(i) ? (f.length > 1 ? f.filter((x) => x !== i) : f) : [...f, i].sort((a, b) => a - b)));
  };

  // ── Informe y lead ──
  const predioReal = origen !== 'ejemplo' ? ficha.predio : null;
  // El WhatsApp nombra las afectaciones que marcó la herramienta: Asesorías sabe de qué hablar.
  const marcas = afect.lista.filter((a) => a.nivel !== 'bajo').map((a) => a.corto);
  const marcasTx = marcas.length ? `. Marca ${enumerar(marcas.slice(0, 3))}${marcas.length > 3 ? ' y otras' : ''},` : '';
  const waTexto = predioReal
    ? `Hola, vi la cabida del predio ${predioReal} en la web de doT+${marcasTx} y quiero saber qué proyecto conviene en el terreno.`
    : 'Hola, vi la herramienta de cabida de doT+ y quiero saber qué proyecto conviene en mi terreno.';
  const waHref = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(waTexto)}`;
  const waAfect = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(
    `Hola, la cabida del predio ${predioReal ?? ''} en la web de doT+ marca ${enumerar(afect.lista.slice(0, 3).map((a) => a.corto))}. Quiero saber cuánto afecta a lo que puedo construir y cómo se resuelve.`,
  )}`;
  // Concesión onerosa de derechos: el visitante pide el cálculo del monto por WhatsApp.
  const waCod = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(
    `Hola, vi la cabida ${predioReal ? `del predio ${predioReal} ` : ''}en la web de doT+. Quiero saber cuánto pagaría de concesión onerosa (COD) para llegar a la edificabilidad máxima: ${res.pmax} pisos, ${fmt(res.extra)} m² más.`,
  )}`;
  const contactoHref = '/Principal/Office';

  const leadGuardado = (): LeadCabida | null => {
    try {
      const s = sessionStorage.getItem(LEAD_KEY);
      return s ? (JSON.parse(s) as LeadCabida) : null;
    } catch {
      return null;
    }
  };

  const generar = async (lead: LeadCabida) => {
    setForm((f) => ({ ...f, generando: true, error: null, lead }));
    try {
      // El informe usa el cálculo de lo que hay en pantalla: si todavía viene en camino, lo espera.
      const c = await calculo.listo();
      const doc = await generarInforme({
        res: c.res, lote: c.lote,
        ficha: {
          predio: predioReal, ejemplo: origen === 'ejemplo', clave: ficha.clave, direccion: ficha.direccion,
          parroquia: ficha.parroquia, barrio: ficha.barrio, horizontal: ficha.horizontal,
          areaEscritura: ficha.areaEscritura, areaGrafica: ficha.areaGrafica,
        },
        zona: { codigo: zona?.codigo || valores.cod || 'Sin código', uso: zona?.uso },
        fuenteZona: fuenteZona === 'irm' ? 'irm' : fuenteZona === 'pugs' ? 'pugs' : 'ejemplo',
        lotemin: entradas.lotemin, frentemin: entradas.frentemin,
        verificaciones: verificaciones(c.res, c.lote, ficha, zona, origen, entradas.lotemin, entradas.frentemin, afect.lista),
        pendientes: pendientesDe(c.res, c.lote, ficha, fuenteZona, zonas, afect.lista),
        afectaciones: ficha.afectaciones,
        detectadas: afect.lista,
        nombre: lead.nombre,
      });
      doc.save(nombreArchivo(predioReal));
      setForm((f) => ({ ...f, generando: false, abierto: true, paso: 'gracias' }));
    } catch (e) {
      console.error('informe de cabida', e);
      setForm((f) => ({ ...f, generando: false, abierto: true, paso: 'form', error: 'No pudimos generar el PDF.' }));
    }
  };

  const enviarLead = (lead: LeadCabida) => {
    // 1) Pixel primero (si el sitio lo tiene): solo la primera vez de la sesión.
    if (!leadGuardado()) {
      fbq('track', 'Lead', { content_category: 'cabida', content_name: 'Informe de cabida' });
      fbq('trackCustom', 'LeadCabida', { metodo: origen });
    }
    // 2) Aviso a la oficina de doT+ en segundo plano: la descarga no lo espera. Lleva la cabida de
    //    lo que hay en pantalla (si el cálculo viene en camino, la espera; si falla, la anterior).
    void calculo.listo()
      .then((c) => c.res, () => res)
      .then((r) => {
        const token = (document.querySelector('input[name="__RequestVerificationToken"]') as HTMLInputElement | null)?.value ?? '';
        const datos = new FormData();
        datos.append('Nombre', lead.nombre);
        datos.append('Email', lead.email);
        datos.append('Telefono', lead.whatsapp);
        datos.append('Relacion', lead.relacion || '');
        datos.append('Predio', predioReal ?? '');
        datos.append('Parroquia', ficha.parroquia && ficha.parroquia !== '—' ? ficha.parroquia : '');
        datos.append('Zonificacion', valores.cod || '');
        datos.append('Fuente', origen);
        datos.append('Resumen', [
          `Lote ${fmt(r.A, 2)} m² · ${r.pisos} pisos · COS PB ${fmt(r.cospb * 100)} % · COS total ${fmt(r.costot * 100)} %`,
          `Huella PB ${fmt(r.huella, 2)} m² · Área edificable ${fmt(r.total, 2)} m² · Vendible ${fmt(r.total * r.ef, 2)} m²`,
          conCOD(r) ? `Edificabilidad máxima: ${r.pmax} pisos, ${fmt(r.extra)} m² más (concesión onerosa)` : '',
          afect.lista.length ? `Afectaciones: ${afect.lista.map((a) => a.titulo).join('; ')}` : '',
        ].filter(Boolean).join('\n'));
        datos.append('Sitio', '');
        return fetch('/Principal/EnviarCabida', {
          method: 'POST', body: datos, keepalive: true, credentials: 'same-origin',
          headers: token ? { RequestVerificationToken: token } : undefined,
        });
      })
      .catch((e) => console.error('lead-cabida: no se pudo avisar a la oficina', e));
    // 3) Prellenado del formulario la próxima vez.
    try {
      sessionStorage.setItem(LEAD_KEY, JSON.stringify(lead));
    } catch {
      /* sin storage: el formulario vuelve vacío */
    }
    void generar(lead);
  };

  // El informe siempre pasa por el formulario (corrección de José del 9-nov): si la persona ya
  // dio sus datos en esta sesión, el formulario aparece lleno y solo confirma.
  const descargar = () => {
    setForm((f) => ({ ...f, abierto: true, paso: 'form', error: null, lead: leadGuardado() ?? f.lead }));
  };

  const copiar = async () => {
    const lineas = [
      `Cabida normativa · doT+ Architects (${CONTACTO.pagina})`,
      `Predio ${predioReal ?? 'de ejemplo'}${ficha.parroquia && ficha.parroquia !== '—' ? ` · ${ficha.parroquia}` : ''}`,
      `Zonificación ${valores.cod || '—'} · ${res.pisos} pisos · COS PB ${fmt(res.cospb * 100)} % · COS total ${fmt(res.costot * 100)} %`,
      `Área del lote: ${fmt(res.A, 2)} m²`,
      `Huella máxima en planta baja: ${fmt(res.huella, 2)} m² (la limita: ${LIMITA[res.limPB]})`,
      `Área edificable: ${fmt(res.total, 2)} m²`,
      `Área vendible estimada: ${fmt(res.total * res.ef, 2)} m²`,
      conCOD(res) ? `Con edificabilidad máxima (concesión onerosa): ${fmt(res.total + res.extra, 2)} m² en ${res.pmax} pisos` : '',
      afect.lista.length ? `Afectaciones: ${afect.lista.map((a) => a.titulo).join('; ')}` : '',
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lineas.join('\n'));
      setCopiado('Copiado');
    } catch {
      setCopiado('No se pudo copiar');
    }
    setTimeout(() => setCopiado(''), 2500);
  };

  // ── Subida por arrastre ──
  const soltar = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setArrastrando(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void subirIRM(f);
  };

  // ── Piezas de la vista ──
  const insignia = (k: Campo) => {
    const f = fuentes[k];
    return f ? <span className={`cab-src cab-src--${f}`}>{ETIQUETA_FUENTE[f]}</span> : null;
  };
  const campo = (k: Campo, etiqueta: string, opts: { step?: string; full?: boolean; placeholder?: string; min?: number; ayuda?: string } = {}) => (
    <div className={'cab-f' + (opts.full ? ' cab-f--full' : '')}>
      <label htmlFor={`cab-${k}`}>{etiqueta} {insignia(k)}</label>
      <input
        id={`cab-${k}`} type="number" inputMode="decimal" step={opts.step ?? '0.01'} min={opts.min}
        placeholder={opts.placeholder} value={valores[k]} onChange={cambiar(k)}
        aria-describedby={opts.ayuda ? `cab-${k}-ayuda` : undefined}
      />
      {opts.ayuda && <span id={`cab-${k}-ayuda`} className="cab-f__ayuda">{opts.ayuda}</span>}
    </div>
  );

  const kpis: Array<{ cl: string; l: string; v: string; u: string; s: string }> = [
    { cl: 'main', l: 'Área edificable', v: fmt(res.total), u: 'm²', s: `${res.pisos} pisos · COS total ${fmt(res.costot * 100)} %` },
    { cl: '', l: 'Huella en planta baja', v: fmt(res.huella), u: 'm²', s: `La limita: ${LIMITA[res.limPB]}` },
    { cl: '', l: 'Área vendible estimada', v: fmt(res.total * res.ef), u: 'm²', s: `Eficiencia ${fmt(res.ef * 100)} %` },
    res.ext.length
      ? { cl: 'gold', l: 'Con edificabilidad máxima', v: fmt(res.total + res.extra), u: 'm²', s: `${res.pmax} pisos · +${fmt(res.extra)} m²` }
      : { cl: '', l: 'Altura máxima', v: fmt(res.alt, 1), u: 'm', s: `${res.pisos} pisos de ${fmt(res.hp, 2)} m` },
  ];

  const filas = filasPisos(res.fl, 1, false);
  const filasMax = filasPisos(res.ext, res.pisos + 1, true);

  const fichaFilas: Array<[string, ReactNode, boolean?]> = [
    ['Predio', ficha.predio],
    ['Parroquia', ficha.parroquia],
    ['Dirección', ficha.direccion, true],
    ['Clave catastral', ficha.clave],
    ['Área escritura', ficha.areaEscritura != null ? `${fmt(ficha.areaEscritura, 2)} m²` : null],
    ['Área gráfica', ficha.areaGrafica != null ? `${fmt(ficha.areaGrafica, 2)} m²` : null],
    ['Uso de suelo', zona?.uso, true],
    ['Régimen', ficha.horizontal ? 'Propiedad horizontal' : 'Unipropiedad'],
    ['Forma del lote', !lote.real ? 'Rectángulo (frente × fondo)' : origen === 'ejemplo' ? 'Irregular (ejemplo)' : 'Real, del catastro'],
  ];

  const alertas: Array<[string, string]> = [];
  if (ficha.afectaciones.length) alertas.push(['Afectaciones y protecciones del IRM', ficha.afectaciones.join(' ')]);
  if (ficha.observaciones.length) alertas.push(['Observaciones del IRM', ficha.observaciones.join(' ')]);
  if (fuenteZona === 'pugs') {
    alertas.push(['Zonificación sin IRM', 'Se leyó del PUGS 2024 en la ubicación del lote. El COS, los pisos y el lote mínimo vienen del PUGS; los retiros y la altura son supuestos según la forma de ocupación. Con el IRM el cálculo usa los valores oficiales.']);
  }
  if (zonas.length > 1) {
    alertas.push(['Lote con varias zonificaciones', `El lote toca ${zonas.length} zonificaciones (${zonas.map((z) => z.zona).join(', ')}). Elige la que quieras analizar e ingresa en “Otra zonificación” el área que corresponde a las demás.`]);
  }

  return (
    <div className="cab-app">
      <div className="cab">
        <section className="cab-hero">
          <div className="cab-wrap cab-hero__grid">
            <div className="cab-card cab-buscar">
              <Eyebrow>Herramienta gratuita · Quito</Eyebrow>
              <h2 className="cab-h2 cab-h2--buscar">Tu terreno, en número de predio o con el IRM</h2>
              <form className="cab-buscar__form" role="search" onSubmit={(e) => { e.preventDefault(); void buscar(texto); }}>
                <label htmlFor="cab-predio" className="cab-buscar__label">Número de predio o clave catastral</label>
                <div className="cab-buscar__fila">
                  <input
                    id="cab-predio" inputMode="numeric" autoComplete="off" placeholder="Ej. 1234567"
                    value={texto} onChange={(e) => setTexto(e.target.value)}
                  />
                  <button type="submit" className="cab-btn cab-btn--primario" disabled={cargando}>{cargando ? 'Buscando…' : 'Calcular'}</button>
                </div>
                <span className="cab-fino">Está en el IRM, en la carta del impuesto predial o en la escritura.</span>
              </form>
              <div className="cab-o" aria-hidden="true"><span>o</span></div>
              <label
                className={'cab-drop' + (arrastrando ? ' is-over' : '')}
                onDragEnter={(e) => { e.preventDefault(); setArrastrando(true); }}
                onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
                onDragLeave={(e) => { e.preventDefault(); setArrastrando(false); }}
                onDrop={soltar}
              >
                <span className="cab-drop__big">Sube tu IRM en PDF</span>
                <span className="cab-fino">Más preciso: usa los retiros y la altura del informe. Se lee en tu navegador; no se sube a ningún servidor.</span>
                <input
                  type="file" accept="application/pdf" aria-label="Subir IRM en PDF"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) void subirIRM(f); e.target.value = ''; }}
                />
              </label>
              <div className={`cab-estado cab-estado--${estado.tipo}`} role="status" aria-live="polite">{estado.texto}</div>
            </div>

            <div className="cab-card">
              <h2 className="cab-h2">Ficha del predio</h2>
              <div className="cab-ficha">
                <div className="cab-ficha__cab">
                  <span className="cab-tag">{zona?.zona || valores.cod || '—'}</span>{' '}
                  {ficha.fecha && <span className="cab-fino">IRM consultado {ficha.fecha}</span>}
                  {fuenteZona === 'pugs' && <span className="cab-fino">Zonificación del PUGS 2024</span>}
                </div>
                {fichaFilas.map(([l, v, full]) => (
                  <div key={l} className={full ? 'cab-ficha__full' : undefined}>
                    <div className="cab-ficha__l">{l}</div>
                    <div className="cab-ficha__v">{v || '—'}</div>
                  </div>
                ))}
              </div>
              <AfectacionesLote
                afect={afect} conIRM={origen === 'irm'} waHref={waAfect}
                onWa={() => { trackWaClick('cabida-afectaciones'); fbq('trackCustom', 'CabidaAfectaciones', { n: afect.lista.length }); }}
              />
              {alertas.length > 0 && (
                <div className="cab-alertas">
                  {alertas.map(([t, x]) => (
                    <div key={t} className="cab-alerta"><b>{t}</b>{x}</div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>

        <section
          className={'cab-wrap cab-kpis' + (calculo.calculando ? ' is-calculando' : '')}
          aria-label="Resultados principales" aria-busy={calculo.calculando}
        >
          {kpis.map((k) => (
            <div key={k.l} className={`cab-k ${k.cl ? `cab-k--${k.cl}` : ''}`}>
              <div className="cab-k__l">{k.l}</div>
              <div className="cab-k__v">{k.v} <small>{k.u}</small></div>
              <div className="cab-k__n">{k.s}</div>
            </div>
          ))}
        </section>
        <p className="cab-wrap cab-kpis__nota">
          Altura: <b>{fmt(res.alt, 1)} m</b> en {res.pisos} pisos de {fmt(res.hp, 2)} m.
          {res.ext.length > 0 && <> La edificabilidad máxima requiere el pago de la concesión onerosa de derechos.</>}
        </p>
        {conCOD(res) && (
          <div className="cab-wrap">
            <aside className="cab-cod" aria-label="Concesión onerosa de derechos">
              <div className="cab-cod__texto">
                <b>¿Cuánto pagarías por llegar a {res.pmax} pisos?</b>
                <span>
                  Los pisos {res.pisos + 1} a {res.pmax} suman {fmt(res.extra)} m² y se habilitan pagando al Municipio la
                  concesión onerosa de derechos (COD). Te calculamos el monto para tu predio.
                </span>
              </div>
              <a
                className="cab-btn cab-btn--primario" href={waCod} target="_blank" rel="noreferrer"
                onClick={() => { trackWaClick('cabida-cod'); fbq('trackCustom', 'CabidaCOD', { pisos: res.pmax }); }}
              >
                Quiero el cálculo de la COD
              </a>
            </aside>
          </div>
        )}
        {calculo.error && (
          <p className="cab-wrap cab-kpis__error" role="alert">
            No pudimos recalcular con los últimos cambios; lo que ves es el cálculo anterior.
            <button type="button" className="cab-enlace" onClick={calculo.reintentar}>Reintentar</button>
          </p>
        )}

        <div className="cab-wrap cab-main">
          <div className={'cab-resultados' + (calculo.calculando ? ' is-calculando' : '')}>
            <section className="cab-card" aria-labelledby="cab-h3d">
              <h2 id="cab-h3d" className="cab-h2">Volumen máximo en 3D</h2>
              <Visor3D
                ref={visor} lote={lote} res={res} mostrarMax={ver.max} girar={ver.girar}
                onInteraccion={() => setVer((v) => ({ ...v, girar: false }))}
              />
              <div className="cab-herr">
                <button type="button" className="cab-chip" aria-pressed={ver.girar} onClick={() => setVer((v) => ({ ...v, girar: !v.girar }))}>Girar</button>
                {res.ext.length > 0 && (
                  <button type="button" className="cab-chip" aria-pressed={ver.max} onClick={() => setVer((v) => ({ ...v, max: !v.max }))}>Edificabilidad máxima</button>
                )}
                <button type="button" className="cab-chip" onClick={() => visor.current?.reiniciar()}>Vista inicial</button>
                <span className="cab-herr__sp" />
                <div className="cab-leyenda">
                  <span><i className="cab-sw cab-sw--blanco" />Pisos permitidos</span>
                  {res.ext.length > 0 && <span><i className="cab-sw cab-sw--gris" />Edificabilidad máxima</span>}
                  <span><i className="cab-sw cab-sw--arena" />Lote y retiros</span>
                </div>
              </div>
              <p className="cab-fino cab-fino--bajo">
                Arrastra para girar (en el celular, con dos dedos); usa la rueda o pellizca para acercar.{' '}
                {!lote.real
                  ? 'El lote se modela como rectángulo de frente × (área ÷ frente).'
                  : origen === 'ejemplo' ? 'Lote irregular de ejemplo.' : 'Forma real del lote según el catastro.'}
              </p>
            </section>

            <div className="cab-dos">
              <section className="cab-card" aria-labelledby="cab-hpl">
                <h2 id="cab-hpl" className="cab-h2">Implantación</h2>
                <Implantacion lote={lote} res={res} onLado={lote.real ? tocarLado : undefined} trazos={trazos} />
                <div className="cab-leyenda cab-leyenda--plano">
                  <span><i className="cab-sw cab-sw--teal" />Huella PB</span>
                  <span><i className="cab-sw cab-sw--libre" />Libre de retiros</span>
                  <span><i className="cab-sw cab-sw--frente" />Frente</span>
                  {lote.real && trazos.length > 0 && <span><i className="cab-sw cab-sw--afect" />Afectación (trazo referencial)</span>}
                </div>
                {lote.real && <p className="cab-fino">Toca un lado del lote para marcarlo o desmarcarlo como frente.</p>}
              </section>
              <section className="cab-card" aria-labelledby="cab-hck">
                <h2 id="cab-hck" className="cab-h2">Verificaciones</h2>
                <ul className="cab-checks">
                  {checks.map(([t, p, m], i) => (
                    <li key={i}><span className={`cab-pill cab-pill--${t}`}>{p}</span><span>{m}</span></li>
                  ))}
                </ul>
              </section>
            </div>

            <section className="cab-card" aria-labelledby="cab-htb">
              <h2 id="cab-htb" className="cab-h2">Cuadro de áreas</h2>
              <div className="cab-tabla">
                <table>
                  <thead><tr><th>Concepto</th><th>Cálculo</th><th>m²</th></tr></thead>
                  <tbody>
                    <tr><td>Área del lote</td><td>{fuentes.area ? ETIQUETA_FUENTE[fuentes.area] : ''}</td><td>{fmt(res.A, 2)}</td></tr>
                    {res.af > 0 && (
                      <>
                        <tr><td>Otra zonificación o vía expropiada</td><td>se descuenta</td><td>−{fmt(res.af, 2)}</td></tr>
                        <tr><td>Área útil</td><td>base del COS</td><td>{fmt(res.util, 2)}</td></tr>
                      </>
                    )}
                    <tr><td>Huella por COS PB</td><td>{fmt(res.util, 2)} × {fmt(res.cospb * 100, 1)} %</td><td>{fmt(res.huellaCOS, 2)}</td></tr>
                    <tr><td>Área libre de retiros</td><td>{lote.real ? 'forma real del lote' : `rectángulo de ${fmt(res.F, 2)} m de frente`}</td><td>{fmt(res.areaLibre, 2)}</td></tr>
                    {res.franja > 0 && (
                      <>
                        <tr><td>Franja de protección</td><td>no cambia el COS</td><td>−{fmt(res.franja, 2)}</td></tr>
                        <tr><td>Área aprovechable</td><td>libre de retiros y franjas</td><td>{fmt(res.aprovechable, 2)}</td></tr>
                      </>
                    )}
                    <tr className="tot"><td>Huella máxima PB</td><td>la menor</td><td>{fmt(res.huella, 2)}</td></tr>
                    <tr><td>Tope por COS total</td><td>{fmt(res.util, 2)} × {fmt(res.costot * 100, 1)} %</td><td>{fmt(res.totCOS, 2)}</td></tr>
                    {filas.map((f) => (
                      <tr key={f.etiqueta}><td>{f.etiqueta}</td><td>{f.calculo}</td><td>{fmt(f.area, 2)}</td></tr>
                    ))}
                    <tr className="tot"><td>Área edificable</td><td>{res.pisos} pisos</td><td>{fmt(res.total, 2)}</td></tr>
                    <tr><td>Área vendible estimada</td><td>× {fmt(res.ef * 100)} %</td><td>{fmt(res.total * res.ef, 2)}</td></tr>
                    {filasMax.map((f) => (
                      <tr key={f.etiqueta} className="max"><td>{f.etiqueta}</td><td>{f.calculo}</td><td>{fmt(f.area, 2)}</td></tr>
                    ))}
                    {res.ext.length > 0 && (
                      <tr className="tot max"><td>Área edificable máxima</td><td>{res.pmax} pisos</td><td>{fmt(res.total + res.extra, 2)}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <aside className="cab-lateral">
            <section className="cab-card" aria-labelledby="cab-hdat">
              <h2 id="cab-hdat" className="cab-h2">Datos para el cálculo</h2>
              <p className="cab-fino cab-fino--sin">
                Corrige cualquier valor y el cálculo se actualiza solo.{' '}
                <span className="cab-src cab-src--irm">IRM</span> <span className="cab-src cab-src--pugs">PUGS</span>{' '}
                <span className="cab-src cab-src--catastro">catastro</span> <span className="cab-src cab-src--derivado">derivado</span>{' '}
                <span className="cab-src cab-src--supuesto">supuesto</span>
              </p>
              {zonas.length > 1 && (
                <div className="cab-f cab-f--full">
                  <label htmlFor="cab-zona">Zonificación del lote</label>
                  <select id="cab-zona" value={zonaIdx} onChange={(e) => cambiarZona(+e.target.value)}>
                    {zonas.map((z, i) => (
                      <option key={i} value={i}>
                        {z.codigo || z.zona}{z.uso ? ` · ${z.uso}` : ''}{z.cobertura != null ? ` · ${fmt(z.cobertura * 100)} % del lote` : ''}{z.valida ? '' : ' (no edificable)'}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <h3 className="cab-h3">Lote</h3>
              <div className="cab-campos-g">
                {loteBase && (
                  <div className="cab-f cab-f--full">
                    <span className="cab-f__l">Forma del lote</span>
                    <div className="cab-seg" role="group" aria-label="Forma del lote">
                      <button type="button" aria-pressed={formaReal} onClick={() => setFormaReal(true)}>Forma real</button>
                      <button type="button" aria-pressed={!formaReal} onClick={() => setFormaReal(false)}>Rectángulo</button>
                    </div>
                  </div>
                )}
                <div className="cab-f cab-f--full">
                  <label htmlFor="cab-areasrc">Área de cálculo</label>
                  <select id="cab-areasrc" value={areaSrc} onChange={(e) => cambiarAreaSrc(e.target.value as AreaSrc)}>
                    <option value="esc" disabled={ficha.areaEscritura == null && ficha.areaGrafica == null}>Según escritura</option>
                    <option value="graf" disabled={ficha.areaGrafica == null}>Gráfica (catastro)</option>
                    <option value="lev" disabled={ficha.areaLevantamiento == null}>Levantamiento</option>
                    <option value="man">Manual</option>
                  </select>
                </div>
                {campo('area', 'Área (m²)')}
                {campo('frente', 'Frente (m)')}
                {campo('afect', 'Otra zonificación o vía expropiada (m²)', { full: true, ayuda: 'Se descuenta del área sobre la que se calcula el COS.' })}
                {campo('franja', 'Franja de protección (m²)', { full: true, ayuda: 'Quebrada, ducto o alta tensión: no cambia el COS, solo dónde se construye.' })}
              </div>
              <h3 className="cab-h3">Zonificación</h3>
              <div className="cab-campos-g">
                <div className="cab-f">
                  <label htmlFor="cab-cod">Código {insignia('cod')}</label>
                  <input id="cab-cod" value={valores.cod} onChange={cambiar('cod')} />
                </div>
                <div className="cab-f">
                  <label htmlFor="cab-forma">Ocupación {insignia('forma')}</label>
                  <select id="cab-forma" value={forma} onChange={cambiar('forma')}>
                    {(Object.keys(FORMAS) as Forma[]).map((k) => <option key={k} value={k}>{FORMAS[k]}</option>)}
                  </select>
                </div>
                {campo('cospb', 'COS PB %', { step: '0.1' })}
                {campo('costot', 'COS total %', { step: '0.1' })}
                {campo('pisos', 'Pisos', { step: '1', min: 0 })}
                {campo('altura', 'Altura (m)', { step: '0.1' })}
                {campo('lotemin', 'Lote mín. m²', { step: '1' })}
                {campo('frentemin', 'Frente mín. m')}
              </div>
              <h3 className="cab-h3">Retiros (m)</h3>
              <div className="cab-campos-g">
                {campo('rf', 'Frontal', { step: '0.1' })}
                {campo('rl', 'Lateral', { step: '0.1' })}
                {campo('rp', 'Posterior', { step: '0.1' })}
                {campo('rb', 'Entre bloques', { step: '0.1' })}
              </div>
              <h3 className="cab-h3">Edificabilidad general máxima</h3>
              <div className="cab-campos-g">
                {campo('pmax', 'Pisos máx.', { step: '1', placeholder: 'N/A', min: 0 })}
                {campo('cosmax', 'COS total máx. %', { step: '1', placeholder: 'N/A' })}
              </div>
              <h3 className="cab-h3">Supuestos</h3>
              <div className="cab-campos-g">
                {campo('ef', 'Eficiencia vendible %', { step: '1' })}
                {campo('hp', 'Entrepiso (m)', { step: '0.05', placeholder: 'auto' })}
              </div>
            </section>
          </aside>
        </div>

        <div className="cab-wrap">
          <section className="cab-tinta cab-cta" aria-labelledby="cab-hcta">
            <div className="cab-cta__grid">
              <div>
                <Eyebrow>Tu informe en PDF</Eyebrow>
                <h2 id="cab-hcta" className="cab-cta__titulo">Lleva esta cabida a un proyecto.</h2>
                <p>
                  Descarga el informe con la ficha del predio, la implantación, el corte y el cuadro de áreas. Y si quieres saber
                  qué proyecto conviene en tu lote y cuánto costaría, conversemos: diseñamos y construimos contigo.
                </p>
                <div className="cab-cta__acciones">
                  <button type="button" className="cab-btn cab-btn--claro" onClick={descargar} disabled={form.generando}>
                    {form.generando ? 'Preparando…' : 'Descargar informe PDF'}
                  </button>
                  <a className="cab-btn cab-btn--linea-claro" href={waHref} target="_blank" rel="noreferrer" onClick={() => trackWaClick('cabida-cta')}>
                    Hablar por WhatsApp
                  </a>
                  <button type="button" className="cab-enlace cab-enlace--claro" onClick={copiar}>Copiar resumen</button>
                  <span className="cab-copiado" aria-live="polite">{copiado}</span>
                </div>
              </div>
              <ul className="cab-servicios">
                <li><b>Estudio de cabida y anteproyecto</b><span>Qué conviene construir en tu lote y cuánto rinde.</span></li>
                <li><b>Diseño arquitectónico</b><span>Vivienda, desarrollo inmobiliario y proyectos turísticos.</span></li>
                <li><b>Construcción y gestión de permisos</b><span>Del IRM a la licencia y a la obra terminada.</span></li>
              </ul>
            </div>
          </section>
        </div>

        <p className="cab-wrap cab-pie">
          Cálculo referencial de prefactibilidad de doT+ Architects con datos del IRM o del PUGS 2024 y del catastro del
          Municipio de Quito (GeoQuito). Cuando la zonificación sale del PUGS por ubicación, los retiros y la altura son
          supuestos. Las afectaciones se leen de las capas del PUGS 2024 y del IRM; la fuente oficial es el IRM. No sustituye
          al IRM, al PUGS vigente ni a la revisión de un profesional. La edificabilidad máxima requiere el pago de la
          Concesión Onerosa de Derechos.
        </p>
      </div>

      <FormularioInforme
        abierto={form.abierto}
        paso={form.paso}
        generando={form.generando}
        error={form.error}
        inicial={form.lead}
        contactoHref={contactoHref}
        waHref={waHref}
        onWa={() => trackWaClick('cabida-gracias')}
        onCerrar={() => setForm((f) => ({ ...f, abierto: false, paso: 'form', error: null }))}
        onEnviar={enviarLead}
        onReintentar={() => { if (form.lead) void generar(form.lead); }}
      />
    </div>
  );
}
