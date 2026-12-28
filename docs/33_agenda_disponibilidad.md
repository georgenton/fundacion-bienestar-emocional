# Agenda · capacidad y disponibilidad del centro

Refs #39 · L03/T09 · depende de #51 en `d75e430a22a6a6e93b4d18c8207e2c346f23b05d`. Revisión independiente pendiente. Referencia B2 v1 de Claude Design, SHA-256 `48b09be8fe08f6937fa40987c3d119cdd516d7ce2d5df4f11cb8d89f3e8f82f8`. Los cortes conservan las prioridades de los 40 recorridos.

## Recorrido de ensayo

Use el [entorno aislado](30_catalogo_publico.md#recorrido-de-cinco-minutos). En Administración abra Horario laboral. Registre dos tramos con almuerzo, un cierre y dos consultorios ficticios. Intente superponer tramos. Guarde, recargue e intente apartar desde Citas un intervalo que termine después del cierre contando el margen. Conserve una cita dentro de la jornada y cierre el día. La lista de afectadas permite gestionarla sin cambiarla. Alterne Diaria, Semanal y Lista. Use otra sesión para intentar editar el mismo horario.

| UI B2 | Capacidad y recorrido | Resultado y siguiente comprobación |
|---|---|---|
| 018, 019, 020 | Agenda y agenda/appointments | Día, semana y lista de siete días, filtro y controles existentes. Falta cuadrícula visual por profesional y equivalencia de paneles. |
| 021, 021-E1, 021-E2 | Catálogo y ausencias | Alta, consulta de afectadas y retirada. Falta selección directa de celdas. |
| 022, 022-E1, 022-E2 | Apartado desde caso habilitado | Conserva caso y profesional. Falta alta documental administrativa en contexto. |
| 022-E3, 022-E4 | AppointmentsService y checkCapacity | Conflictos de cupo y franja en transacción. Falta ofrecer alternativas en el panel. |
| 023, 024, 025, 026, 027 | Agenda, confirm, reschedule, cancel, attendance | Se presentan estado y precio histórico. Reprogramar solo parte de confirmada. Se conserva la obligación y la asistencia se registra aparte. Faltan panel unificado, leyenda completa y detalle del libro en la tarjeta. |
| 028, 028-E1, 030, 030-E1, 043 | CenterHours y agenda/catalog/schedule | Tramos, validación, versión, cierres e impacto. Horario del centro vacío guardado cierra la semana. Sin configurar se mantienen las horas profesionales previas. |
| 029, 029-E1 | ProfessionalHours y ProfessionalAbsence | La intersección acota cada jornada individual. Sin jornada profesional no se abre ese día. Falta herencia optativa y aviso de impactos por edición individual. |
| 031, 031-E1, 031-E2 | Consultorios | Vacío desactiva. Asignación para todo el intervalo presencial. Las anteriores conservan su sala o quedan sin asignar. Falta asistente para las anteriores. |
| 032, 032-E1, 033, 033-E1, 034 | Personas | Se usa la persona local y el caso autorizado. Pendiente documento normalizado y edición administrativa. |
| 035, 035-E1, 036, 036-E1, 037, 038 a 042 | Portal | Este corte deja las reglas en la agenda interna. Pendientes franja pública, solicitud, verificación, cotización y pago de prueba. |
| 044, 045 | Estados y aislamiento | Conflictos explicados, control de versión, RLS y dos centros ficticios. Falta cotejo completo por tema. |

## Contratos de ensayo

El horario se expresa en minutos civiles de America/Guayaquil y las excepciones en fechas locales. Los instantes se almacenan en UTC. Duración más margen en intervalo semiabierto. Los huecos y cierres prevalecen. La frecuencia propuesta para el portal es independiente de la ocupación. Una cita presencial ocupa el mismo código hasta el final. Los eventos remotos omiten sala. Al retirar un código se conserva la referencia. La disponibilidad compartida usa el predicado de ocupación previo que devuelve solo un booleano. RLS y la comprobación de capacidades siguen en cada transacción.

D-02 en ensayo cuenta por persona del centro y servicio, entre casos y profesionales, en día civil, semana desde lunes o mes civil según el inicio. Confirmadas (incluso con asistencia) y apartadas vigentes consumen. Vencidas, canceladas y sustituidas quedan fuera. Sin paciente único vigente la reserva con cupo se rechaza. Al mover se excluye la cita previa y se verifica el destino dentro del bloqueo de agenda. D-03 queda sin excepciones. D-06 conserva diez minutos como máximo, hasta el inicio si llega antes. D-10 requiere activar salas. D-13 conserva citas. D-16 mantiene la tarifa de la fecha de atención y sus centavos históricos. Las decisiones D-01 a D-18, sus responsables y propuestas permanecen en el registro B2 original. Todas requieren validación institucional.

| Persona operadora | Permiso efectivo frente al prototipo |
|---|---|
| Administración | Horario de centro y publicación requieren capacidad y rol administrativo vigentes. La capacidad administrativa sola no abre contenido clínico. |
| Recepción | Conserva agenda según capacidad, sin excepción al cupo ni configuración institucional. |
| Finanzas | Declaración, revisión y aplicaciones conservan controles del libro y separación de funciones. |
| Profesional | Lectura según asignación vigente y capacidad. Los cruces de otra organización no exponen su origen. |
| Paciente o visitante | El portal sigue sujeto a su vinculación. Coincidencia de documento no acredita derechos. |

## Evidencia y retorno

Se ejecutaron compilación y ensayo aislado con PostgreSQL y Chromium en dos centros. En scripts/verify-center-trial.mjs se prueban roles, intervalos, cierre, carrera por cupo, reintento con la misma clave, cambio de carga, expiración sin worker, traslado a destino lleno, dos salas disjuntas en una consulta de 90 minutos, precio cero y dos solicitudes para el mismo turno. La cita previa mantiene sus condiciones tras editar el servicio. La toma de sala y validación de cupo comparten transacción en PostgreSQL. Sin proveedor externo de calendario o pago.

La migración aditiva 13 añade horario y versión en CenterCatalog y código de sala con su centro solo si se asigna. Una clave foránea compuesta lo liga al centro del caso. La exclusión GiST impide superposición. El ensayo restaura pg_dump de la versión 12 en otra base, coteja 53 tablas y comprueba el saldo. El retorno al punto 12 pierde escrituras posteriores. Antes de desactivar esta versión se deben detener altas y conciliar citas nuevas. Un binario antiguo omitiría las reglas de este corte. Las bases y contenedores de ensayo son efímeros. El informe local no sirve de acreditación del respaldo externo.
