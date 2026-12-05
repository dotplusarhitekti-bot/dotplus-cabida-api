/* El ejemplo de la portada, ya calculado: lo arma el mismo motor que corre en el servidor. */
import { writeFileSync } from 'node:fs';
import { calcularCabida, prepararCabida } from '../api/_cabida/motor.js';
import { EJEMPLO_FICHA, EJEMPLO_LOTE, EJEMPLO_ZONA } from '../src/cabida/datos.js';
import { FICHA_EJEMPLO, armarValores, pedidoCalculo } from '../src/cabida/valores.js';

const { lote } = prepararCabida(EJEMPLO_LOTE, { frente: EJEMPLO_FICHA.frente });
const { valores } = armarValores(FICHA_EJEMPLO, EJEMPLO_ZONA, 'ejemplo', 'ejemplo', 'esc');
const pedido = pedidoCalculo(lote, true, lote.frentes, valores);
writeFileSync(new URL('../src/ejemplo.json', import.meta.url), JSON.stringify({ clave: JSON.stringify(pedido), lote, calc: calcularCabida(pedido) }));
console.log('ejemplo listo');
