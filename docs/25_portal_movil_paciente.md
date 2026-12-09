# Portal móvil del paciente de la Fundación

Segunda entrega del [issue #39](https://github.com/georgenton/fundacion-bienestar-emocional/issues/39). El [prototipo aprobado](https://claude.ai/artifact/55RwyrtAKPywj2eAekAdVN) aporta la cabecera, la tarjeta de cita y las secciones **Mi cita**, **Documentos** y **Mi cuenta**. El portal usa la sesión vigente, los activos y las tres apariencias de la jornada. **Más opciones** conserva el acceso a los módulos anteriores. El reloj simulado y el cambio de rol pertenecen a la demostración del diseño.

## Cita y saldo

- `GET /api/portal/next-appointment` busca en el servidor la primera cita propia confirmada que aún puede atenderse. Usa la identidad y participación vigentes del paciente. Considera toda la agenda y deja el límite de siete días en el listado por períodos. La cabecera muestra el horario de Ecuador continental, el profesional, el servicio y la modalidad.
- Las citas canceladas y sustituidas quedan fuera de la selección. Se muestran hasta cinco cambios de los últimos siete días. Si el horario seleccionado sustituye a otro, se identifica como nuevo horario confirmado.
- La tarjeta relaciona la cita con `appointmentId` del saldo de `GET /api/economy`. Tras reprogramar, Economía devuelve el identificador del horario vigente. La interfaz muestra el saldo calculado por el servidor o indica que la obligación aún falta. **Mi cuenta** permite elegir entre las obligaciones visibles.
- `VideoAccess` mantiene la comprobación y la entrega del enlace en el servidor. El margen de entrada de quince minutos sigue pendiente de decisión institucional.

## Declaración y comprobantes

- El importe acepta coma o punto decimal, con hasta dos cifras decimales. La interfaz convierte las partes a centavos enteros antes de invocar `POST /api/economy/commands`. Si se omite la referencia, se genera una referencia ficticia ligada al identificador de la solicitud.
- El formulario bloquea envíos simultáneos. Si se pierde una respuesta, conserva los campos y reutiliza el mismo `requestId` al reintentar la misma obligación, importe y referencia. El intento en curso se conserva en memoria durante la sesión de la página. Tras recargar, **Mi cuenta** vuelve a leer las declaraciones registradas en el servidor.
- Una declaración queda pendiente de revisión. La verificación tampoco modifica el saldo. El saldo solo se reduce cuando Finanzas aplica el pago. El navegador muestra el resultado devuelto por Economía.
- Las devoluciones ejecutadas se muestran como **Pago con devolución parcial** o **Pago devuelto**, con el importe declarado, el neto aplicado a la consulta y el importe devuelto. Preparar o aprobar una devolución no cambia esos importes; su ejecución sí. Una devolución de fondos sin aplicar conserva el saldo de la consulta.
- Los comprobantes usan el contrato existente de archivos `.txt` en UTF-8 de hasta 16 KiB. La carga y la descarga se autorizan en el servidor. La referencia es ficticia, igual que el movimiento. El portal carece de acciones de verificación y aplicación para la sesión paciente.

## Evidencia reproducible

Use PostgreSQL desechable con la configuración local del [README](../README.md). Ejecute `pnpm exec tsx --test scripts/portal-money.test.mjs` para probar importes, precisión y límites. Si necesita habilitar el navegador, ejecute `pnpm exec playwright install --only-shell chromium`.

Con fixtures recién sembrados y la web y API sintéticas en ejecución, use `node scripts/verify-patient-portal-browser.mjs`. `FBE_PATIENT_EVIDENCE_DIR` dirige las capturas de página completa a un directorio local. El recorrido usa el viewport de iPhone 13 con una zona horaria distinta a Ecuador.

| Verificación | Resultado que exige el guion |
| --- | --- |
| Agenda y accesibilidad | Encuentra una cita a más de siete días. Comprueba reemplazo y cancelación, hora de Ecuador, tema, logo decodificado, fuentes cargadas, foco visible y ajuste al ancho. |
| Saldo | Una cita sin obligación muestra que el saldo falta. La obligación del horario original se vincula con el reemplazo. El saldo permanece en USD 20 tras declarar USD 10 y tras verificar, y termina en USD 10 tras aplicar. |
| Reintento | La API guarda la declaración y el navegador pierde la primera respuesta. El formulario conserva el importe. Dos envíos inmediatos producen una sola solicitud inicial. El reintento conserva el cuerpo y recupera la misma declaración. |
| Permisos y archivo | La sesión paciente puede declarar y descargar su comprobante. Otra sesión paciente recibe denegación de declaración y descarga. Verificar y aplicar se hacen desde la sesión de Finanzas. |
| Video | El portal muestra la ausencia de acceso y luego abre el destino autorizado mediante respuesta de la API. El navegador intercepta el destino sintético antes de contactar al proveedor. Una cuenta ajena y la cita cancelada reciben denegación. |

En GitHub Actions el job `verify-block-1` ejecuta el portal junto a los recorridos previos, incluida la jornada profesional. El artefacto `portal-sintetico-capturas` contiene solo PNG. El siguiente bloque aborda el aislamiento entre centros. La promoción a OVH requiere verificar el respaldo vigente y aplicar el procedimiento de staging.

## Auditoría independiente de la entrega — 9 de diciembre de 2026

La revisión partió de `0b36b8d69f7e2c5898ed917608832c6600f221e9`, en la [PR #41](https://github.com/georgenton/fundacion-bienestar-emocional/pull/41). El [CI de esa revisión](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/48355460980) aprobó 15 unitarias, 2 pruebas monetarias, 36 integraciones PostgreSQL y los recorridos Chromium. Se descargaron las seis capturas sintéticas, se verificó el SHA-256 del ZIP `5724f80e4737525d63972ca9b777b8f5b18a62ed0e9b510e074ea3ff521cda1d` y se inspeccionaron las pantallas.

**P2 — El estado del recibo ignoraba devoluciones y aplicaciones fuera de la consulta seleccionada.** Después de aplicar USD 10 y devolverlos, la obligación recuperaba correctamente su saldo, pero el portal seguía mostrando «Pago aplicado». Un recibo verificado y devuelto antes de aplicarse aparecía pendiente de aplicación. El estado también se calculaba solo con las aplicaciones de la obligación original, aunque el recibo se hubiera utilizado en otra obligación.

La API añade al recibo los totales `appliedMinor` y `refundedMinor`, y el importe devuelto de cada aplicación visible. Solo las devoluciones ejecutadas (`SIMULATED` en este entorno) afectan esos totales. El estado general usa el total del recibo; el detalle «Aplicado a esta consulta» usa su aplicación neta a la obligación seleccionada. Se mantiene el filtro de las aplicaciones por obligaciones autorizadas. Los totales no incorporan identificadores de otras obligaciones ni motivos o identidades administrativas de las devoluciones.

La reproducción inicial usó el componente React y el cálculo de saldo reales con datos sintéticos simulados. La instalación congelada, las dos pruebas monetarias y TypeScript de la web aprobaron localmente. La regresión versionada amplía las comprobaciones de PostgreSQL y del portal para devoluciones parciales, totales y de fondos sin aplicar; el resultado de esas nuevas pruebas corresponde al CI del commit corregido de la PR, separado de la ejecución inicial citada arriba.

Las capturas y la automatización acreditan un viewport móvil de Chromium, no un dispositivo físico ni un teclado virtual real. Para la captura de página completa, el guion pone temporalmente la barra inferior en posición estática; las interacciones se ejecutan con el CSS habitual. La prueba de video intercepta el destino del proveedor y no acredita una reunión real. Esta auditoría distingue la integración en GitHub y las imágenes publicadas de la promoción a OVH.
