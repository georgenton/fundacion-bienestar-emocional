# Cierre de verificación del staging sintético

Fecha: 30 de noviembre de 2026, Ecuador (UTC−5). Encargo: [prompts/09](../prompts/09_cierre_verificacion_y_preparacion_piloto.md). Todo lo descrito usa identidades ficticias, dinero simulado y el entorno exclusivamente sintético. Nada de esto abre atención real, cobros reales ni producción.

## 1. Versión promovida y operación (FBE-017)

Al comenzar, `main` estaba en `618644abe0a17d3c54229b10a810c425f7c6dfbb` ([PR #30](https://github.com/georgenton/fundacion-bienestar-emocional/pull/30)) y Coolify seguía ejecutando `ea39fc84…`: **las correcciones auditadas no estaban desplegadas.**

| Paso | Evidencia |
|---|---|
| CI de la candidata | [46072913240](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/46072913240): `verify-block-1`, `docker-verify` y `publish-images` aprobados. |
| Manifiesto | Artefacto `15234715014`, ZIP con SHA-256 igual al informado por GitHub. Copia en [releases/618644a….json](releases/618644abe0a17d3c54229b10a810c425f7c6dfbb.json). |
| Handoff | [46462864813](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/46462864813) aprobado; `handoff_only_not_deployed`; mismos tres digests. |
| Compatibilidad | Sin cambios en `database/` entre `ea39fc8` y `618644a`: mismas seis migraciones. |
| Capacidad previa | 39,59 GB libres (62 % usado), 10,7 M inodos libres, 5,96 GB de RAM disponible, 6 CPU. Muy por encima del umbral propuesto de 6 GiB. |
| Respaldo previo | `fbe-staging-20261130T163438Z-fsQMqjev`, 65 766 bytes, SHA-256 `c39d8f18d681528f4811e8d62c89fd2462eef9f10985dfc683146e40afd211fc`, lectura verificada en 4 s. |
| Promoción | Bloqueos de respaldo y despachador tomados; tres variables de imagen actualizadas en el recurso propio de Coolify; despliegue a las **11:35 de Ecuador**. |
| Resultado | API, web y migrador con los tres digests del manifiesto y etiqueta de revisión `618644a`. API y web `healthy`, migrador con salida 0, «No pending migrations», 6/6 migraciones finalizadas. Tras la promoción, 38,46 GB libres. |
| Selectores operativos | Bajo el bloqueo se actualizaron `active-release.json` y los tres nombres de contenedor del respaldo y del despachador. La configuración anterior se conserva para el retorno. |

Durante el cambio el despachador difirió dos ciclos con `release_change` (salida 75), como está diseñado. Desde las 16:40 UTC volvió a ejecutarse sobre el contenedor promovido.

**Separación y almacenamiento.** El runtime de PostgreSQL sigue sin `CREATE` en el esquema, sin membresía ni `SET ROLE` al migrador, sin `TRUNCATE` de auditoría y sin borrar notas ni modificar su autoría; se comprobó sobre la copia restaurada (§3). El volumen privado de adjuntos se conservó. `SYNTHETIC_DATA_ONLY=true` y el seed automático siguen deshabilitados; la salud pública devuelve `syntheticDataOnly: true`.

**Avisos tras la entrega.** El monitor del host registró `fbe_monitor=healthy` en cada ciclo, de 16:30 a 16:50 UTC, con 0 fallos y sin incidente. La sonda externa del Worker conserva su Cron de 5 minutos y su KV, y registró la ranura de las 16:50 UTC con 0 fallos, sin incidente y con la bandeja vacía. Web 200 con el rótulo de pruebas, salud de API 200 y casos sin sesión 401.

## 2. Correcciones auditadas verificadas en staging

Se ejecutó [`staging-close-verification.mjs`](../scripts/devops/staging-close-verification.mjs) dentro de la API promovida mediante [`staging-api-exec.sh`](../scripts/devops/staging-api-exec.sh), que exige el SHA del manifiesto activo y la API sana. Duración: 16:42:57–17:00:16 UTC. Resultado: **20 comprobaciones aprobadas.** Las 10 cuentas temporales se desactivaron y sus sesiones se eliminaron al terminar; no se reinicializó la base ni se borró historial.

**Recordatorios, con el timer real de staging.** Preferencia activada y desactivada antes del despacho. A las 16:44:06 UTC el timer omitió el trabajo (`SKIPPED`). Al reactivar la preferencia, el mismo trabajo volvió a `READY` conservando la hora del intento anterior. A las 16:46:06 UTC el timer lo entregó. Alternar de nuevo la preferencia y esperar otro ciclo dejó **un trabajo y una entrega**. La bandeja propia lo lista; la ajena no.

**Video.** Con la consulta realmente en curso (inicio 16:55 UTC):

| Caso | Resultado |
|---|---|
| Asistencia registrada durante la consulta | Paciente y profesional vuelven a entrar (201) con el mismo enlace. Confirmar cierre externo mientras sigue vigente: 409. Paciente ajeno: 404. |
| Inasistencia | Paciente 404; tarea externa pendiente para el profesional. |
| Cancelación | Paciente 404; tarea externa pendiente; el profesional la declara cerrada después. Retirada local, tarea y confirmación quedan registradas por separado. |
| Reprogramación | Cita anterior 404 con tarea externa; la nueva cita no tiene enlace (404) hasta que el profesional registra uno nuevo (201). |
| Retiro de permisos | Profesional con asignación revocada: 404, sin presentarlo como cierre en el proveedor. Paciente con participación retirada: 404. No existe ruta HTTP para revocar una asignación de caso; la revocación se aplicó en la base con el rol de runtime, igual que en la regresión. |
| Horario agotado | Cita de 5 minutos: al terminar, el paciente recibe 404 y la tarea externa queda pendiente. |

**Auditoría financiera.** Lectura permitida a Finanzas y denegada a la administración operativa (`FINANCE_OVERVIEW`, `FinancialOverview`, sin identificador, `ALLOWED` y `DENIED`). Comando de verificación sin capacidad: 403, evento `DENIED` con el `requestId` y sin registro de comando. Declaración de un paciente sobre una obligación ajena: 404, evento `DENIED`, ningún recibo creado. Ningún evento contiene importes, referencias, motivos, narrativa ni enlaces. Los 109 eventos generados por las cuentas de la ejecución tampoco contienen enlaces, referencias, textos de documentos ni contraseñas.

## 3. Restauración aislada de una copia operativa (FBE-018)

Es la primera restauración de una **copia operativa real** de este staging: la producen el servicio y el timer de respaldo, con la clave de custodia de recuperación y la configuración capturada por el propio ciclo. Las restauraciones anteriores ([docs/17](17_evidencia_bloque_3.md), [docs/19](19_evidencia_bloque_4.md)) usaron objetos de ensayo con fixtures cifrados con una clave desechable.

**Selección previa de la copia.** Para que contuviera todas las entidades pedidas se generaron antes datos sintéticos autorizados: la verificación del §2 y el recorrido del §4. Después, el servicio de respaldo produjo `fbe/staging/fbe-staging-20261130T170604Z-VA1H3PFi.gpg`: captura a las **17:06:04 UTC**, 95 984 bytes, SHA-256 `64c6d37d8a8cc34fe4ad879db5106b7fc92e34f5f6608cf5743c3381cef27221`, lectura verificada en 4 s.

**Procedimiento.** [`staging-restore-operational.sh`](../scripts/devops/staging-restore-operational.sh), desde el Mac:

1. En OVH, [`staging-r2-fetch.sh`](../scripts/devops/staging-r2-fetch.sh) pide una sesión nueva al emisor limitado al prefijo y transmite solo el cifrado. El Mac comprueba el SHA-256.
2. Descifra con la clave OpenPGP de custodia del Mac (`65E0CE2D55209364BBC583E56EF80F24C6D7DC5B`). La frase pasa del llavero de inicio de sesión a `gpg` sin imprimirse. No se sustituyó ninguna clave.
3. `extract-staging-backup.py` valida el paquete en un directorio vacío y privado: dump, roles, configuración de API y migración, manifiesto y 6 adjuntos con su hash.
4. PostgreSQL 18.7 desechable en una red Docker `--internal`, con el alias DNS del servidor original, para que la configuración recuperada funcione sin editarla. Primero roles y después `pg_restore --single-transaction --exit-on-error --role=fbe_migrate`.
5. Se comprueban los adjuntos contra la base y los privilegios efectivos del runtime.
6. La API de la misma entrega (`618644a`, por digest) arranca con la configuración recuperada en la red interna, sin despachador. Solo en esta copia se reactivaron tres cuentas sintéticas y se les puso una contraseña nueva para probar el acceso.
7. Al terminar se eliminaron contenedores, red, volumen y el material descifrado; también el cifrado descargado.

| Comprobación | Resultado |
|---|---|
| Integridad | 6/6 migraciones, 0 fallidas; 86 claves foráneas validadas, 0 sin validar; 6 referencias de archivo con hash y tamaño coincidentes. |
| Contenido | 52 personas, 11 casos y 13 citas. Consentimientos con historial y una retirada. 3 notas validadas, 2 adendas y 1 aporte de pasante validado por su supervisor. 3 documentos compartidos. 4 obligaciones, 4 recibos y 4 aplicaciones; 1 devolución simulada; 1 beca aprobada; 1 liquidación simulada; 2 comprobantes. 4 trabajos de recordatorio y 4 entregas. 9 reuniones registradas. 1 solicitud de información entregada. 266 eventos de auditoría. 0 personas o casos no sintéticos. |
| Privilegios | Runtime sin `CREATE`, sin pertenencia ni `SET ROLE` al migrador, sin atributos privilegiados, sin `TRUNCATE` de auditoría, sin borrar notas ni cambiar su autoría. |
| Salidas | HTTPS externo bloqueado desde la API restaurada; despachador no iniciado. |
| Video | Los 9 enlaces se descifran con la configuración recuperada y su SHA-256 coincide con el digest guardado. El participante obtiene el enlace por la API (201, digest coincidente); otra persona recibe 404. No se abrió ninguna reunión. |
| Caso del recorrido | Asistencia `ATTENDED`, precio 4 000, aplicado 2 500, beca 500 y saldo 1 000 por la API. Nota validada con adenda del mismo autor, aporte de pasante validado por el supervisor de su práctica, borrador pendiente conservado, atención concluida, liquidación simulada de 1 750 y recordatorio entregado. |
| Acceso propio y ajeno | Comprobante y documento con hash coincidente para la paciente; otra paciente recibe 404 en documento, comprobante y caso; sin sesión, 401. |

**Tiempos observados.** La descarga y verificación del cifrado tardó 7 s. La restauración SQL, menos de 1 s, completada 9 s después de empezar. La comprobación funcional terminó **39 s después del inicio**, a las 17:08:39 UTC. La copia tenía **155 s de antigüedad** en ese momento. Son tiempos de una base de unos cientos de KB con la imagen ya en caché; no prometen capacidad futura. Los objetivos de **RPO 24 h y RTO 8 h** de [docs/05](05_privacidad_y_operacion.md) siguen siendo **propuestas sin aceptar**.

Durante el ensayo apareció y se corrigió un defecto del guion: no creaba el directorio de destino del extractor y descargaba la imagen para la arquitectura del Mac en lugar de `linux/amd64`. Las dos correcciones están en esta entrega.

La copia restaurada corresponde a `618644a`. La corrección del §8 no cambia esquema, respaldo ni restauración, así que este ensayo no se repite para ella.

## 4. Recorrido integral para FBE-020

[`staging-fbe020-walkthrough.mjs`](../scripts/devops/staging-fbe020-walkthrough.mjs) se ejecutó por HTTPS en staging entre 17:00:16 y 17:05:11 UTC. Pasaron **12 de 12 pasos**. Caso `677b6fc5-4f3d-4dc8-9280-8ba643141f2c`. Las 8 cuentas temporales se desactivaron al terminar.

1. Recepción registra a una persona sin cuenta y abre un caso online.
2. La invitación sale por el buzón sintético; la activación conserva persona y caso, y reutilizar el enlace da 400.
3. La paciente acepta la atención y la participación de pasante; los textos son de prueba.
4. Cita confirmada para las 12:05 de Ecuador.
5. Precio 4 000. La declaración no cambia el saldo hasta que Finanzas la verifica. Aplicado 2 500, beca 500, saldo 1 000.
6. Enlace de video: la paciente 201, otra paciente 404. No se abrió ninguna reunión.
7. Asistencia y reingreso 201. Nota validada; sobrescribirla da 409; adenda creada.
8. Aporte de pasante: no puede validarlo ella misma (404); lo valida el supervisor.
9. Documento: 404 antes de compartirlo, 200 después y sin caché; otra paciente 404.
10. Atención concluida con un borrador pendiente visible y sin validación automática.
11. Liquidación simulada de 1 750; comprobante con bytes coincidentes; otra paciente 404.
12. Caso ajeno: otra paciente, recepción y Finanzas reciben 404 en el expediente clínico.

La guía para observarlo en la interfaz y la matriz de salida están en [docs/22](22_matriz_salida_piloto.md).

## 5. Ejercicios operativos (FBE-019)

Ejecutados en la misma verificación del §2, con identidades ficticias. Guiones y responsables por función en [docs/23](23_guiones_video_y_operacion.md).

| Ejercicio | Resultado observado |
|---|---|
| Pago duplicado | Referencia repetida: 409 `PAYMENT_REFERENCE_EXISTS`. Segunda aplicación del mismo recibo: 409. Saldo intacto en 1 500. |
| Pago mal aplicado | Un recibo de otra persona aplicado por error dejó la obligación en 2 500. Devolución preparada, aprobada y ejecutada en simulación: saldo de vuelta a 4 000, aplicación original conservada. El recibo devuelto no puede reasignarse (409); el cobro correcto requiere un recibo nuevo. |
| Cuenta comprometida | Tras desactivar la cuenta, la sesión abierta recibe 401 y la desactivación queda en auditoría. **Hallazgo:** un nuevo inicio de sesión con la contraseña correcta obtenía HTTP 200 y una sesión del proveedor que la API de dominio rechazaba (401), pero que podía usar las rutas propias de autenticación. Se corrige en esta entrega (§8). Reinvitar a una persona con cuenta existente: 409, sin vía alternativa silenciosa. |
| Caída de video | El reingreso se mantiene tras registrar asistencia. La alternativa es reprogramar con enlace nuevo, como en la tabla del §2. La reconexión real depende del ensayo con el proveedor. |
| Solicitud de información | Solicitud ajena: 404. Recepción no puede gestionarla: 404. Entregar antes de revisar: 409. Identidad verificada, terceros revisados, versión 2 seleccionada y entregada. El paciente la descarga (200, sin caché); la versión 1 no compartida, otro paciente y recepción reciben 404. |

## 6. Presupuesto de R2

Lectura del 30 de noviembre a las 11:34 de Ecuador, período del 1 al 30 de noviembre, agregado de la cuenta: 124,97 mil operaciones A, 16,63 mil operaciones B, 769,15 MB almacenados y **US$0,00** facturables («No billable usage incurred yet»). Está muy por debajo de las cuotas gratuitas de R2 Standard. Un panel en US$0 no garantiza gratuidad permanente.

La fecha de control del emisor, `FBE_R2_BUDGET_REVIEW_UNTIL`, sigue en `2026-12-01T00:00:00Z`. Codex intentó renovarla una semana y el entorno lo bloqueó como control de supervisión: **la renovación es de Jorge**, después de su propia revisión. Sin renovarla, el emisor rechaza sesiones que venzan después de esa hora, es decir, desde las **23:30 UTC (18:30 de Ecuador)**; el respaldo de las 19:00 de Ecuador fallaría de forma segura, con estado `failed` y las copias anteriores intactas.

## 7. Retorno y detención

**Volver a la versión anterior compatible.** La anterior inmediata a la versión final es `618644a` ([manifiesto](releases/618644abe0a17d3c54229b10a810c425f7c6dfbb.json)); antes estaba `ea39fc84…`. Las tres usan el mismo esquema de seis migraciones. Bajo el bloqueo `/var/lib/fbe-staging-backup/cycle.lock`, restaurar en Coolify las tres variables de imagen con los digests del manifiesto elegido, por ejemplo [releases/ea39fc8….json](releases/ea39fc84a81c5eec4e2dcad8335eee983ba6d741.json), desplegar solo `fbe-staging-app`, verificar digests, salud y migrador, y devolver `/etc/fbe-staging-backup/active-release.json` y los nombres de contenedor en `backup.env`. Las copias de la configuración anterior quedaron en el mismo directorio. No se revierte la base ni se borran volúmenes.

**Detener el entorno sin tocar otros proyectos.**

```bash
sudo systemctl disable --now fbe-staging-reminders.timer fbe-staging-backup.timer fbe-staging-monitor@host.timer
# y en Coolify, detener únicamente el recurso fbe-staging-app (y fbe-staging-postgres si corresponde)
```

Para la sonda externa, retirar solo el Cron Trigger del Worker `fbe-staging-public-monitor` y conservar su KV.

## 8. Corrección: una cuenta desactivada no obtiene sesión nueva

**Prioridad:** P2. **Ubicación:** `apps/api/src/auth/auth.ts`, configuración de Better Auth.

**Reproducción (staging, `618644a`).** Se desactiva una cuenta con `POST /api/accounts/:id/disable`; su sesión abierta recibe 401. Después se inicia sesión con la contraseña correcta.

**Resultado observado.** HTTP 200 y una sesión nueva del proveedor. La API de dominio la rechaza (401), pero las rutas propias de Better Auth no pasan por ese guard. Con esa sesión, quien tiene la contraseña, y en el personal también el segundo factor, podría cambiar la contraseña, gestionar factores o sesiones mientras la cuenta está contenida. La respuesta 200 también confirmaba que la contraseña era correcta.

**Corrección.** Un hook de creación de sesión, ejecutado antes de guardarla, consulta la cuenta de dominio. Si existe y no está `ACTIVE`, aplica la misma regla que el guard de dominio y responde exactamente como una contraseña incorrecta: 401 `INVALID_EMAIL_OR_PASSWORD`. La garantía MFA por sesión no cambia. El hook vive en `auth.ts` y no en `mfa-session-security.ts`, cuyas pruebas unitarias se ejecutan sin base de datos. No hay migración ni dependencias nuevas.

**Verificación.** `access.integration.spec.ts` comprueba ahora, tras desactivar, que la contraseña correcta y una incorrecta reciben la misma respuesta 401, sin cookie y sin crear ninguna sesión, y que al reactivar se puede iniciar sesión de nuevo. Localmente, sobre PostgreSQL 18.7 desechable con Node 24.22.3 y pnpm 10.34.9: lint y TypeScript aprobados, 15/15 unitarias y 36/36 integraciones. El CI de la [PR #31](https://github.com/georgenton/fundacion-bienestar-emocional/pull/31) repitió 15/15 y 36/36.

### Promoción de la corrección

| Paso | Evidencia |
|---|---|
| Integración | PR #31 fusionada en `340b839020342e3b673fac4931250af376a6555f`. |
| CI de `main` | [46471253862](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/46471253862): `verify-block-1`, `docker-verify` y `publish-images` aprobados. Manifiesto en [releases/340b839….json](releases/340b839020342e3b673fac4931250af376a6555f.json). |
| Handoff | [46472742837](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/46472742837): mismos tres digests, `handoff_only_not_deployed`. |
| Antes del cambio | 38,46 GB libres. Respaldo `fbe-staging-20261130T172354Z-lLy2bz6C` verificado en 4 s. La comprobación [`staging-disabled-signin-check.mjs`](../scripts/devops/staging-disabled-signin-check.mjs) **falló como se esperaba** sobre `618644a`: contraseña correcta 200, incorrecta 401. |
| Promoción | Mismo procedimiento del §1, a las **12:24 de Ecuador**. API, web y migrador con los digests del manifiesto y la revisión `340b839`. API y web `healthy`, migrador con salida 0, 6/6 migraciones. Selectores de respaldo y despachador actualizados bajo el bloqueo; configuración de `618644a` conservada para el retorno. 37,34 GB libres después. |
| Después del cambio | La misma comprobación **aprobada**: sesión abierta 401; contraseña correcta e incorrecta 401 con el mismo código, sin cookies y sin sesiones. Las cuentas con estado activo y MFA siguen iniciando sesión. Respaldo `fbe-staging-20261130T172546Z-mQiE2Hji` verificado con los selectores nuevos (99 521 bytes, SHA-256 `40900ba5f14c14304aeb0e9051bce0ace0198752aa2d664e8d0cd63a4af4156f`). Monitor del host sano, web 200, salud 200 y casos sin sesión 401. |

**Versión desplegada al cerrar:** `340b839020342e3b673fac4931250af376a6555f`. Incluye las correcciones auditadas verificadas en el §2. La diferencia con `618644a` se limita al hook de sesión, documentación y guiones. Sobre esta versión se volvió a ejecutar el recorrido integral del §4 (ver §9). El retorno compatible es `618644a` (o `ea39fc8`), con el procedimiento del §7 y el mismo esquema.

## 9. Recorrido integral sobre la versión final

El recorrido del §4 se repitió sin cambios sobre `340b839`, entre 17:26:02 y 17:35:11 UTC: **12 de 12 pasos** aprobados, caso `832ee6f0-a9b7-4ef8-8429-50f5c597e625`, 8 cuentas temporales desactivadas al terminar. El despachador volvió a ejecutarse sobre el contenedor final desde las 17:26 UTC. Así, la versión desplegada al cerrar tiene evidencia propia de registro, invitación, consentimiento, cita, pago parcial, beca, acceso a la consulta, asistencia, nota, adenda, aporte supervisado, documento, conclusión con pendientes, liquidación simulada y denegación del caso ajeno.
