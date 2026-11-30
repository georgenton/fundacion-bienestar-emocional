# Manifiestos conservados de las entregas

Copias exactas del archivo `release.json` extraído de los artefactos originales de GitHub Actions el 24 de noviembre de 2026. Antes de extraer cada archivo se comprobó el SHA-256 del ZIP contra el digest informado por GitHub.

| Archivo | CI de origen | Artefacto | SHA-256 del ZIP |
|---|---|---|---|
| [0438bf99615d2ccc74e6c97034dafdf4ebea3760.json](0438bf99615d2ccc74e6c97034dafdf4ebea3760.json) | [45452399716](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/45452399716), intento 1 | `14948609248` | `a6e87576a7a7cc270b13e1d4041f19b01958a0de774837816ee3b1e32b589897` |
| [2128263510525ae6fb1df9451bd550255a477795.json](2128263510525ae6fb1df9451bd550255a477795.json) | [45460708004](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/45460708004), intento 1 | `14952269023` | `69479fbb2c70bf7192aeb4411582e53f26acebaa8f7e5ef649f3352415b92dcd` |
| [0de373ac92b8facf611fd8ce03fe7daae03db649.json](0de373ac92b8facf611fd8ce03fe7daae03db649.json) | [45472954312](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/45472954312), intento 1 | `14956204604` | `efb9e63bca6ff0cde30591a056b402f4c1c8eaa2b7d863d3fbfbb58bed056839` |

Los artefactos originales tienen caducidad informada el 8 de diciembre de 2026. Los JSON conservan SHA, run, intento, origen público e imágenes por digest; no contienen credenciales.

Un manifiesto acredita la referencia publicada y sus verificaciones declaradas, no una promoción actual a Coolify. La evidencia de staging identifica `0438bf9…` como la entrega promovida; `21282635…` se publicó después del cierre documental. La diferencia entre ambas referencias solo contiene documentación.

## Entrega del bloque 3

El 26 de noviembre se conservó el [manifiesto de `6cb2591`](6cb25913069cc7c73270eba94e3602557f0c682e.json), del [CI 45900301535](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/45900301535), intento 1. El artefacto `15155178496` se descargó y su ZIP coincidió con el SHA-256 `2057088742b4669ce495c80f9e7a3bd0e2da73fa646326f1b4e9c87466c7d6e8`. El JSON coincidió con el artefacto del CI. La verificación de Coolify y la recuperación desde R2 se registran en la [evidencia del bloque 3](../17_evidencia_bloque_3.md).

## Correcciones de la auditoría del bloque 4

El 30 de noviembre se conservó el [manifiesto de `618644a`](618644abe0a17d3c54229b10a810c425f7c6dfbb.json), del [CI 46072913240](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/46072913240), intento 1. El artefacto `15234715014` se descargó y su ZIP coincidió con el SHA-256 `2cc198de92637546ee9ac17152b3012b80f828a85d2c0702102ff26951b9602b` informado por GitHub. El [handoff 46462864813](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/46462864813) validó los mismos tres digests. La promoción y su verificación están en [docs/21](../21_cierre_verificacion_staging.md). La entrega anterior para retorno es [`ea39fc8`](ea39fc84a81c5eec4e2dcad8335eee983ba6d741.json), compatible con el mismo esquema de seis migraciones.

## Cierre de verificación del 30 de noviembre

Ese mismo día se conservó el [manifiesto de `340b839`](340b839020342e3b673fac4931250af376a6555f.json), del [CI 46471253862](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/46471253862), intento 1. El artefacto `15402544702` se descargó y su ZIP coincidió con el SHA-256 `8018639b84deabe20b2655c08c7a46203b9246ae06fb16a6932acaf37220beef` informado por GitHub. El [handoff 46472742837](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/46472742837) validó los mismos tres digests. Es la versión desplegada al cerrar el encargo. Su retorno compatible es `618644a`, con el mismo esquema.

Estos archivos son registros históricos: no editarlos para representar otra entrega ni emplearlos como mecanismo para saltarse la validación de un run en el workflow de promoción. La conservación del JSON no conserva automáticamente las imágenes de GHCR; la política del registro debe mantener las versiones necesarias para recuperación.
