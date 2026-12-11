# ADR 0006 — Identidad global, fichas por centro y membresías

**Estado.** Adoptado para la transición sintética de la Fundación en el [issue #39](https://github.com/georgenton/fundacion-bienestar-emocional/issues/39). El alta de centros y el aislamiento completo se entregan después.

La transición histórica se conserva aquí. La octava migración, el ámbito de las peticiones y el ensayo de Horizonte se describen en el [documento de aislamiento](../27_aislamiento_de_centros.md).

## Decisión

Se mantienen una aplicación, una base PostgreSQL, Better Auth/MFA y el worker. `AuthUser` conserva credenciales y sesiones. `UserAccount` conserva el identificador de cuenta, el estado global y las referencias históricas de autoría. Los roles son definiciones del catálogo y sus asignaciones adquieren ámbito de centro.

`CenterMembership` vincula una cuenta con su ficha `Person` en un centro. Tiene clave `(centerId, accountId)` y una ficha solo puede tener una membresía en su centro. La clave foránea `(centerId, personId)` exige que la ficha pertenezca al mismo centro. El correo de contacto sigue siendo un atributo de la ficha. La migración toma el vínculo histórico existente, sin asociar personas por correo. El modelo admite vínculos distintos de una cuenta en centros distintos cuando se autorice el segundo centro.

`AccountRole` conserva cuenta, rol e intervalo de vigencia. Su clave incluye ahora `centerId` y la asignación exige una membresía del mismo centro. `SessionGuard` y el worker de casos resuelven `ActorContext.centerId`, `personId`, roles y capacidades desde la membresía activa. El estado global y la verificación MFA por sesión conservan su autoridad. La lectura clínica sigue exigiendo el alcance vigente del caso, con independencia de las capacidades operativas.

Revocar la membresía conserva las asignaciones históricas y deja vigente la identidad global. La siguiente solicitud y el worker vuelven a comprobar la membresía. Desactivar `UserAccount` conserva el comportamiento global y la invalidación de sesiones. Las operaciones de alta, revocación y reactivación por administradores de centros requieren el trabajo posterior de autorización.

## Transición

`UserAccount.personId` permanece como vínculo histórico de la Fundación. Algunas operaciones antiguas lo usan para presentación, invitaciones y disponibilidad. Un trigger crea la membresía correspondiente al insertar una cuenta, en la misma transacción que sus roles. Durante el puente PostgreSQL exige que ambos vínculos coincidan. Con el aislamiento completo, la ficha deberá resolverse desde el centro en todas las operaciones y el puente podrá retirarse.

El único centro activo posible es Fundación. El middleware admite `X-FBE-Center` con su UUID y usa Fundación cuando el encabezado está ausente. Otro valor recibe `403 CENTER_NOT_AVAILABLE` incluso en autenticación y activación de invitaciones. Restricciones de PostgreSQL cierran la activación y la escritura de raíces para un segundo centro. La estructura prepara la transición. La activación espera a que todos los dominios demuestren su aislamiento.

El [ensayo y mapa de dominios](../26_base_centros_y_migracion.md) describen la conciliación, el retorno y las restricciones pendientes.
