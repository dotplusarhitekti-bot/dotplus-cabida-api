import type { VercelRequest, VercelResponse } from '@vercel/node';

/** Solo la web de doT+ puede usar estas funciones desde el navegador. */
const ORIGENES = new Set([
  'https://dotplusarchitects.com',
  'https://www.dotplusarchitects.com',
]);

/** Pone las cabeceras CORS y responde el preflight. Devuelve true si ya respondió. */
export function cors(req: VercelRequest, res: VercelResponse, metodos: string): boolean {
  const origen = String(req.headers.origin ?? '');
  if (ORIGENES.has(origen)) {
    res.setHeader('Access-Control-Allow-Origin', origen);
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', `${metodos}, OPTIONS`);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.status(204).end();
    return true;
  }
  return false;
}
