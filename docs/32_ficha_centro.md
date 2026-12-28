# Información del centro, representante y profesionales

Refs #39 · L02 · T07 y T08 · Corte B1-2 dependiente de [#50](https://github.com/georgenton/fundacion-bienestar-emocional/pull/50) en `bce7431cc99f041ed818c7179a1f8d92bb432e57`. El dictamen de #49 cubre el editor anterior. Esta entrega requiere auditoría propia.

| UI | Cuenta y recorrido | Contrato y brecha |
| --- | --- | --- |
| UI-007, UI-007-E1 · C09 y P01 | Administración → Clínica → Centro. Editar nombre, especialidad, zona, dirección y correo ficticio. Guardar, volver y comprobar el valor. | Lectura y escritura de agenda/catalog/profile por membresía. Se ofrecen marca existente e iniciales. Faltan archivo arbitrario, cambio de dominio/slug y mapa. Se mantiene el enlace para evitar romper reservas anteriores. La oferta se inicia cerrada. Sin ficha se conserva la versión mínima de #49. La publicación de información adicional requiere los campos de la ficha. |
| UI-008 · C09 | Administración → Representante. Seleccionar identificación de ensayo de 10 o 13 cifras, completar nombre y correo sintéticos y guardar. | Sección privada con su propio contrato de escritura. Correo bloqueado tras el alta también en servidor. Verificación de facultades y contacto institucional pendientes. Nunca concede representación clínica. |
| UI-009 · E01 | Profesionales. Filtrar por nombre, desplegar la persona y contrastar su servicio con Configuración. | Usa membresías y roles vigentes, fecha de alta en centro y enlaces de servicio habilitados. El directorio se limita al personal activo. Invitaciones y revocaciones conservan sus controles en Equipo. |
| UI-010 y UI-014 · P01 | Publicar el catálogo y abrir el perfil público en incógnito. Revisar qué se muestra con el control de contacto apagado y encendido. | Proyección explícita, incluso si el objeto recibido contiene otras claves. Solo correo del centro, teléfono principal y WhatsApp bajo autorización explícita. RUC, razón social, teléfono interno y representante quedan fuera de la respuesta pública. |

## Integridad y recuperación

La migración 12 amplía CenterCatalog con dos fichas JSON opcionales y un contador de revisión. El centro se resuelve en el servidor. La misma fila con RLS representa la publicación. Una revisión obsoleta se rechaza. Guardar contacta la API y relee antes de indicar éxito. Los campos fiscales, personales y de contacto son para ensayo sintético. Prefijo 000 y longitud por tipo, correos example.test y números ficticios. La zona de prueba es Ecuador continental. Se preservan la marca de sesión y los identificadores de membresía.

En el ensayo PostgreSQL 18 se comprobó 11 → 12, conciliación y restauración de 11 en otra base; se mantienen el libro, los archivos y el ensayo 10 → 11. Para retornar suspender escrituras, conservar el estado nuevo y conciliar manualmente antes de usar el punto anterior. Una versión anterior desconoce las fichas y puede mostrar el encabezado anterior. Retirar el portal durante esa decisión.

## Verificación

Ejecute [la prueba de dos centros](30_catalogo_publico.md#recorrido-de-cinco-minutos) en una copia desechable. Para capturar toda la evidencia use la variante `--trial` sin vista previa. La API valida datos ficticios, denegación a recepción, aislamiento de la misma cuenta, revisión obsoleta, correo bloqueado y el conjunto exacto de claves públicas. El editor se ensaya con marca y datos de prueba y produce cuatro capturas en 1440/390/320. No se acepta uso real. Los datos locales se destruyen al terminar. No se promueve esta entrega ni se contrata infraestructura.
