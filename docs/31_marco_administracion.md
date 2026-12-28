# Administración · Primer corte B1

Refs #39 · L02 · T07/T08. La PR #49 se integró por merge en `9ac331b8a33f81c5b097c0f0c8d3d6272086845d`, con segundo padre `add7a5eb14f57ecd9eee9a5c645124fb06e9cf45`. T07 conserva el dictamen de la reauditoría de ese segundo padre. Esta entrega parte del merge y requiere su propia auditoría. Sin cambios de base ni de permisos.

## Recorrido de inspección

Ejecute el [ensayo local aislado](30_catalogo_publico.md#recorrido-de-cinco-minutos) con la cuenta sintética administrativa. En Módulos, abra Clínica, entre a Servicios y busque una prestación. Pruebe el botón de contraer y vuelva a expandir. Centro de trabajo enumera solo membresías habilitadas. Cambie el tema, inicie una edición, cambie el precio y trate de ir a Casos y a otro centro. Cancele ambas salidas. El editor conserva el precio. Al guardar, espere la relectura antes de cambiar de módulo. En móvil, Menú muestra los grupos y sus pendientes. Una ficha publicada ofrece la vista pública en una pestaña independiente sin cambiar de rol.

El control de Configuración mantiene el acceso directo previo. Las etiquetas Agenda, Personas y Equipo conservan sus contratos de navegación. El profesional y el paciente siguen entrando por las vistas propias. Configuración de centro, reautenticación, revocación y controles clínicos conservan los límites de la sesión. No hay selector de rol ficticio. Las capacidades se toman de la sesión y se comprueban en servidor. El personal que configura agenda conserva su permiso anterior con las restricciones de publicación, cupos y precios individuales. Los elementos pendientes indican el paquete y carecen de acción.

## Diseño y trazabilidad

Inventario B1 v1.1 de Claude Design · SHA-256 `e3af5e2d242245717efe44d38ed83e08343fe89b69e0c0c092d7b0abeeaba094`. Se contrastaron los tokens, la estructura de grupos, el prototipo editable y la marca local. El HTML depende del visor de diseño. Las pruebas usan la aplicación compilada. La vista de 320/390 px deja accesos directos y el resto en el menú. Los visores son emulados. El cotejo independiente y la aprobación institucional están pendientes. Se conserva el detalle anterior en la [tabla de la PR #49](30_catalogo_publico.md#cotejo-b1-por-pantalla).

| UI-ID | Capacidad o lote | Producto y límite |
| --- | --- | --- |
| UI-001, UI-001-X1 | S06, E01 | AdminShell y Workspace. Cinco grupos, entradas FBE por permiso, marca/monograma, estado de suscripción pendiente. Mi jornada y el portal conservan sus marcos especializados. |
| UI-002 | S06 | Selector de membresía real y temas. El cambio de rol del prototipo se excluye por autorización. |
| UI-003, UI-003-E1, UI-003-E2, UI-003-E3 | C01, P02 | Directorio, filtro, estado de oferta y edición existente. El servidor sigue decidiendo el alcance por rol. Faltan estados de carga y lectura por validar. |
| UI-004, UI-004-X1, UI-004-E1, UI-004-E2, UI-004-E3, UI-004-E4 | C01, C02, P02 | Editor único, modalidad, habilitación y tarifa. Conserva aviso del cupo. Pendientes resumen de validación y cotejo de estados fuera de línea. |
| UI-005, UI-006 | C01 | Edición con guarda y retiro explícito. Pendiente el diálogo de baja. |
| UI-007, UI-007-E1, UI-008, UI-009 | C09, E01 | Alta de centro, publicación y equipo existentes. Fichas administrativas completas y representación pendientes en corte dependiente. |
| UI-010, UI-011, UI-012, UI-012-E1, UI-014 | P01–P03 | Portal, servicio, profesional y precio efectivo parciales. Ver el catálogo solo abre la proyección publicada. |
| UI-013 | P04 | Fecha y hora públicas aún pendientes de B2. |
| UI-015, UI-016 | Transversales | Avisos del editor y rótulos con paquete. Pendientes varios estados globales. |
| UI-017 | S06 | Se conserva la salida nativa auditada. Guardar y continuar se separa para cubrir lectura fallida, centro y cancelación en el mismo contrato. |

## Evidencia

`pnpm build` y `node scripts/devops/verify-foundation-upgrade.mjs --trial` con PostgreSQL, Chromium y dos centros ficticios. El primer ensayo detectó el nombre duplicado del centro en la barra y el menú. Se dejó el monograma para centros sin logo. La repetición validó alta de centro, membresías, MFA, precios, asistencia, reintento sin duplicados y las protecciones F49-UI-01 y F49-UI-02. El control de CI conserva sus recorridos anteriores y añade capturas B1 en el artefacto de centros. Las máscaras cubren la cuenta y el selector.

Control de integración, promoción sintética, aceptación de los cuarenta recorridos y autorización operativa son decisiones distintas. Ensayo local y CI exclusivamente. Ningún proveedor contratado y ninguna promoción por esta rama. El control operativo de copia, lectura y recuperación externa sigue siendo necesario antes de promover.
