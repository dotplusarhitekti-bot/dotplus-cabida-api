/* ============================================================================
   Cabida · plano de implantación (SVG)
   Forma real del lote con la calle al pie, el área libre de retiros y la huella de
   planta baja. Cada lado se puede tocar para marcarlo como frente (esquineros,
   lotes en bandera o cuando el catastro no marca la calle). Con forma real, encima
   va el trazo de las afectaciones (ejes de ductos y vías, bordes de quebradas):
   referencial, recortado a la vecindad del lote, sin medir la franja.
   ============================================================================ */
import type { KeyboardEvent } from 'react';
import { type Anillo, type LoteGeo, type Pt, areaAnillo, caja, centroide } from './geometria';
import { type Resultado, fmt } from './calculo';
import { type TrazoAfectacion, margenTrazos, trazosLocales } from './trazos';

const CALLE_M = 7;

type Props = {
  lote: LoteGeo;
  res: Resultado;
  onLado?: (i: number) => void;
  trazos?: TrazoAfectacion[];
};

export function Implantacion({ lote, res, onLado, trazos = [] }: Props) {
  const W = 360;
  const H = 360;
  const pad = 34;
  const b = caja([lote.anillo]);
  const locales = trazosLocales(lote, trazos);
  const m = margenTrazos(lote, locales.length > 0);
  const minx = b.minx - m;
  const maxx = b.maxx + m;
  const maxy = b.maxy + m;
  // Abajo se deja lugar para la calle (7 m) y su rótulo, o el margen de los trazos si es mayor.
  const abajo = Math.max(CALLE_M, m);
  const w = Math.max(maxx - minx, 1);
  const d = Math.max(maxy - (b.miny - abajo), 1);
  const s = Math.min((W - 2 * pad) / w, (H - 2 * pad - 18) / d);
  const ox = W / 2 - ((minx + maxx) / 2) * s;
  const oy = pad + maxy * s;
  const P = ([x, y]: Pt): Pt => [ox + x * s, oy - y * s];
  const ruta = (anillos: Anillo[]) =>
    anillos.map((r) => 'M' + r.map((p) => P(p).map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z').join('');
  const linea = (l: Pt[]) => 'M' + l.map((p) => P(p).map((v) => v.toFixed(1)).join(' ')).join('L');

  const frentes = lote.lados.filter((l) => l.clase === 'frente');
  const otrosEnCalle = lote.lados.filter((l) => l.calle && l.clase !== 'frente');
  const banda = (a: Pt, b2: Pt, n: Pt): Anillo => [
    a, b2, [b2[0] + n[0] * CALLE_M, b2[1] + n[1] * CALLE_M], [a[0] + n[0] * CALLE_M, a[1] + n[1] * CALLE_M],
  ];
  const pb = res.pisosGeo.find((p) => !p.max && p.n === 1);
  const largoFrente = frentes.reduce((sum, l) => sum + l.largo, 0);
  const principal = frentes.reduce<typeof frentes[number] | null>((mm, l) => (!mm || l.largo > mm.largo ? l : mm), null);
  const rotuloCalle = principal
    ? P([(principal.a[0] + principal.b[0]) / 2 + principal.normal[0] * (CALLE_M / 2), (principal.a[1] + principal.b[1]) / 2 + principal.normal[1] * (CALLE_M / 2)])
    : null;
  const etiquetaHuella = pb?.anillos.length ? P(centroide(pb.anillos.reduce((mm, r) => (areaAnillo(r) > areaAnillo(mm) ? r : mm), pb.anillos[0]))) : null;
  const nort = lote.norte;

  // Ventana visible de los trazos (en px) y dónde rotular cada uno: en el medio de su tramo más largo,
  // encima o debajo de la línea, donde no tape el rótulo de la calle ni otro rótulo.
  const [vx0, vy0] = P([minx, maxy]);
  const [vx1, vy1] = P([maxx, b.miny - abajo]);
  const ocupados: Pt[] = rotuloCalle ? [[rotuloCalle[0], rotuloCalle[1]]] : [];
  const choca = (p: Pt) => ocupados.some((o) => Math.abs(o[0] - p[0]) < 140 && Math.abs(o[1] - p[1]) < 13);
  const rotulos = locales.flatMap((t) => {
    let mejor: { p: Pt; largo: number } | null = null;
    for (const l of t.lineas) {
      for (let i = 0; i + 1 < l.length; i++) {
        const [a, c] = [P(l[i]), P(l[i + 1])];
        const largo = Math.hypot(c[0] - a[0], c[1] - a[1]);
        const medio: Pt = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
        const visible = medio[0] > vx0 + 20 && medio[0] < vx1 - 20 && medio[1] > vy0 + 10 && medio[1] < vy1 - 10;
        if (visible && largo > 30 && (!mejor || largo > mejor.largo)) mejor = { p: medio, largo };
      }
    }
    if (!mejor) return [];
    const p = ([[mejor.p[0], mejor.p[1] - 5], [mejor.p[0], mejor.p[1] + 13]] as Pt[]).find((q) => !choca(q));
    if (!p) return [];
    ocupados.push([p[0], p[1] - 4]);
    return [{ t, p }];
  });

  const tecla = (i: number) => (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onLado?.(i);
    }
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Implantación del lote" className="cab-plano">
      <defs>
        <marker id="cab-flecha" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" fill="#0f2a27" />
        </marker>
        {locales.length > 0 && (
          <clipPath id="cab-ventana">
            <rect x={vx0} y={vy0} width={vx1 - vx0} height={vy1 - vy0} />
          </clipPath>
        )}
      </defs>

      {frentes.map((l) => (
        <path key={`calle-${l.i}`} d={ruta([banda(l.a, l.b, l.normal)])} className="cab-plano__calle" />
      ))}
      {rotuloCalle && (
        <text x={rotuloCalle[0]} y={rotuloCalle[1] + 4} textAnchor="middle" className="cab-plano__rotulo">
          calle · frente {fmt(largoFrente, 2)} m
        </text>
      )}

      <path d={ruta([lote.anillo])} className="cab-plano__lote" />
      {res.libre.length > 0 && <path d={ruta(res.libre)} className="cab-plano__libre" fillRule="evenodd" />}
      {pb && pb.anillos.length > 0 && <path d={ruta(pb.anillos)} className="cab-plano__huella" fillRule="evenodd" />}
      {etiquetaHuella && res.huella > 0 && (
        <text x={etiquetaHuella[0]} y={etiquetaHuella[1] + 4} textAnchor="middle" className="cab-plano__area">
          {fmt(res.huella)} m²
        </text>
      )}

      {locales.length > 0 && (
        <g clipPath="url(#cab-ventana)" className="cab-plano__afectaciones" aria-hidden="true">
          {locales.map((t) => (
            <g key={`af-${t.tipo}`} className={`cab-plano__afect cab-plano__afect--${t.nivel}`}>
              <title>{t.titulo}</title>
              {t.areas.length > 0 && <path d={ruta(t.areas)} className="cab-plano__afect-area" fillRule="evenodd" />}
              {t.lineas.map((l, i) => <path key={i} d={linea(l)} className="cab-plano__afect-linea" />)}
            </g>
          ))}
          {rotulos.map(({ t, p }) => (
            <text key={`afr-${t.tipo}`} x={p[0]} y={p[1]} textAnchor="middle" className="cab-plano__afect-rotulo">
              {t.titulo.length > 34 ? `${t.titulo.slice(0, 32)}…` : t.titulo}
            </text>
          ))}
        </g>
      )}

      {otrosEnCalle.map((l) => (
        <line key={`oc-${l.i}`} x1={P(l.a)[0]} y1={P(l.a)[1]} x2={P(l.b)[0]} y2={P(l.b)[1]} className="cab-plano__otra-calle" />
      ))}

      {lote.lados.map((l) => {
        const [x1, y1] = P(l.a);
        const [x2, y2] = P(l.b);
        const etiqueta = `Lado de ${fmt(l.largo, 2)} m (${l.clase === 'frente' ? 'frente' : l.calle ? 'da a la calle' : l.clase})`;
        return (
          <g
            key={`lado-${l.i}`}
            className={'cab-plano__lado' + (l.clase === 'frente' ? ' es-frente' : '')}
            role={onLado ? 'button' : undefined}
            tabIndex={onLado ? 0 : undefined}
            aria-pressed={onLado ? l.clase === 'frente' : undefined}
            aria-label={onLado ? `${etiqueta}. Toca para marcarlo o desmarcarlo como frente.` : etiqueta}
            onClick={onLado ? () => onLado(l.i) : undefined}
            onKeyDown={onLado ? tecla(l.i) : undefined}
          >
            <title>{etiqueta}</title>
            <line x1={x1} y1={y1} x2={x2} y2={y2} className="cab-plano__hit" />
            <line x1={x1} y1={y1} x2={x2} y2={y2} className="cab-plano__trazo" />
          </g>
        );
      })}

      <g transform={`translate(${W - 24} 26)`} aria-hidden="true">
        <circle r="14" className="cab-plano__norte-fondo" />
        <line x1={-nort[0] * 8} y1={nort[1] * 8} x2={nort[0] * 8} y2={-nort[1] * 8} className="cab-plano__norte" markerEnd="url(#cab-flecha)" />
        <text x={nort[0] * 21} y={-nort[1] * 21 + 4} textAnchor="middle" className="cab-plano__n">N</text>
      </g>
      <text
        x={pad - 14} y={(P([0, b.maxy])[1] + P([0, b.miny])[1]) / 2} textAnchor="middle"
        transform={`rotate(-90 ${pad - 14} ${(P([0, b.maxy])[1] + P([0, b.miny])[1]) / 2})`} className="cab-plano__cota"
      >
        fondo {fmt(b.maxy - b.miny, 2)} m
      </text>
    </svg>
  );
}
