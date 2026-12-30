# Agenda de ensayo y contrato pendiente de B4

Issue #39 · FBE · B2 v1.2 · UI-018 a UI-031

## Uso operativo

En Citas, elija la fecha y el profesional. La semana empieza en la fecha seleccionada y muestra siete días. En el día, cada columna pertenece a un profesional visible. El tablero conserva el rango de la consulta anterior del servidor, incluye citas que empezaron el día anterior y continúa los intervalos hasta el fin del margen. La lista de siete días agrupa las fichas por fecha. Seleccione una celda ocupada para llevar el foco a la ficha y sus acciones. Los filtros de estado y consultorio se aplican a las citas visibles. El filtro de profesional se envía al servidor. Los días se interpretan en America/Guayaquil.

Desde un caso abierto o desde Reservar cita, seleccione un profesional habilitado, verifique la tarifa y cree la reserva temporal. Compruebe el vencimiento antes de confirmar. El consultorio lo asigna el servidor para toda la duración con margen, según modalidad. En el detalle se conservan el intervalo, el precio, el margen, la sala, la videollamada si procede, la reprogramación, la asistencia y el acceso al libro según permisos. Una cancelación requiere atribución y la conciliación se gestiona por separado en Finanzas.

Al filtrar un profesional habilitado en la configuración, abra Bloquear horarios y registre la ausencia. Revise las citas afectadas y gestione cada movimiento con motivo y versión. La retirada del bloqueo vuelve a someter la franja a las reglas de disponibilidad. La configuración institucional enlaza los cierres y consultorios bajo su permiso vigente. La pantalla muestra solo los horarios y ausencias que entregó el catálogo autorizado. La configuración de disponibilidad conserva el límite de cincuenta ausencias futuras por profesional. El motor revalida todas las restricciones en la transacción. Una celda vacía o un centro abierto no garantizan cupo. Continúan pendientes la validación institucional de límites y la disponibilidad de calendario externo autorizado. Se conservan los motivos actuales y la asignación automática de consultorio.

Ver scripts/verify-center-trial.mjs para día, semana, lista, detalle y foco, bloqueo con citas previas, aislamiento, cierres, sala continua, márgenes y concurrencia. Los recorridos de reserva, confirmación, reprogramación y cancelación siguen en scripts/verify-block2-browser.mjs. El registro de asistencia exige cita confirmada iniciada y acción habilitada por el servidor. La administración de agenda carece de privilegios clínicos por defecto.

## Mapa para Claude Design y la revisión de B4

Origen del inventario UI-201 a UI-214, registro de B4 del 28 de diciembre. B4 v1.1 recibido, A04-R1 y A06 pendientes del diseño v1.2. El corte web y las decisiones propuestas se detallan en [la ficha clínica](38_clinica_b4.md). Este mapa conserva separadas las 105 filas de los inventarios recibidos. Puntos de lectura en database/schema.prisma, apps/api/src/clinical/clinical-records.service.ts, apps/api/src/clinical/clinical-access.ts, packages/access-policy/src y docs/24_jornada_profesional.md. La revisión debe seguir la pertenencia al centro, vigencia de la asignación y acción permitida en cada transacción.

| UI | Reutilizar | Comprobación y brecha |
|---|---|---|
| 201 | Agenda personal y Encounter | Abrir dos veces desde la cita conduce al mismo encuentro. Rechazar al actor sin función vigente. Faltan el margen de entrada y la decisión de cierre del día. |
| 202 | ClinicalNote, templateVersion y version | Conservar borrador, distinguir versión de plantilla y versión de edición. Una escritura atrasada debe avisar del conflicto. |
| 203 | Práctica y envío del autor a IN_REVIEW | El pasante conserva su borrador. Enviar a su circuito de supervisión y denegar su autovalidación. |
| 204 | NoteReview, asignación y supervisor de la práctica | Otra persona autorizada devuelve con observación o valida la versión recibida. Rechazar a un tercero de otro caso, centro o práctica. |
| 205 | Validación personal del profesional autorizado | Verificar autor, función y caso. Bloquear la edición de lo validado y mostrar el sello interno de validación. |
| 206 | ClinicalAddendum | Anexar autor, instante, motivo y narrativa sin modificar la nota anterior. |
| 207 | Cierre de Encounter | Distinguir cierre operativo y documentación pendiente. Contrastar reglas y plazos del documento 24. |
| 208 | Historia del caso y lectura auditada | Cronología por permisos. Negar a recepción, pagador y representante pendiente, incluso por identificador conocido. |
| 209 | Versión registrada en cada nota | Brecha de plantillas por especialidad. Conservar la plantilla original al publicar la siguiente. Probar lectura de una nota histórica. |
| 210 | ConsentTemplate por propósito y versión | Mostrar exactamente el texto aceptado. Pendientes texto jurídico, vigencia y efecto del vencimiento. |
| 211 | ConsentRecord y evidencia privada | Separar canal, titular, testigo y evidencia. Pendientes medios admitidos y contrato de firma certificada. |
| 212 | Retiro y auditoría de ConsentRecord | Probar que se impide el uso futuro sujeto al consentimiento retirado y se conserva la evidencia histórica. |
| 213 | Versiones de adjunto privado, SHA-256 y AttachmentShare | Confirmar destinatario paciente y vínculo vigente al descargar. Denegar solicitudes de representante pendiente, pasante ajeno y otro centro. |
| 214 | Propuesta de vista seudonimizada | Pendiente autorización de finalidad, revisión de texto libre, metadatos y archivos. Se excluye la exportación anónima basada en ocultar campos. |

En las fichas clínicas priorizar versión, autoría, fecha, estado y destinatario. Reservar las huellas para la auditoría. El margen de vídeo de quince minutos, el apartado de diez y la eventual entrada anticipada al encuentro son tres controles distintos. Diferenciar también validar la nota propia, registrar una aceptación y firmar con certificado. Los códigos como D01 son capacidades. Las decisiones usan guion y cualquier decisión nueva recibirá un identificador adicional a partir de D-29.

Para aceptar B4 faltan el contraste de la revisión visual y la revisión de las decisiones sobre formato y publicación de plantillas, textos y medios de consentimiento, firma, conservación y plazos. Los identificadores de estas propuestas amplían el mapa de preparación. D-01 a D-28 mantienen su numeración y su estado. La revisión clínica y la aceptación institucional siguen pendientes.
