# Configurar un centro y aceptar una invitación

Quinta entrega del [issue #39](https://github.com/georgenton/fundacion-bienestar-emocional/issues/39), sobre `618a48e1ab813993c5aa98ece0a40c9c037ac35b`. Se mantiene una aplicación, una base compartida y el ensayo sintético de loopback de la PR #43. La ejecución ordinaria admite solo Fundación. La copia privada y staging permanecen fuera de este ensayo.

## Alta y responsable inicial

El propietario de la base desechable otorga el permiso técnico mediante `CenterProvisioner`. La migración y el seed ordinario dejan esa tabla vacía. La API exige el permiso, cuenta global activa, correo sintético y MFA comprobado en la sesión. La prueba lo concede a una identidad sintética específica. Un administrador local puede gestionar su equipo según sus capacidades y carece de permisos de escritura sobre la tabla de plataforma.

En el asistente, el operador autenticado elige el tipo, el identificador, la marca y si ejercerá como profesional. Confirma que asume la administración inicial. Una función SQL acotada vuelve a comprobar el permiso y crea centro activo de ensayo, configuración, ficha, membresía, roles iniciales y auditoría en una transacción. El identificador y la huella de la solicitud permiten retornar el resultado original al repetir el mismo envío. Un contenido distinto con el mismo identificador devuelve un conflicto. Un centro nuevo empieza sin casos, asignaciones, horarios ni tarifas.

Una consulta individual asigna Administración operativa y Profesional a la misma cuenta con MFA. Puede empezar sin equipo. La política existente conserva la separación entre quien registra y quien aprueba los movimientos que requieren otra persona. El asistente explica por qué esas operaciones quedan pendientes. Las funciones clínicas siguen condicionadas por las asignaciones y la supervisión existentes.

El responsable puede invitar a un colaborador durante el alta o gestionar el equipo local después. Si falla el buzón, el centro sigue disponible con su responsable. El asistente puede volver a enviar la misma solicitud sin duplicar la invitación. La pareja de centro y emisor delimita la clave del envío. El servidor conserva la huella del contenido y del token. Una clave de reintento reproduce el token mientras se mantenga el secreto de Better Auth, con separación de dominio en el HMAC. Después de rotar ese secreto, revoque las invitaciones pendientes que requieran reenvío y emita otras.

Los nombres y colores de Horizonte y de la consulta se guardan en PostgreSQL. La interfaz usa iniciales locales y reserva los logotipos originales para Fundación. La selección personal de Institucional, Concentración o Energía se conserva al cambiar de espacio. La entrada a la agenda resuelve el identificador dentro del directorio autenticado y las solicitudes de dominio usan el UUID del centro autorizado.

## Invitaciones

El mismo enlace admite crear una identidad nueva o usar una existente. En el ensayo, para usar una existente se exigen el control del buzón sintético mediante el token, una sesión activa para el correo de acceso destinatario y aceptación explícita tras mostrar centro y rol. Esta comprobación también funciona con `emailVerified=false` y mantiene ese atributo, las credenciales y los factores. Para un rol protegido, la sesión debe acreditar MFA antes de concederlo. El formulario ofrece inscripción mediante Better Auth y preserva el acceso que la sesión ya tenga autorizado en otro centro.

La ficha vinculada es la indicada explícitamente en una invitación de paciente o una ficha local nueva para la incorporación. La coincidencia de correo de contacto nunca enlaza fichas. La emisión sigue las capacidades locales, incluida la autorización separada de Finanzas, y su respuesta es la misma para direcciones con o sin cuenta. La lista de equipo e invitaciones muestra solo el ámbito local.

La aceptación vuelve a verificar el centro, la invitación, la cuenta, la capacidad vigente del emisor y los conflictos de ficha y membresía. PostgreSQL serializa el consumo de un mismo token y registra membresía, rol y auditoría juntos. Si se pierde la respuesta, el mismo destinatario conserva un resultado idempotente mientras su membresía siga activa. El rechazo de un token vencido, revocado o ajeno es genérico. Una membresía revocada no se reactiva mediante ese enlace.

El buzón escribe enlaces en un directorio privado del ensayo. Las capturas muestran usuarios de prueba con los correos de invitación ocultos. Los enlaces, contraseñas y material de MFA se dejan fuera de los artefactos.

## Controles añadidos durante la auditoría

- El asistente envía la aceptación explícita y la identidad de quien figura en la revisión. La API verifica el permiso de plataforma y exige que esa identidad coincida con la sesión actual. Si otra pestaña cambió de usuario, el alta se detiene antes de crear registros.
- La administración local no puede retirar la membresía ni desactivar la cuenta de su responsable inicial. El rechazo devuelve `CENTER_OWNER_TRANSFER_REQUIRED`. La función de revocación de PostgreSQL también impide retirar esa membresía. Una eventual intervención de plataforma sobre la identidad global se gestiona por separado.
- Un enlace a un centro fuera del directorio pide elegir otro espacio. Incluso con una sola opción disponible, la interfaz espera la elección. El equipo activo excluye cuentas desactivadas y omite la condición de paciente de quienes también colaboran.
- En el ensayo multicentro, cada invitación tiene su propio archivo privado. Dos centros pueden invitar al mismo correo sin sobrescribir los enlaces. Si falla la entrega, el reintento con la misma clave de solicitud recupera la invitación original. El buzón ordinario de Fundación conserva su nomenclatura previa.
- Un colaborador nuevo puede inscribir el segundo factor al iniciar sesión. El acceso sigue bloqueado hasta verificar el código. La interfaz mantiene los códigos de recuperación visibles hasta que la persona confirma que los guardó. El recorrido prueba que un código consumido no se puede volver a usar.
- El ensayo limita ambos arranques de la API a la interfaz local. La conciliación de la versión 8 incluye las 47 tablas históricas, centros, membresías y eventos globales de identidad. El ensayo crea un evento ficticio anterior al avance a la versión 9 para comprobar su conservación.

La migración 9 se ajustó mientras esta PR estaba abierta. Para reproducirla en una base desechable donde se aplicó el borrador inicial, parte de una restauración de la versión 8 o usa una base nueva. Las migraciones 7 y 8 permanecen intactas.

## Ensayo y recuperación

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
NEXT_PUBLIC_API_BASE_URL=http://localhost:3001 pnpm build
FBE_CENTER_EVIDENCE_DIR="$PWD/.local/centros-capturas" \
  node scripts/devops/verify-foundation-upgrade.mjs --trial
```

El guion utiliza un Docker local y un puerto PostgreSQL aleatorio de loopback. Retiene los ensayos y restauraciones 6→7 y 7→8. Aplica la 9 a una base en versión 8 y compara conteos y huellas de filas, autores y vínculos, el saldo neto y los hashes de adjuntos. Comprueba que no hay altas ni permisos implícitos en los datos migrados y que el rol de ejecución no puede conceder permisos de plataforma ni modificar la configuración directamente. Restaura la copia de la versión 8 y sus archivos en un destino aparte, y verifica de nuevo la historia y los datos.

Chromium usa la API y Next compilados, sesiones y MFA reales de prueba y un PostgreSQL sujeto a RLS. El guion cubre el alta con reintentos, la vinculación y activación, el retorno al borrador de Fundación y las regresiones de la PR #43. GitHub Actions guarda `foundation-upgrade-evidence` y `centros-sinteticos-capturas` para cada ejecución.

El retorno operativo exige recuperar juntos la imagen anterior, la base versión 8, los objetos privados de la misma captura y el material de recuperación. Las altas, invitaciones y vínculos posteriores a esa captura requieren conciliación antes de reabrir el servicio. La reversión de la imagen por sí sola deja el esquema nuevo en la base. La promoción a staging sigue siendo manual y requiere respaldo externo vigente, lectura de vuelta y restauración comprobada. [Procedimiento de staging](10_devops_y_despliegue.md) · [Recuperación operativa](15_operacion_y_recuperacion_staging.md)

## Entregas pendientes

- Transferir la responsabilidad inicial, operar los permisos de plataforma fuera del ensayo y habilitar reactivación con una política explícita.
- Incorporar verificación por un proveedor real, administración de marca con carga segura y exportación institucional integral.
- Mantener fuera de esta entrega el copiloto, la integración de IA, los planes y cobros SaaS y la promoción a OVH.
