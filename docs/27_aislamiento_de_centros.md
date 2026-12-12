# Aislamiento de centros y cambio de espacio de trabajo

Cuarta entrega del [issue #39](https://github.com/georgenton/fundacion-bienestar-emocional/issues/39), sobre `ebf46df5d5dc8bf343055bcf933667fb10e6add2`. El segundo centro funciona en el ensayo sintético de loopback con PostgreSQL desechable. En la configuración ordinaria, el servidor solo admite Fundación.

La quinta entrega incorpora el alta y la vinculación verificada dentro de esa misma barrera. [Configuración y vinculación](28_configuracion_y_vinculacion.md)

## Límites de autorización

- Better Auth conserva una sesión y MFA globales. El servidor consulta el directorio de membresías activas y resuelve la ficha, roles y capacidades del centro seleccionado en cada petición. Una sola opción abre directamente. Varias opciones requieren seleccionar un centro. La API usa `X-FBE-Center` como solicitud de ámbito.
- Las consultas de dominio usan transacciones Prisma con un ámbito PostgreSQL local a la transacción. RLS filtra raíces por centro y descendientes por su padre obligatorio. Las claves compuestas y los triggers verifican enlaces con otras ramas de propiedad. Las políticas del caso, el expediente y Finanzas siguen determinando la acción que puede realizar cada actor dentro del centro.
- Una ficha nueva se vincula por membresía. El campo legado `UserAccount.personId` se conserva para la historia de Fundación y sus escritores de transición. La activación nueva crea identidad y membresía local juntas, incluso si Fundación no participa. Una invitación con un correo que ya pertenece a una identidad global se rechaza al activar y requiere una vinculación verificada en una entrega posterior.
- El directorio global de membresías se consulta por la cuenta autenticada. Los módulos resuelven nombres de presentación seleccionando la ficha local. La revocación local preserva identidad, MFA y los permisos de otro centro. La contención global de una identidad compartida corresponde a operación de plataforma. El endpoint histórico de desactivación sigue disponible para cuentas exclusivas y registra un evento de identidad global, además de la traza operativa del centro.
- Los perfiles con permisos administrativos en un centro solo reciben datos de ese centro. El conflicto de agenda de un profesional compartido devuelve un indicador de ocupación. Los procesos asíncronos derivan el centro de la cita o del trabajo y comprueban permisos vigentes antes de entregar.

La barrera del ensayo exige un centro marcado para pruebas por el propietario de PostgreSQL, `FBE_CENTER_TRIAL=true`, orígenes HTTP y conexión SQL locales, modo sintético y un rol PostgreSQL sujeto a RLS. El propietario de la base sigue siendo autoridad de migración y recuperación. RLS protege las consultas de la aplicación que usan el ámbito resuelto por el servidor. La credencial de ejecución pertenece exclusivamente a los procesos de aplicación y worker.

## Matriz de auditoría

| Módulo | Control | Prueba positiva | Denegación | Pendiente |
| --- | --- | --- | --- | --- |
| Sesión y personas | Membresía vigente y ficha local | Mismo login con MFA y roles distintos. Dos fichas comparten correo de contacto y tienen IDs separados. | Una cuenta exclusiva de Fundación no entra en Horizonte. Una solicitud sin centro se rechaza si hay dos disponibles. | Emisión de invitaciones que vinculen una identidad existente con prueba explícita de control. |
| Agenda | Tarifas, horas y solicitudes locales. Exclusión global por profesional. | Ambas agendas reservan y reproducen su resultado con la misma clave. | Doble reserva devuelve solo conflicto. Se rechazan servicio ajeno y modificación de cita ajena. | Revisar el control de concurrencia para carga multicentro antes de abrir altas. |
| Expediente y prácticas | Propiedad por caso o práctica y autorización por asignación | Borrador por centro, consulta del expediente y regresiones de adendas, consentimientos y supervisión. | Expediente, exportación y archivo de otro centro no disponibles. Administración sin asignación clínica no lee el expediente. | Exportación institucional integral por centro sigue pendiente. |
| Archivos y video | Objeto privado tras resolver el registro autorizado. Video ligado a cita. | Los dos centros suben y descargan bytes distintos. Los recorridos previos interceptan el video. | IDs de documentos ajenos devuelven denegación. | Proveedor real y decisión de antelación. |
| Economía | RLS antes de agregación, claves y referencias por centro, enlaces comprobados en base | Misma referencia y clave en dos centros con movimientos distintos, aplicación y saldos netos. | PostgreSQL rechaza una aplicación entre centros. Los listados no devuelven obligaciones o recibos ajenos. | Mantener intactos los controles de aprobación al incorporar altas de centros. |
| Procesos y auditoría | Membresía y elegibilidad revalidadas en el worker. Eventos de centro y de identidad separados. | El respaldo de ensayo conserva los eventos y el worker entrega una vez en la base migrada. | Al revocar Horizonte, el trabajo en cola se omite y Fundación sigue disponible. La desactivación global bloquea ambos. | Integración de herramientas de operación técnica con permisos acotados. |
| Interfaz | Estado montado por sesión y centro. Solicitudes con ámbito fijo y cancelación al salir. | Dos pestañas, borradores independientes y recuperación del texto al volver. | Guardado fallido conserva el texto y el centro. La denegación de membresía retira el espacio. | Validar la experiencia con los profesionales de la institución. |

## Comprobaciones añadidas en la auditoría de la PR #43

- La API del ensayo escucha en la interfaz local. Un segundo centro, incluso deshabilitado, exige un rol sujeto al aislamiento por filas (RLS). El arranque comprueba las políticas esperadas de las 38 tablas de dominio y de membresías. Los recorridos de dos centros verifican el comportamiento de las reglas con registros reales de prueba.
- El worker omite el recordatorio si caduca el rol de paciente aunque la membresía siga activa. El índice único de video mantiene una sala por cita. El rechazo de un enlace ya registrado devuelve el mismo conflicto en ambos centros. El ensayo usa enlaces ficticios y nunca visita al proveedor.
- El archivo de recuperación tiene un límite conjunto de 96 KiB de adjuntos sintéticos. Documentos y comprobantes se escriben bajo el mismo bloqueo. Una función de PostgreSQL comunica únicamente si cabe el archivo. El ensayo llena el cupo entre dos centros y prueba el rechazo de un byte adicional por ambas vías.
- «Expediente» pide resolver la edición pendiente antes de cambiar de centro, caso o sección. Un fallo de guardado conserva el texto. Varias ediciones simultáneas se resuelven por separado. Si un perfil requiere inscribir MFA, el usuario puede elegir otra membresía habilitada sin adquirir acceso al perfil protegido.
- Si se pierde la respuesta al declarar un pago, al volver al centro y repetir los mismos datos en la misma sesión de la pestaña se reutiliza la clave de solicitud. La huella y la clave se mantienen en memoria. Recargar la página o cerrar la sesión termina esa protección del cliente.

La migración 8 se revisó durante el desarrollo de la PR antes de su integración. Los ensayos desechables que usaron la versión inicial de esa migración deben recrearse desde una base limpia o desde la copia anterior a la 8. La migración 7 conserva su SQL original.

## Ensayo y retorno

Con Node y pnpm fijados por el repositorio, Docker local y puertos locales disponibles:

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
NEXT_PUBLIC_API_BASE_URL=http://localhost:3001 pnpm build
node scripts/devops/verify-foundation-upgrade.mjs --trial
```

El guion conserva la verificación 6→7 y prueba 7→8 con datos ya migrados. Reconcilia huellas de filas, autorías, saldo neto y hashes de adjuntos. El escenario negativo de la octava comprueba que una referencia histórica huérfana deja intacto el esquema 7. El escenario de dos centros usa una base nueva con un rol distinto del migrador. CI adjunta `foundation-upgrade-evidence` y `centros-sinteticos-capturas`. `FBE_CENTER_EVIDENCE_DIR` permite guardar localmente las capturas.

El retorno restaura una copia previa en un destino aislado. Volver a la séptima exige restaurar juntos base, archivos y material de recuperación, y conciliar las escrituras posteriores a la captura. Una aplicación antigua tampoco puede asumir que todas las identidades nuevas guardan su ficha en el campo legado. La restauración operativa en OVH queda sujeta a copia externa vigente, lectura de vuelta y restauración comprobada con el procedimiento de staging. [Runbook de staging](10_devops_y_despliegue.md) · [Recuperación operativa](15_operacion_y_recuperacion_staging.md)
