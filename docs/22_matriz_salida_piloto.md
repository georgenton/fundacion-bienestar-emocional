# Matriz de salida del piloto y revisión con David (FBE-020)

**Estado: preparado para revisión institucional.** Fecha: 30 de noviembre de 2026. Versión técnica desplegada en staging sintético al cerrar: `340b839020342e3b673fac4931250af376a6555f`. Las correcciones auditadas se verificaron sobre `618644a`, y `340b839` añade el bloqueo de sesión de cuentas desactivadas ([evidencia](21_cierre_verificacion_staging.md)).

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

Este mismo recorrido se ejecutó de forma automatizada por HTTPS el 30 de noviembre ([docs/21 §4](21_cierre_verificacion_staging.md)). Lo automatizado acredita el comportamiento del servidor; **lo que David decide** es si el recorrido representa el trabajo real de la fundación.

## 2. Matriz de salida

Estados: **Comprobado** (evidencia técnica en la versión indicada) · **Pendiente de prueba** (falta un ensayo concreto, con recurso identificado) · **Pendiente de decisión** (requiere a una persona institucional).

| Criterio | Evidencia y versión | Estado observado | Responsable por función | Decisión pendiente |
|---|---|---|---|---|
| Recorrido integral sintético | [docs/21 §4 y §9](21_cierre_verificacion_staging.md) · `618644a` y `340b839` en staging | **Comprobado** en staging sintético | Operación técnica (ejecuta); dirección (observa) | Que David lo recorra y confirme que representa la atención real. |
| Acceso a caso ajeno denegado | CI `46072913240`; [docs/21 §2 y §4](21_cierre_verificacion_staging.md) | **Comprobado** | Equipo técnico; revisión independiente | Ninguna técnica. |
| Notas inmutables, adendas, pasante sin autovalidación | Integración + staging `618644a` | **Comprobado** | Dirección clínica valida el proceso | Plantillas reales de historia y evolución por disciplina. |
| Doble reserva, pagos duplicados, idempotencia | Integración PostgreSQL; ejercicio de pago en [docs/21 §5](21_cierre_verificacion_staging.md) | **Comprobado** | Finanzas; equipo técnico | Ninguna técnica. |
| Correcciones auditadas del bloque 4 | [docs/20](20_auditoria_bloque_4.md); [docs/21 §2](21_cierre_verificacion_staging.md) | **Comprobado** en staging | Equipo técnico | Ninguna. |
| Alcance de servicios y modalidades | [docs/04](04_backlog_y_aceptacion.md), DEC-05 en [docs/07](07_decisiones_y_reunion.md) | **Pendiente de decisión** | Dirección | ¿Adultos individuales online o presencial? Pareja, familia y menores siguen deshabilitados. |
| Video con el proveedor | [docs/23 §1](23_guiones_video_y_operacion.md) | **Pendiente de prueba**: aplicación comprobada; proveedor sin ensayar | Dirección (cuentas); operación técnica (ensayo) | Qué cuentas anfitrionas autoriza FBE y con qué plan; participantes de prueba; teléfono físico. La modalidad online sigue sin aprobar para uso real. |
| Atribuciones profesionales y prácticas | [ADR 0004](adr/0004_expediente_practicas_y_adjuntos.md) | **Pendiente de decisión** | Dirección clínica; coordinación académica | Convenios, supervisores, tareas permitidas por nivel. La participación clínica de pasantes sigue en simulación. |
| Textos de consentimiento y avisos | Plantillas sintéticas en staging | **Pendiente de decisión** | Dirección clínica con asesoría jurídica | Redactar y aprobar textos definitivos. Los actuales son de prueba. |
| Condiciones económicas | [ADR 0005](adr/0005_economia_portal_y_video_sinteticos.md) | **Pendiente de decisión** | Dirección administrativa; contador | Tarifas, becas, devoluciones, porcentaje de liquidación (el 70 % es de prueba) y entidad emisora del comprobante tributario. |
| Recuperación de acceso | [docs/09](09_recuperacion_de_acceso.md); ejercicio en [docs/21 §5 y §8](21_cierre_verificacion_staging.md) | **Pendiente de prueba y de decisión**: contención comprobada, incluido el rechazo de sesiones nuevas desde `340b839` | Administración operativa; dirección | Transporte de correo de recuperación (no configurado en staging, a propósito) y procedimiento humano para pérdida de todos los factores. |
| Conservación y entrega de información | Solicitud de información en [docs/21 §5](21_cierre_verificacion_staging.md) | **Comprobado** el flujo; **pendiente de decisión** la conservación | Responsable clínico; asesoría de datos | Plazos de conservación por documento; plazos de respuesta a solicitudes. |
| Horario y canal atendidos | [docs/23 §2](23_guiones_video_y_operacion.md) | **Pendiente de decisión** | Dirección | Quién atiende, en qué horario y por qué canal. El portal no promete respuesta inmediata. |
| Operación: versión, despliegue, retorno | [docs/21 §1 y §7](21_cierre_verificacion_staging.md); [docs/10](10_devops_y_despliegue.md) | **Comprobado** en staging | Operación técnica | Host compartido o dedicado para datos reales (DEC-03). |
| Respaldo y restauración | Restauración de copia operativa en [docs/21 §3](21_cierre_verificacion_staging.md) | **Comprobado** sobre datos sintéticos | Operación técnica; aceptación de dirección | Aprobar o cambiar el RPO de 24 h y RTO de 8 h propuestos en [docs/05](05_privacidad_y_operacion.md). Retirar el migrador superusuario antes de datos reales. |
| Presupuesto de R2 | Lectura del 30-11 en [docs/21 §6](21_cierre_verificacion_staging.md) | **Pendiente de decisión**: revisión de Jorge | Jorge | Revisar la cuota y renovar la fecha de control del emisor; sin ella el emisor deja de emitir sesiones el 1 de diciembre a las 00:00 UTC. |
| Avisos operativos | Monitores en [docs/21 §1](21_cierre_verificacion_staging.md); [docs/15](15_operacion_y_recuperacion_staging.md) | **Comprobado** | Operación técnica | Destinatarios institucionales y suplentes para un piloto real. |
| Respuesta a incidentes | [docs/23 §2](23_guiones_video_y_operacion.md); [docs/05 §8](05_privacidad_y_operacion.md) | **Comprobado** en ejercicio sintético; **pendiente de decisión** | Responsable del tratamiento, DPD y operación | Personas y suplentes, criterio y canal de notificación. |
| Gobierno de datos y proveedores | [docs/05](05_privacidad_y_operacion.md) | **Pendiente de decisión** | Dirección con asesoría competente | Responsable del tratamiento, DPD, evaluación de impacto, contratos con OVH, Cloudflare y el proveedor de video. |
| Habilitación sanitaria y telesalud | [docs/05](05_privacidad_y_operacion.md) | **Pendiente de decisión** | Dirección y responsable clínico | Habilitación y cartera para la atención remota. |
| Detención del servicio | [docs/21 §7](21_cierre_verificacion_staging.md) | **Comprobado** el procedimiento técnico | Operación técnica; dirección decide | Quién puede ordenar la detención de un piloto real. |
| Revisión técnica independiente | Auditorías [docs/12](12_auditoria_independiente_2026-11-24.md), [18](18_auditoria_bloque_3.md) y [20](20_auditoria_bloque_4.md) | **Pendiente de prueba** para esta entrega | Revisión independiente | Revisar este cierre antes de la decisión institucional. |
| Datos reales | — | **No autorizado** | Dirección | Abrir el piloto exige cerrar las filas anteriores con aceptación humana comprobable. |

## 3. Qué decide cada responsable

- **David / dirección:** alcance de servicios y modalidades; cuentas de video autorizadas; horario y canal; condiciones económicas; quién puede detener el servicio; si abre el piloto.
- **Dirección clínica:** textos de consentimiento, plantillas, conservación, validación del proceso de notas y de la supervisión.
- **Coordinación académica:** convenios y tareas de pasantes.
- **Contador:** emisión tributaria y reglas de liquidación.
- **Asesoría de protección de datos:** gobierno de datos, evaluación de impacto, contratos, incidentes.
- **Jorge (coordinación tecnológica):** revisión de la cuota de R2 y renovación del control del emisor; ensayo de video cuando existan los recursos; endurecimiento del migrador antes de datos reales.

Ninguna de estas aceptaciones está registrada todavía. Cada una debe dejar fecha, persona y evidencia en este documento, sin reescribir su historia.
