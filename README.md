# dotplus-cabida-api

Herramienta **¿Cuánto se puede construir?** de [doT+ Architects](https://dotplusarchitects.com/Principal/Cabida).

- `api/geoquito.ts` · intermediario de solo lectura a GeoQuito (catastro, manzana y PUGS 2024). Nunca pide ni devuelve el nombre o la cédula del propietario.
- `api/cabida.ts` · motor de cálculo: retiros, área libre, huella, pisos y dibujos.
- `api/afectaciones.ts` · afectaciones del lote (quebradas, ductos, vías, riesgos, aeropuerto) y lectura del IRM.
- `src/` · la herramienta para el navegador (React, three.js, pdf.js, jsPDF). `npm run build` la compila en `public/app/`.

La página de doT+ la carga con:

```html
<div id="cabida-dotplus"></div>
<link rel="stylesheet" href="https://dotplus-cabida.vercel.app/app/cabida.css" />
<script type="module" src="https://dotplus-cabida.vercel.app/app/cabida.js"></script>
```

Fuentes del informe PDF: Libre Baskerville y League Spartan (SIL Open Font License, en `public/fonts/`).
