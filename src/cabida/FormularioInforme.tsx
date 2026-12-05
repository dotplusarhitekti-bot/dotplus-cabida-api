/* ============================================================================
   Cabida · formulario para descargar el informe
   El cálculo se ve gratis; el PDF se entrega a cambio de nombre, correo y
   WhatsApp, y el formulario aparece en cada descarga (lleno si ya los dio). Al
   enviar: aviso a la oficina de doT+ → descarga del PDF → agradecimiento con el
   WhatsApp y el contacto de doT+.
   ============================================================================ */
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { RELACIONES } from './datos';

export type LeadCabida = { nombre: string; email: string; whatsapp: string; relacion: string };

type Props = {
  abierto: boolean;
  paso: 'form' | 'gracias';
  generando: boolean;
  error: string | null;
  /** Datos que la persona ya dio en esta sesión: el formulario aparece lleno. */
  inicial?: LeadCabida | null;
  contactoHref: string;
  waHref: string;
  onWa: () => void;
  onCerrar: () => void;
  onEnviar: (lead: LeadCabida) => void;
  onReintentar: () => void;
};

export function FormularioInforme(p: Props) {
  const dlg = useRef<HTMLDialogElement>(null);
  const [v, setV] = useState<LeadCabida>({ nombre: '', email: '', whatsapp: '', relacion: '' });
  const [err, setErr] = useState<Partial<Record<keyof LeadCabida, string>>>({});

  useEffect(() => {
    const d = dlg.current;
    if (!d) return;
    if (p.abierto && !d.open) {
      if (p.inicial) setV(p.inicial);
      setErr({});
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
    if (!p.abierto && d.open) d.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.abierto]);

  const set = (k: keyof LeadCabida) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setV((s) => ({ ...s, [k]: e.target.value }));

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    const er: Partial<Record<keyof LeadCabida, string>> = {};
    if (!v.nombre.trim()) er.nombre = 'Ingresa tu nombre.';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(v.email.trim())) er.email = 'Ingresa un correo válido.';
    if (v.whatsapp.replace(/\D/g, '').length < 9) er.whatsapp = 'Ingresa un WhatsApp válido.';
    setErr(er);
    if (Object.keys(er).length || p.generando) return;
    p.onEnviar({ nombre: v.nombre.trim(), email: v.email.trim(), whatsapp: v.whatsapp.trim(), relacion: v.relacion });
  };

  return (
    <dialog ref={dlg} className="cab-dialogo" onClose={p.onCerrar} aria-labelledby="cab-dlg-titulo">
      <button type="button" className="cab-dialogo__cerrar" onClick={p.onCerrar} aria-label="Cerrar">×</button>
      {p.paso === 'form' ? (
        <form onSubmit={enviar} noValidate>
          <span className="cab-eyebrow">Informe en PDF · gratis</span>
          <h2 id="cab-dlg-titulo" className="cab-dialogo__titulo">¿A nombre de quién preparamos el informe?</h2>
          <p className="cab-dialogo__lede">
            Te lo descargamos al instante, con la ficha del predio, la implantación, el corte y el cuadro de áreas. Si
            quieres, te ayudamos a convertirlo en un proyecto.
          </p>
          <div className="cab-campos">
            <div className="field">
              <label htmlFor="cab-nombre">Nombre</label>
              <input id="cab-nombre" type="text" autoComplete="name" placeholder="Tu nombre" value={v.nombre} onChange={set('nombre')}
                aria-invalid={!!err.nombre} aria-describedby={err.nombre ? 'cab-e-nombre' : undefined} />
              {err.nombre && <span className="err" id="cab-e-nombre">{err.nombre}</span>}
            </div>
            <div className="field">
              <label htmlFor="cab-email">Correo</label>
              <input id="cab-email" type="email" autoComplete="email" placeholder="tucorreo@ejemplo.com" value={v.email} onChange={set('email')}
                aria-invalid={!!err.email} aria-describedby={err.email ? 'cab-e-email' : undefined} />
              {err.email && <span className="err" id="cab-e-email">{err.email}</span>}
            </div>
            <div className="field">
              <label htmlFor="cab-wa">WhatsApp</label>
              <input id="cab-wa" type="tel" inputMode="tel" autoComplete="tel" placeholder="Ej. 099 123 4567" value={v.whatsapp} onChange={set('whatsapp')}
                aria-invalid={!!err.whatsapp} aria-describedby={err.whatsapp ? 'cab-e-wa' : undefined} />
              {err.whatsapp && <span className="err" id="cab-e-wa">{err.whatsapp}</span>}
            </div>
            <div className="field">
              <label htmlFor="cab-relacion">Tu relación con el lote <span className="cab-opcional">(opcional)</span></label>
              <select id="cab-relacion" value={v.relacion} onChange={set('relacion')}>
                <option value="">Selecciona</option>
                {RELACIONES.map((r) => <option key={r.valor} value={r.valor}>{r.texto}</option>)}
              </select>
            </div>
          </div>
          {p.error && (
            <p className="cab-dialogo__error" role="alert">
              {p.error} <button type="button" className="cab-enlace" onClick={p.onReintentar}>Intentar de nuevo</button>
            </p>
          )}
          <button type="submit" className="cab-btn cab-btn--primario cab-dialogo__boton" disabled={p.generando}>
            {p.generando ? 'Preparando tu informe…' : 'Descargar mi informe'}
          </button>
          <p className="cab-dialogo__fino">
            Tus datos se tratan con discreción y no se comparten.{' '}
            <a href="/Principal/Privacidad" target="_blank" rel="noreferrer">Política de privacidad</a>.
          </p>
        </form>
      ) : (
        <div className="cab-gracias" role="status">
          <span className="cab-eyebrow">Listo</span>
          <h2 id="cab-dlg-titulo" className="cab-dialogo__titulo">Tu informe se descargó.</h2>
          <p className="cab-dialogo__lede">
            La cabida dice cuánto se puede construir. El paso siguiente es saber qué proyecto conviene en tu lote y
            cuánto costaría. Conversemos: la primera reunión no tiene costo.
          </p>
          <div className="cab-gracias__acciones">
            <a href={p.waHref} target="_blank" rel="noreferrer" className="cab-btn cab-btn--primario" onClick={p.onWa}>
              Escríbenos por WhatsApp
            </a>
            <a href={p.contactoHref} className="cab-btn cab-btn--linea">Ver cómo trabajamos</a>
          </div>
          <button type="button" className="cab-enlace" onClick={p.onCerrar}>Volver a la cabida</button>
        </div>
      )}
    </dialog>
  );
}
