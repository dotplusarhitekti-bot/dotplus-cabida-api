/* ============================================================================
   Cabida · el cálculo corre en el servidor (api/cabida.ts)
   ----------------------------------------------------------------------------
   El motor (frente, laterales, fondo, retiros, área libre, pisos y dibujos) no
   viaja al navegador: la página manda el lote y la norma y recibe el resultado.
   Mientras llega el nuevo, en pantalla queda el último. Al abrir, el ejemplo ya
   viene calculado (virtual:cabida-ejemplo, lo arma vite.config.ts al compilar).
   ============================================================================ */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Anillo } from './geometria';
import type { Afectaciones, Calculado, PedidoAfectaciones, PedidoCalculo, Preparado } from './calculo';
import { API } from './datos';

const MOTOR = API + '/api/cabida';
const AFECTACIONES = API + '/api/afectaciones';
const ESPERA_MS = 20000;
/** Mientras se escribe un número, un solo cálculo al final. */
const PAUSA_MS = 200;

async function llamar<T>(cuerpo: Record<string, unknown>, signal?: AbortSignal, url = MOTOR): Promise<T> {
  const ctl = new AbortController();
  const reloj = setTimeout(() => ctl.abort(), ESPERA_MS);
  const cortar = () => ctl.abort();
  signal?.addEventListener('abort', cortar);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
      signal: ctl.signal,
    });
    if (!r.ok) throw new Error(`${url} respondió ${r.status}`);
    return (await r.json()) as T;
  } finally {
    clearTimeout(reloj);
    signal?.removeEventListener('abort', cortar);
  }
}

/** Lote del catastro → lote limpio, lados en la calle, frente por defecto y puntos para el PUGS. */
export const prepararEnServidor = (
  anillo: Anillo,
  opts: { frente?: number | null; manzana?: Anillo[] | null },
  signal?: AbortSignal,
) => llamar<Preparado>({ accion: 'preparar', anillo, frente: opts.frente ?? null, manzana: opts.manzana ?? null }, signal);

export const calcularEnServidor = (p: PedidoCalculo, signal?: AbortSignal) =>
  llamar<Calculado>({ accion: 'calcular', ...p }, signal);

/**
 * Afectaciones del lote (api/afectaciones.ts): el servidor consulta las capas del PUGS 2024 con la forma
 * del lote y lee el texto del IRM, si se subió. Lo que se manda del IRM son solo sus secciones de
 * afectaciones, vías y observaciones; el PDF no sale del navegador.
 */
export const afectacionesEnServidor = (p: PedidoAfectaciones, signal?: AbortSignal) =>
  llamar<Afectaciones>(p, signal, AFECTACIONES);

export const claveDe = (p: PedidoCalculo) => JSON.stringify(p);

type Estado = { calc: Calculado; clave: string; fallo: string | null };

export type CalculoVivo = Calculado & {
  /** Hay un pedido nuevo en camino: en pantalla sigue el resultado anterior. */
  calculando: boolean;
  /** El último pedido falló: en pantalla sigue el resultado anterior. */
  error: boolean;
  /** El resultado del pedido actual (espera si todavía no llega). */
  listo: () => Promise<Calculado>;
  reintentar: () => void;
};

/** La cabida de lo que hay en pantalla. `inicial` es el ejemplo ya calculado: al abrir no se llama al servidor. */
export function useCalculo(pedido: PedidoCalculo, inicial: { clave: string; calc: Calculado }): CalculoVivo {
  const clave = useMemo(() => claveDe(pedido), [pedido]);
  const [estado, setEstado] = useState<Estado>({ calc: inicial.calc, clave: inicial.clave, fallo: null });
  const [intento, setIntento] = useState(0);
  const vivo = useRef({ estado, clave });
  vivo.current = { estado, clave };
  const esperan = useRef<Array<{ ok: (c: Calculado) => void; mal: (e: Error) => void }>>([]);

  useEffect(() => {
    if (clave === vivo.current.estado.clave) return;
    const ctl = new AbortController();
    const reloj = setTimeout(() => {
      calcularEnServidor(JSON.parse(clave) as PedidoCalculo, ctl.signal).then(
        (calc) => {
          if (!ctl.signal.aborted) setEstado({ calc, clave, fallo: null });
        },
        (e) => {
          if (ctl.signal.aborted) return;
          console.error('cabida: no se pudo calcular', e);
          setEstado((s) => ({ ...s, fallo: clave }));
        },
      );
    }, PAUSA_MS);
    return () => {
      clearTimeout(reloj);
      ctl.abort();
    };
  }, [clave, intento]);

  // Quien espera el resultado (el informe PDF) recibe el del pedido actual, o el error.
  useEffect(() => {
    if (!esperan.current.length) return;
    const lista = esperan.current;
    if (estado.clave === clave) {
      esperan.current = [];
      lista.forEach((x) => x.ok(estado.calc));
    } else if (estado.fallo === clave) {
      esperan.current = [];
      lista.forEach((x) => x.mal(new Error('No se pudo calcular la cabida')));
    }
  }, [estado, clave]);

  const listo = useCallback((): Promise<Calculado> => {
    const { estado: e, clave: c } = vivo.current;
    if (e.clave === c) return Promise.resolve(e.calc);
    if (e.fallo === c) return Promise.reject(new Error('No se pudo calcular la cabida'));
    return new Promise((ok, mal) => esperan.current.push({ ok, mal }));
  }, []);

  const reintentar = useCallback(() => {
    setEstado((s) => ({ ...s, fallo: null }));
    setIntento((n) => n + 1);
  }, []);

  return {
    ...estado.calc,
    calculando: estado.clave !== clave && estado.fallo !== clave,
    error: estado.fallo === clave,
    listo,
    reintentar,
  };
}
