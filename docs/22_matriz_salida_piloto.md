# Matriz de salida del piloto y revisión con David (FBE-020)

**Estado: preparado para revisión institucional.** Última comprobación de continuidad el **3 de diciembre de 2026 a las 22:51 de Ecuador** sobre staging sintético `340b839020342e3b673fac4931250af376a6555f`. Se conserva el recorrido probado y queda **suspendida la continuidad del respaldo** hasta que Jorge renueve el control de cuota y se verifique un ciclo. [Evidencia de continuidad](21_cierre_verificacion_staging.md#10-continuidad-observada-el-3-de-diciembre-de-2026).

Este documento **no abre el piloto**. No existe todavía ninguna aceptación humana registrada. La decisión de atender personas reales, cobrar dinero real o abrir producción corresponde a David Jaramillo y a los responsables institucionales. Aprobar CI, desplegar una imagen o completar esta matriz no sustituye esa decisión.

Las personas que figuran por función son propuestas. Ninguna ha aceptado todavía la responsabilidad.

## 1. Recorrido para observar en staging

Entorno: [web de staging](https://fbe-staging.syntavera.dev/), rotulada «ENTORNO DE PRUEBAS · DATOS SINTÉTICOS · NO APTO PARA PACIENTES». Usar solo nombres y correos ficticios terminados en `@example.test`. Las cuentas del recorrido se crean para la sesión de revisión y se desactivan al terminarla.

| # | Paso | Dónde, en la interfaz | Qué debe observar David |
|---|---|---|---|
| 1 | Registro | Recepción, **Personas**: registrar una persona sin cuenta y abrir un caso individual online con su profesional. | La persona existe antes de tener cuenta; el caso conserva servicio y modalidad. |
| 2 | Activación | En la ficha, **Invitar al portal**. El operador entrega el enlace del buzón sintético; la persona abre `/activate` y define su contraseña. | La cuenta queda vinculada a la misma persona y al mismo caso; el enlace no sirve dos veces. |
| 3 | Consentimiento | La coordinación asigna el alcance clínico; la paciente acepta la atención y, si corresponde, la participación de pasante. | Se ve qué versión aceptó. **El texto es de prueba**, no un consentimiento aprobado. |
| 4 | Cita | **Agenda**: reservar y confirmar una hora en Ecuador. | Una sola cita activa; horario en `America/Guayaquil`. |
| 5 | Pago parcial | **Economía**: la paciente declara un pago y adjunta un comprobante `.txt`; Finanzas verifica y aplica. Recepción propone una beca y Finanzas la aprueba. | Declarar no equivale a verificar; el saldo baja solo tras aplicar. Precio 4 000, aplicado 2 500, beca 500, saldo 1 000 centavos USD. |
| 6 | Acceso a la consulta | **Videoconsulta**: el profesional registra el enlace administrado; la paciente lo abre desde el portal. | Solo participantes autorizados ven el enlace. En la revisión no hace falta abrir una reunión real. |
| 7 | Atención | Registrar asistencia y **Abrir atención**. | Tras registrar asistencia la paciente puede volver a entrar mientras dura la consulta. |
| 8 | Nota y adenda | **Guardar borrador**, validar; después **Guardar adenda**. | La nota validada no se puede sobrescribir; la adenda conserva el original y su autoría. |
| 9 | Aporte supervisado | La pasante redacta y **Enviar a revisión**; el supervisor valida. | La pasante no puede validar su propio aporte. |
| 10 | Documento | Subir un resumen ficticio y **Compartir esta versión**. | La paciente lo descarga solo después de compartirlo. |
| 11 | Pendientes documentales | Dejar un borrador sin validar y **Concluir atención**. | La atención concluye y el borrador sigue visible como pendiente; nada se valida solo. |
| 12 | Saldo y cierre | Finanzas prepara, aprueba y confirma la liquidación simulada. | Liquidación al 70 % propuesta: 1 750 centavos sobre 2 500 aplicados. Es simulación; no hay transferencia. |
| 13 | Caso ajeno | Con otra paciente ficticia, intentar abrir el caso, el documento, el comprobante y el enlace. | Todo responde «no disponible». Recepción y Finanzas tampoco leen la narrativa clínica. |

La versión automatizada del recorrido pasó **12 de 12 pasos** por HTTPS sobre `340b839` el 30 de noviembre. David debe valorar si este flujo representa el trabajo real de la fundación. [docs/21 §9](21_cierre_verificacion_staging.md#9-recorrido-integral-sobre-la-versión-final).

**Preparación de la sesión.** Confirmar el SHA efectivo, la salud y el estado del respaldo el día de la sesión. Preparar solo las cuentas de recepción, coordinación, profesional, supervisión, pasante, finanzas y pacientes ficticios que el recorrido requiera. Usar el buzón sintético para activar el portal y un enlace de aplicación de prueba en el paso 6. No enviar invitaciones a personas ni al buzón de alertas. Mantener las credenciales y códigos fuera de la evidencia compartida. Al terminar, desactivar las cuentas usadas y comprobar que sus sesiones quedan revocadas. Registrar fecha, SHA, pasos observados, excepciones y persona que acepta cada decisión.

Para una repetición técnica, el operador puede usar el [guion versionado de FBE-020](../scripts/devops/staging-fbe020-walkthrough.mjs) con el [ejecutor que valida el SHA de la API](../scripts/devops/staging-api-exec.sh). El guion crea y desactiva sus propias cuentas sintéticas. Se conserva la ejecución del 30 de noviembre para la revisión actual.

## 2. Matriz de salida

Estados: **Comprobado** (evidencia técnica para la versión indicada) · **Bloqueado** (control operativo con una intervención identificada) · **Pendiente de implementación o prueba** (falta un cambio o un ensayo concreto) · **Pendiente de decisión** (requiere aceptación institucional).

| Criterio | Evidencia y versión | Estado observado | Responsable por función | Decisión pendiente |
|---|---|---|---|---|
| Recorrido integral sintético | [docs/21 §4 y §9](21_cierre_verificacion_staging.md) · `618644a` y `340b839` en staging | **Comprobado** en staging sintético | Operación técnica (ejecuta); dirección (observa) | Que David lo recorra y confirme que representa la atención real. |
| Acceso a caso ajeno denegado | CI `46072913240`; [docs/21 §2 y §4](21_cierre_verificacion_staging.md) | **Comprobado** | Equipo técnico; revisión independiente | Ninguna técnica. |
| Notas inmutables, adendas, pasante sin autovalidación | Integración + staging `618644a` | **Comprobado** | Dirección clínica valida el proceso | Plantillas reales de historia y evolución por disciplina. |
| Doble reserva, pagos duplicados, idempotencia | Integración PostgreSQL; ejercicio de pago en [docs/21 §5](21_cierre_verificacion_staging.md) | **Comprobado** | Finanzas; equipo técnico | Ninguna técnica. |
| Correcciones auditadas del bloque 4 | [docs/20](20_auditoria_bloque_4.md); [docs/21 §2](21_cierre_verificacion_staging.md) | **Comprobado** en staging | Equipo técnico | Ninguna. |
| Alcance de servicios y modalidades | [docs/04](04_backlog_y_aceptacion.md), DEC-05 en [docs/07](07_decisiones_y_reunion.md) | **Pendiente de decisión** | Dirección | ¿Adultos individuales online o presencial? Pareja, familia y menores siguen deshabilitados. |
| Video con el proveedor | Acceso de aplicación, reingreso y revocación local comprobados en [docs/21 §2](21_cierre_verificacion_staging.md). Inventario del 3 de diciembre en [docs/23 §1](23_guiones_video_y_operacion.md). | **Pendiente de prueba** V1–V5 y V6 si el alcance incluye supervisión. | Dirección aporta recursos; operación técnica ensaya. | Dos cuentas anfitrionas autorizadas y planes efectivos, dos participantes de prueba y un teléfono físico disponible. Definir si participa un tercero y aceptar las condiciones de atención online. |
| Atribuciones profesionales y prácticas | [ADR 0004](adr/0004_expediente_practicas_y_adjuntos.md) | **Pendiente de decisión** | Dirección clínica; coordinación académica | Convenios, supervisores, tareas permitidas por nivel. La participación clínica de pasantes sigue en simulación. |
| Textos de consentimiento y avisos | Plantillas sintéticas en staging | **Pendiente de decisión** | Dirección clínica con asesoría jurídica | Redactar y aprobar textos definitivos. Los actuales son de prueba. |
| Condiciones económicas | [ADR 0005](adr/0005_economia_portal_y_video_sinteticos.md) | **Pendiente de decisión** | Dirección administrativa; contador | Tarifas, becas, devoluciones, porcentaje de liquidación (el 70 % es de prueba) y entidad emisora del comprobante tributario. |
| Contención y recuperación de contraseña | [docs/09](09_recuperacion_de_acceso.md) y [docs/21 §8](21_cierre_verificacion_staging.md#8-corrección-una-cuenta-desactivada-no-obtiene-sesión-nueva) · `340b839` | **Comprobado**: sesión anterior 401, contraseña correcta e incorrecta con respuesta equivalente, sin cookie ni sesión nueva, MFA vigente para el personal activo. Tokens y códigos de respaldo probados en entorno sintético. | Administración operativa; equipo técnico. | Nombrar responsables y suplentes para contención y recuperación. |
| Correo de recuperación para usuarios | El adaptador de recuperación escribe al buzón local en desarrollo y se deshabilita con `APP_ENV=production` en staging. Las alertas técnicas ya operan con identidad aparte. | **Pendiente de implementación y prueba**: remitente y permisos dedicados, respuesta uniforme, expiración, entrega real a un buzón de prueba y revocación de sesiones. | Operación técnica; dirección aprueba alcance y texto. | Aprobar identidad de envío, remitente, destinatarios y texto. Conservar las credenciales de alertas para su propósito. |
| Pérdida de todos los factores | [docs/09 §C](09_recuperacion_de_acceso.md#c-pérdida-de-todos-los-factores). La desactivación contiene el riesgo. | **Pendiente de decisión, implementación y prueba** del procedimiento humano. | Dirección o delegado designado; administración operativa. | Definir verificación de identidad, evidencia, responsables y suplentes, revocación de factores, reinscripción y auditoría. |
| Conservación y entrega de información | Solicitud de información en [docs/21 §5](21_cierre_verificacion_staging.md) | **Comprobado** el flujo; **pendiente de decisión** la conservación | Responsable clínico; asesoría de datos | Plazos de conservación por documento; plazos de respuesta a solicitudes. |
| Horario y canal atendidos | [docs/23 §2](23_guiones_video_y_operacion.md) | **Pendiente de decisión** | Dirección | Quién atiende, en qué horario y por qué canal. El portal no promete respuesta inmediata. |
| Operación: versión, despliegue, retorno | `340b839` cotejado en [docs/21 §10](21_cierre_verificacion_staging.md#10-continuidad-observada-el-3-de-diciembre-de-2026); retorno compatible en §7. | **Comprobado** en staging: tres digests, salud, seis migraciones, seed deshabilitado y capacidad medida. El 503 aislado queda sin causa comprobada. | Operación técnica. | Host compartido o dedicado para datos reales (DEC-03). |
| Restauración de una copia operativa | [docs/21 §3](21_cierre_verificacion_staging.md#3-restauración-aislada-de-una-copia-operativa-fbe-018) · copia de `618644a`, comprobación funcional en 39 s. | **Comprobado** sobre datos sintéticos. | Operación técnica ejecuta; dirección acepta objetivos. | Aprobar o ajustar el RPO de 24 h y el RTO de 8 h propuestos en [docs/05](05_privacidad_y_operacion.md). |
| Presupuesto de R2 y continuidad del respaldo | [docs/21 §10](21_cierre_verificacion_staging.md#10-continuidad-observada-el-3-de-diciembre-de-2026) · última copia verificada el 30-11 a las 12:25:46 de Ecuador, con 3 días, 10 h y 25 min de antigüedad a las 22:51 del 03-12. Siete ciclos fallidos hasta el 03-12 a las 19:00 y próximo disparo el 04-12 a las 07:00. | **Bloqueado**: control vigente en configuración con fecha vencida `2026-12-01T00:00:00Z`. La copia supera el RPO propuesto. | Jorge revisa el consumo y renueva; operación técnica verifica el ciclo. | Tras revisión humana, publicar la nueva vigencia. Propuesta para esta revisión: `2026-12-11T00:00:00Z`. Comprobar nuevo objeto, lectura verificada y aviso de recuperación. |
| Privilegios del migrador | [docs/21 §10](21_cierre_verificacion_staging.md#10-continuidad-observada-el-3-de-diciembre-de-2026) · runtime limitado; `fbe_migrate` superusuario. La captura consulta `pg_authid`. | **Pendiente de implementación y prueba**: separar administrador de recuperación y migrador limitado; validar captura, migración y restauración con roles separados. | Operación técnica. | Aceptar el modelo de custodia y responsables antes de datos reales. |
| Avisos operativos | Sonda pública activa y aviso del host de fallo localizado en Outlook. [docs/21 §10](21_cierre_verificacion_staging.md#10-continuidad-observada-el-3-de-diciembre-de-2026). | **Comprobado** el aviso de fallo. **Pendiente de prueba** la recepción de recuperación tras un nuevo respaldo verificado. | Operación técnica. | Destinatarios institucionales y suplentes para un piloto real. |
| Respuesta a incidentes | [docs/23 §2](23_guiones_video_y_operacion.md); [docs/05 §8](05_privacidad_y_operacion.md) | **Comprobado** en ejercicio sintético; **pendiente de decisión** | Responsable del tratamiento, DPD y operación | Personas y suplentes, criterio y canal de notificación. |
| Gobierno de datos y proveedores | [docs/05](05_privacidad_y_operacion.md) | **Pendiente de decisión** | Dirección con asesoría competente | Responsable del tratamiento, DPD, evaluación de impacto, contratos con OVH, Cloudflare y el proveedor de video. |
| Habilitación sanitaria y telesalud | [docs/05](05_privacidad_y_operacion.md) | **Pendiente de decisión** | Dirección y responsable clínico | Habilitación y cartera para la atención remota. |
| Detención del servicio | [docs/21 §7](21_cierre_verificacion_staging.md) | **Comprobado** el procedimiento técnico | Operación técnica; dirección decide | Quién puede ordenar la detención de un piloto real. |
| Revisión técnica independiente | Auditorías [docs/12](12_auditoria_independiente_2026-11-24.md), [18](18_auditoria_bloque_3.md) y [20](20_auditoria_bloque_4.md) | **Pendiente de prueba** para esta entrega | Revisión independiente | Revisar este cierre antes de la decisión institucional. |
| Datos reales | — | **No autorizado** | Dirección | Abrir el piloto exige cerrar las filas anteriores con aceptación humana comprobable. |

## 3. Qué decide cada responsable

- **David / dirección:** alcance de servicios, modalidades y población inicial; cuentas y condiciones de video; horarios, canales y suplentes; condiciones económicas; objetivos de recuperación y quién puede ordenar la detención; si abre el piloto.
- **Dirección clínica:** textos de consentimiento, plantillas, conservación, validación del proceso de notas y de la supervisión.
- **Coordinación académica:** convenios y tareas de pasantes.
- **Contador:** emisión tributaria y reglas de liquidación.
- **Asesoría de protección de datos:** gobierno de datos, evaluación de impacto, contratos, incidentes.
- **Jorge (coordinación tecnológica):** revisar cuota y renovar el control del emisor para reanudar los respaldos; comprobar el aviso de recuperación; coordinar el ensayo de video cuando existan los recursos y el alcance se confirme; endurecer el migrador y preparar el transporte de recuperación separado antes de datos reales.

Ninguna de estas aceptaciones está registrada todavía. Añadir cada decisión a esta matriz con el criterio, la decisión y su alcance, nombre y función de la persona que acepta, fecha y referencia a la evidencia. Conservar los registros anteriores.
