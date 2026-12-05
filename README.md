# dotplus-cabida-api

Intermediario de solo lectura para la herramienta **¿Cuánto se puede construir?** de
[doT+ Architects](https://dotplusarchitects.com/Principal/Cabida).

`GET /api/geoquito?capa=predio&predio=<número>` o `&clave=<clave catastral>`
`GET /api/geoquito?capa=pugs&x=<x>&y=<y>` (coordenadas SIRES-DMQ)

Consulta los servicios públicos del Municipio de Quito (GeoQuito). No pide ni devuelve
datos personales del propietario.
