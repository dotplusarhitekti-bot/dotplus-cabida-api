/* ============================================================================
   Cabida · afectaciones del lote (bloque de la ficha del predio)
   Lo que devuelve api/afectaciones.ts, ya explicado: dónde está cada afectación
   respecto al lote, qué cambia en la cabida y con qué ayuda doT+. Medir la
   franja sobre el lote y resolverla es el servicio: aquí se detecta y se explica.
   ============================================================================ */
import { type Afectacion, type Afectaciones, fmt } from './calculo';

export type EstadoAfectaciones = {
  estado: 'nada' | 'buscando' | 'listo' | 'error';
  lista: Afectacion[];
  geoquito: Afectaciones['geoquito'] | null;
};

export const SIN_AFECTACIONES: EstadoAfectaciones = { estado: 'nada', lista: [], geoquito: null };

const PILL: Record<Afectacion['nivel'], 'bad' | 'warn' | 'info'> = { alto: 'bad', medio: 'warn', bajo: 'info' };

/** "En el lote", "Alcanza el lote", "A 12 m", "Según el IRM". */
export function etiquetaRelacion(a: Afectacion): string {
  if (a.relacion === 'cruza') return 'En el lote';
  if (a.relacion === 'franja') return 'Alcanza el lote';
  if (a.relacion === 'cerca') return a.distancia != null && a.distancia >= 1 ? `A ${fmt(a.distancia)} m` : 'Junto al lote';
  return 'Según el IRM';
}

/** "a, b y c". */
export const enumerar = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);

type Props = {
  afect: EstadoAfectaciones;
  /** Se subió el IRM: se leyó también su texto. */
  conIRM: boolean;
  waHref: string;
  onWa: () => void;
};

export function AfectacionesLote({ afect, conIRM, waHref, onWa }: Props) {
  if (afect.estado === 'nada') return null;
  const { lista, geoquito } = afect;
  const fuente = geoquito && geoquito !== 'no-consultado' ? (conIRM ? 'PUGS 2024 (GeoQuito) e IRM' : 'PUGS 2024 (GeoQuito)') : conIRM ? 'IRM' : '';
  return (
    <section className="cab-afect" aria-labelledby="cab-hafect" aria-live="polite" aria-busy={afect.estado === 'buscando'}>
      <div className="cab-afect__cab">
        <h3 id="cab-hafect" className="cab-afect__titulo">Afectaciones del lote</h3>
        {fuente && <span className="cab-fino">{fuente}</span>}
      </div>

      {afect.estado === 'buscando' && (
        <p className="cab-afect__nada cab-afect__nada--cargando">
          Revisando quebradas, ductos, líneas eléctricas, vías proyectadas, zonas de riesgo y aeropuerto…
        </p>
      )}
      {afect.estado === 'error' && (
        <p className="cab-afect__nada">No pudimos revisar las afectaciones en este momento. El IRM del predio las registra.</p>
      )}
      {afect.estado === 'listo' && !lista.length && (
        <p className="cab-afect__nada">
          {geoquito === 'sin-respuesta'
            ? 'El servicio del Municipio no respondió y no pudimos revisar las afectaciones. El IRM del predio las registra.'
            : conIRM && geoquito === 'no-consultado'
              ? 'El IRM no registra quebradas, ductos, líneas eléctricas, afectaciones viales, riesgos ni restricciones del aeropuerto.'
              : 'No aparecen quebradas, ductos, líneas eléctricas, vías proyectadas, zonas de riesgo alto ni restricciones del aeropuerto en las capas del PUGS 2024. El IRM es la fuente oficial.'}
        </p>
      )}

      {lista.length > 0 && (
        <>
          <ul className="cab-afect__lista">
            {lista.map((a) => (
              <li key={a.tipo} className={`cab-afect__item cab-afect__item--${a.nivel}`}>
                <div className="cab-afect__fila">
                  <b>{a.titulo}</b>
                  <span className={`cab-pill cab-pill--${PILL[a.nivel]}`}>{etiquetaRelacion(a)}</span>
                </div>
                <p className="cab-afect__detalle">{a.detalle}</p>
                <details className="cab-afect__mas">
                  <summary>Qué cambia y cómo se resuelve</summary>
                  <p>{a.efecto}</p>
                  {a.cita && <p className="cab-afect__cita">IRM: «{a.cita}»</p>}
                  {a.entidad && <p className="cab-afect__serv">Entidad: {a.entidad}.</p>}
                  <p className="cab-afect__serv">
                    Te ayudamos con: <b>{a.servicio.charAt(0).toLowerCase()}{a.servicio.slice(1)}</b>.
                  </p>
                </details>
              </li>
            ))}
          </ul>
          {geoquito === 'parcial' && <p className="cab-fino">Algunas capas del Municipio no respondieron: puede faltar alguna afectación.</p>}
          <a className="cab-btn cab-btn--primario cab-afect__wa" href={waHref} target="_blank" rel="noreferrer" onClick={onWa}>
            Consultar estas afectaciones por WhatsApp
          </a>
          <p className="cab-fino">
            Detectamos y explicamos gratis. Cuánto del lote ocupa cada franja y cómo se resuelve, lo medimos en un diagnóstico.
          </p>
        </>
      )}
    </section>
  );
}
