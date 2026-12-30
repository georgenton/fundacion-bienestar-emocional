# B4 · Primera integración clínica de ensayo

Diseño B4 v1.1 recibido y observado. Revisión v1.2 pendiente para A04-R1 y A06. La revisión de #57 aceptó la primera integración parcial sobre los servicios existentes y quince migraciones. Se integró después de #56. El constructor añade la migración 16 y queda para una revisión separada. El despliegue y la aceptación institucional tienen sus propios controles. Se mantienen las 40 capacidades, 105 filas con sus prioridades y D-01 a D-28. Los 41 estados del primer inventario y los 48 del diseño v1.1 se trazan en el expediente de la revisión.

## Cómo contrastar el alcance

Con la aplicación compilada y los datos sintéticos locales de la batería de navegador, ejecutar los recorridos siguientes sobre una base efímera.

- **J** · `scripts/verify-journey-browser.mjs`, jornada, cita, preparación, nota, teclado, validación, adenda y revocación de membresía.
- **E** · `scripts/verify-block3-browser.mjs`, expediente, práctica, supervisión y portal. Si se indica FBE_B4_EVIDENCE_DIR, escribe capturas sintéticas en ese directorio. La historia se comprueba a 1440, 390 y 320 píxeles CSS en cada tema.
- **C** · `scripts/verify-center-trial.mjs`, navegación con edición pendiente, asignaciones, descargas y separación de centros.
- **API** · `apps/api/src/clinical` y `packages/access-policy/src` son la autoridad de cada acción. Las pestañas guían el uso. Con el código del caso ausente o inválido se requiere una selección explícita. El expediente se desmonta cuando el servidor comunica la denegación. Se vuelve a comprobar el permiso al recuperar el foco. No hay notificaciones de retirada en tiempo real.

| ID | Alcance comprobable | Límite del corte |
| --- | --- | --- |
| UI-201 | J, E · cita elegida, reanudación y preparación autorizada | Margen de acceso pendiente |
| UI-202 | J, E, C · texto libre, nota con plantilla, versión, borrador, relectura y conflicto | D-30 y aceptación de apartados pendientes |
| UI-203 | E · pasante envía a revisión y deja de editar. La devolución habilita la edición | Cobertura visual parcial |
| UI-204 | E · filtro de supervisión por caso, devolución con motivo o validación sobre la versión visible | Bandeja transversal pendiente |
| UI-205 | J, E · validación interna, original de solo lectura | Firma certificada pendiente |
| UI-206 | J, E · adenda vinculada por motivo y texto. La respuesta perdida exige consulta | Sin reenvío automático ni nueva clave de servidor |
| UI-207 | J, E · cierre con pendientes y registro posterior | Criterio institucional abierto |
| UI-208 | E, C · historia autorizada, estado, pendientes, adendas y revisiones | Consentimientos y archivos en secciones separadas |
| UI-209 | E y C · [C07 en borrador](39_plantillas_de_notas.md), versiones, edición, vista previa, publicación y lectura histórica | D-30 y aprobación por especialidad pendientes |
| UI-210 | E · versión aceptada y publicada, texto de prueba | Redacción y vigencia pendientes |
| UI-211 | E · aceptación del paciente y evidencia existente del equipo | Medios institucionales pendientes |
| UI-212 | E · confirmación de retirada, conservación del historial, denegación al pasante | Alcance institucional pendiente |
| UI-213 | E, C · documento privado, revisión, publicación de una versión y descarga autorizada | PDF y revocación pendientes |
| UI-214 | Fuera del corte | Vista con identificadores ocultos pendiente de autorización y diseño seguro |

## Decisiones propuestas a la institución

| ID | Pregunta abierta y regla conservada |
| --- | --- |
| D-29 | Revisar vigencia y vencimiento cuando se publica otro texto. La evidencia aceptada se conserva con su versión y puede retirarse. |
| D-30 | Determinar responsables de revisión y publicación de plantillas. Se conserva la versión asociada a cada nota. |
| D-31 | Acordar el procedimiento tras una retirada. Actualmente la asignación de pasante exige práctica, supervisor y aceptación de INTERN_PARTICIPATION sin retirar para leer, escribir y enviar. Se reevalúa en el servidor. El supervisor conserva su propia evaluación de permisos. |
| D-32 | Decidir formatos, tamaños y revocación. Sigue vigente texto UTF-8 .txt de hasta 16 KiB y compartición por versión. |
| D-33 | Definir finalidad y destinatarios antes de ocultar identificadores. El acceso sigue dependiendo del permiso al caso y al archivo. |
| D-34 | Definir plazos de documentación tras el cierre. La atención admite pendientes y el registro posterior conserva su fecha. |
| D-35 | Revisar el margen de entrada a la videollamada. Se distingue de la apertura de atención, el bloqueo temporal y el plazo de pago. |
| D-36 | Propuesta de B4 v1.1 sobre vinculación y retirada de cuentas y fichas. Responsable institucional pendiente. |

## Recuperación de edición

Los borradores permanecen en memoria del editor vinculado al centro, autor y recurso. Se confirma el descarte. Guardar y salir requiere escritura y lectura correctas. Tras una confirmación seguida de fallo de consulta se reintenta la lectura. La creación de nota reutiliza su draftId y la edición exige la versión conocida. Ante un conflicto se mantiene la edición para contrastarla. Ante una respuesta incierta de adenda se consulta el historial y se impide reenviar automáticamente. Ante denegación prevalece retirar el contenido del área clínica.

Los resultados del prototipo son evidencia de diseño. La revisión de paridad incluye los hallazgos A01–A05, la revisión focal A04-R1 y A06 pendiente de diseño v1.2 y una revisión clínica institucional independiente.
