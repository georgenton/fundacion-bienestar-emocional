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
