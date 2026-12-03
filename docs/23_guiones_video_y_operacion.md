# Guiones de ensayo: proveedor de video y respuesta operativa

**Estado:** propuesta operativa para el entorno sintético, 30 de noviembre de 2026. Ninguna persona institucional ha aceptado todavía las funciones que aquí se asignan; cada responsable figura **por función** y queda pendiente de nombrar. Los resultados ya ejecutados están en [docs/21](21_cierre_verificacion_staging.md) y la decisión de salida en [docs/22](22_matriz_salida_piloto.md).

## 1. FBE-016 · Ensayo real con el proveedor de video

### Qué está verificado y qué no

La aplicación administra el enlace de participante de Google Meet por cita: formato, cifrado AES-GCM, autorización por participación o asignación, ocultación al cancelar, reprogramar, marcar inasistencia, agotar el horario o retirar permisos, y reingreso después de registrar asistencia. Esto está probado en integración, en Chromium con navegación interceptada y por HTTPS en staging ([docs/21 §2](21_cierre_verificacion_staging.md)).

Ninguna de esas pruebas abre una reunión. **No acreditan** duración, concurrencia, cámara, micrófono, admisión, reconexión, grabación desactivada ni cierre en el proveedor.

### Recursos observados el 30 de noviembre de 2026

| Recurso | Observado | Falta |
|---|---|---|
| Cuentas anfitrionas autorizadas por FBE | Ninguna identificada. El navegador del operador tiene una sola cuenta Google, personal y de consumo. El inventario de la sesión del 27-11 registró además una sesión de Teams de SyntaVera. Ninguna es cuenta institucional de FBE. | Dos cuentas anfitrionas que FBE autorice para atender, con su plan efectivo y su administrador. |
| Plan efectivo | Sin cuenta institucional no hay plan que leer. Según la [ayuda oficial de Meet](https://support.google.com/meet/answer/7317473?hl=es), consultada el 30-11: sin suscripción, en ordenador, reuniones con otra persona hasta 24 h y con tres o más participantes hasta 60 min, con aviso a los 50 min; Workspace Individual permite hasta 24 h en grupo. | Lectura del plan real de cada cuenta autorizada, sin contratar uno nuevo. |
| Participantes de prueba | Ninguno autorizado. | Dos personas de prueba con acuerdo expreso, ninguna paciente real. |
| Móvil físico | Ninguno. `devicectl` solo lista simuladores; `adb` no detecta dispositivos. | Un teléfono físico (Android o iPhone) con la app de Meet o un navegador compatible. |

**Nueva comprobación del 3 de diciembre.** Meet mostró una sesión personal y el selector accesible no identificó cuentas de FBE. Sigue pendiente conocer el plan efectivo de dos anfitriones autorizados y confirmar participantes de prueba. El inventario de dispositivos mostró dos registros iPhone emparejados, con conexión desconectada y estado `shutdown`, y ningún Android conectado. Sigue pendiente un móvil físico operativo para el ensayo. Se mantienen íntegros V1–V5 y V6 si la fundación incluye participación supervisada. [Requisitos y límites publicados de Meet](https://support.google.com/meet/answer/7317473?hl=es).

El costo adicional autorizado es US$0: el ensayo usa cuentas que FBE ya tenga, no planes nuevos.

### Guion del ensayo (ejecutable cuando existan los recursos)

Registrar por escenario: fecha, hora de inicio y fin observadas, duración, cuentas por **función** (nunca correo, enlace, código, rostro ni captura con personas), resultado observado y responsable. No grabar contenido. Usar exclusivamente el staging sintético para crear las citas.

| # | Escenario | Pasos | Evidencia que se registra |
|---|---|---|---|
| V1 | Dos consultas simultáneas | Dos profesionales con anfitriones distintos crean una reunión cada uno en su cuenta, revisan admisión y grabación, y registran su enlace en dos citas sintéticas que se solapan. Cada participante entra desde el portal. Mantener ambas al menos 15 min. | Horas de inicio y fin de cada una, si alguna cuenta recibió aviso o expulsión, audio/video bidireccional sí/no. |
| V2 | Más de 60 minutos | Una consulta individual (dos personas) que llegue a 70 min. Si el alcance incluye supervisión, repetir con tres personas. | Duración real observada en reloj, aviso de los 50 min sí/no, corte a los 60 min sí/no. |
| V3 | Móvil físico | Entrar desde el teléfono, conceder cámara y micrófono, cortar la red 60 s y volver a entrar desde el portal. | Permisos concedidos, tiempo hasta reingreso, si el reingreso usó el mismo enlace. |
| V4 | Admisión y funciones automáticas | El anfitrión admite a un participante externo a su organización. Comprobar en la configuración de la cuenta que grabación, transcripción y resúmenes estén desactivados o no disponibles. | Admisión manual sí/no, estado de cada función según la configuración observada. |
| V5 | Cancelación y reprogramación | Cancelar una cita en la aplicación y, por separado, reprogramar otra. | Tres registros distintos: retirada local (aplicación, ya automatizada), tarea externa mostrada al responsable, y cierre o invalidación **observado en el proveedor** antes de confirmarlo en la aplicación. |
| V6 | Pasante o supervisor | Solo si la participación supervisada entra en el alcance propuesto: tres personas en la misma reunión, con el límite de 60 min de las cuentas sin suscripción. | Número de participantes, duración, límite observado. |

**Responsables por función:** organiza el ensayo la operación técnica (hoy Jorge, por su función de coordinación tecnológica). Las cuentas anfitrionas y su plan los aporta y administra la dirección de FBE. Los participantes de prueba los designa la dirección. Valida el resultado para uso real la dirección clínica. Todas estas funciones están **pendientes de aceptación**.

**Criterio de salida propuesto:** V1 a V5 observados sin incidentes con las cuentas que FBE autorice. Si una cuenta corta a los 60 min, la modalidad queda limitada a consultas individuales o a la cuenta con plan suficiente. Una casilla marcada por el operador acredita su declaración; el registro debe decir qué se observó.

## 2. FBE-019 · Guiones de respuesta operativa

Cada guion se ejecutó con identidades ficticias en staging ([docs/21 §5](21_cierre_verificacion_staging.md)). Los responsables son funciones propuestas, pendientes de que la fundación nombre personas y suplentes.

### 2.1 Pago duplicado o mal aplicado

1. **Detectar.** Finanzas revisa el libro. Una referencia repetida la rechaza el servidor con `PAYMENT_REFERENCE_EXISTS`. Una segunda aplicación del mismo recibo excede su disponible y responde `FINANCIAL_BALANCE_EXCEEDED`. Una aplicación a una obligación equivocada se detecta comparando pagador y obligación.
2. **Comprobar saldos.** Anotar el saldo de las obligaciones afectadas antes de tocar nada.
3. **Ajustar.** Finanzas prepara una devolución vinculada a la aplicación errónea, otra persona con capacidad de aprobación la aprueba, y la ejecución queda como simulación. La aplicación original **se conserva**; el saldo de la obligación se reabre.
4. **Volver a cobrar correctamente.** En este modelo el recibo devuelto no se reasigna: el servidor rechaza aplicarlo de nuevo (409). El pago correcto se registra como recibo nuevo.
5. **Comunicar.** Recepción informa a la persona con texto neutral. Una simulación nunca se anuncia como transferencia bancaria ejecutada.

Responsables por función: detecta y prepara Finanzas; aprueba Dirección administrativa (o un segundo miembro de Finanzas con capacidad de aprobación); comunica Recepción.

### 2.2 Cuenta comprometida

1. **Contener.** La administración operativa desactiva la cuenta (`POST /api/accounts/:id/disable`). El servidor elimina todas sus sesiones y registra `ACCOUNT_DISABLE` en auditoría.
2. **Comprobar.** Una sesión abierta antes de la desactivación recibe 401. El nuevo intento con contraseña correcta devuelve el mismo 401 que con contraseña incorrecta y no emite cookie ni crea sesión. Las cuentas activas de personal mantienen la verificación MFA. [Resultado verificado en staging](21_cierre_verificacion_staging.md#8-corrección-una-cuenta-desactivada-no-obtiene-sesión-nueva).
3. **Recuperar.** En staging el envío de recuperación de contraseña está deshabilitado a propósito (`APP_ENV=production` sin transporte de recuperación). Una persona con cuenta, aunque esté desactivada, no puede recibir otra invitación: el servidor responde conflicto. La reactivación de una cuenta comprometida y la pérdida de todos los factores MFA siguen el procedimiento institucional de [docs/09 §C](09_recuperacion_de_acceso.md), todavía sin aprobar. **No se desactivan controles para conseguir acceso.**

Responsables por función: contiene la administración operativa; verifica identidad la dirección o su delegado; revisa la auditoría la operación técnica; decide notificar a la autoridad el responsable del tratamiento (ver [docs/05 §8](05_privacidad_y_operacion.md)).

### 2.3 Caída de video

1. **Reintento.** El participante vuelve a entrar desde la cita vigente del portal. Si la consulta sigue en horario, el enlace sigue disponible aunque ya se haya registrado asistencia.
2. **Alternativa administrativa.** Si el acceso falla otra vez, recepción reprograma la cita. El enlace anterior deja de mostrarse, el profesional ve una tarea externa pendiente y registra un enlace nuevo en la cita reprogramada.
3. **Cierre externo.** El profesional confirma en la aplicación únicamente después de observar el cierre o invalidación en su cuenta del proveedor.

La reconexión real y el cierre externo dependen del ensayo V3 y V5 de la sección 1, pendiente de recursos.

Responsables por función: reintento y reprogramación Recepción; enlace nuevo y cierre externo el profesional anfitrión; seguimiento la coordinación clínica.

### 2.4 Solicitud de información

1. **Registrar.** El paciente solicita desde el portal; el alcance queda escrito en la solicitud.
2. **Verificar identidad.** Solo un profesional con asignación vigente y la acción de gestión de información puede marcar la identidad como verificada. Recepción y personas ajenas reciben 404.
3. **Revisar terceros.** La revisión de datos de terceros es un paso explícito. El servidor rechaza entregar antes (409).
4. **Seleccionar versión.** El profesional elige la versión del documento a entregar; las demás versiones siguen sin compartir.
5. **Entregar y comprobar.** La entrega publica solo esa versión para el solicitante. El solicitante descarga con caché deshabilitada; otra persona y recepción reciben 404.

Responsables por función: verifica identidad y revisa terceros el profesional asignado; supervisa la dirección clínica; plazos y forma de respuesta los fija la asesoría de protección de datos.

### Avisos operativos

Los avisos de capacidad, respaldo y disponibilidad pública siguen activos y usan su propio transporte hacia el buzón técnico verificado ([docs/15](15_operacion_y_recuperacion_staging.md)). No llevan información clínica ni financiera y no se reutilizan para comunicaciones con pacientes. Los recordatorios del portal permanecen en la bandeja sintética de la aplicación.

### Horario y canal atendidos

Nadie atiende hoy este staging fuera de la operación técnica de Jorge. El portal no promete vigilancia ni respuesta inmediata. Horario, canal y personas de guardia para un piloto real son una decisión pendiente de la dirección ([docs/22](22_matriz_salida_piloto.md)).
