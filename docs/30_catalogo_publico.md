# Primera entrega de servicios y catálogo público

Refs #39 · PR [#49](https://github.com/georgenton/fundacion-bienestar-emocional/pull/49) · L02 (T07 y T08), datos ficticios. Rama `codex/39-paridad-servicios-catalogo` sobre [e0195c366bd5449ec6f7b3d8c901ee9b9530741f](https://github.com/georgenton/fundacion-bienestar-emocional/commit/e0195c366bd5449ec6f7b3d8c901ee9b9530741f). Base con PR #45. PR #46 independiente. [Implementación y pruebas B1](https://github.com/georgenton/fundacion-bienestar-emocional/commit/4e09e234d8663789182678384f7dbe6e1adf4151). C01 identifica la corrección del editor y las demás filas conservan su revisión de origen. El cuerpo de la PR identifica la cabecera de auditoría, que añade la trazabilidad documental. Antes de reproducir, compare `git rev-parse HEAD` con esa cabecera y compruebe `git status --porcelain`.

## Evidencia, recorridos y diseño

La [matriz de 40 recorridos](paridad-40.csv) conserva una fila por ID, el orden y las 36 columnas históricas de la revisión del 26 de diciembre y la organización del 28. Las 14 columnas finales distinguen el resultado FBE. En la vista pública el ID sustituye al enlace privado de Notion, los responsables se identifican por función y las rutas de referencia omiten dominio y parámetros. Para cotejar en Notion, abra el control de paridad y busque la misma clave, por ejemplo C01. La columna SHA identifica la implementación, el SHA de auditoría y sus comprobaciones se fijan en la PR.

| ID | Referencia de la interfaz | Evidencia de esta entrega | Diferencia por evaluar |
| --- | --- | --- | --- |
| C01 | Alta, búsqueda, edición, descripción, duración, profesional, precio y visibilidad | Alta y edición atómicas, búsqueda por nombre, retiro y conservación del historial | La baja lógica es decisión de FBE. La referencia dejó sin ejecutar el borrado. El precio individual vigente se conserva por vínculo y el importe acordado por cita. Falta historial consultable de cada excepción. |
| C02 | Límite sin restricción, por día, semana o mes | Administración configura el período y la cantidad de 1 a 20. La base exige ambos o ninguno y rechaza valores inválidos. | Este límite solo se guarda. La aplicación al reservar exige definir zona, estados y reprogramaciones y ensayar concurrencia en L03. |
| C09 | Identidad y configuración de centro | Marca existente, enlace y publicación por centro | Faltan representante, contacto de privacidad y configuración completa de la ficha. |
| P01 | Portada por centro | Marca y ruta compartible por identificador, sin datos personales en el enlace | Dominio propio, contacto, horarios, idiomas y derechos pendientes. |
| P02 | Listado, descripción ampliable, minutos y USD | Lectura pública, retirada y tarifa fijada en agenda interna | Pendiente la reserva desde el portal anónimo. |
| P03 | Profesionales tras el servicio | Preselección única y selección por teclado, nombre local activo, precio, regreso y estado vacío | La elección vive en la pestaña. Falta disponibilidad y continuación a reserva. |

La auditoría del 26 de diciembre observó 30 capacidades en la interfaz y seis en parte. Otras cuatro quedaron sin ejecutar. Los 19 servicios y sus tarifas corresponden a la referencia. Las sesiones ficticias de esta entrega tienen otros valores. Las seis filas de esta vertical quedan como implementación parcial. Las otras 34 conservan su estado histórico a la espera de nueva evaluación. Aceptaciones institucionales acreditadas en este lote: cero.

U01, U22, U23 y V01 se ejercitan parcialmente. La precedencia de precios y la persistencia del límite se ensayan por separado. Queda pendiente aplicar el límite en concurrencia. Tampoco se habilitan horarios o reserva pública P04–P07, gestión de equipo E01 ni reglas de cobro F03. La prueba financiera reproduce el efecto posterior de una reserva interna sobre el libro. Queda pendiente la auditoría independiente del SHA.

### Contraste con la entrega B1 de Claude Design

Se consultaron la especificación del 28 de diciembre, el inventario UI-001 a UI-017, los tokens, los archivos de marca y la fuente editable. La consulta autorizada de la referencia se limitó al listado y el formulario nuevo vacío. Se contrastaron encabezados, orden de columnas, paginación, precio por sesión, duración, descripción de 500 caracteres, profesional, visibilidad y cuatro períodos. Se canceló el formulario. Las reglas de guardado, la precedencia y la retirada conservan su carácter de decisiones implementadas en FBE.

- UI-003 a UI-005. Listado filtrable, duración por botones y campo de minutos para conservar servicios anteriores, edición de precios por profesional, contador, límites y confirmación al descartar. Se decidió publicación explícita y privada al inicio. Se mantienen los controles internos de agenda y las tarifas programadas.
- UI-010 a UI-012 y UI-014. Marca y activos FBE del repositorio. Catálogo, descripción, selección de profesional y precio efectivo. Con una opción, la selección es automática. La carga, ausencia, vacío y reintento forman parte de UI-015. La salida del editor y el cambio de centro se detallan en UI-017 de la tabla inferior.
- El paquete B1 es un prototipo. La interfaz administrativa conserva la navegación de Configuración existente. Siguen pendientes el marco lateral completo, UI-007 a UI-009, teléfono y horario autorizados, el diseño de confirmación de retiro, la aceptación institucional y el cotejo visual independiente. El paso de agenda está fuera del corte. Se evita presentar horas, reservas o cupos operativos sin un servidor que los ejecute.

## Corrección tras la auditoría de la PR #49

La revisión independiente de ChatGPT del 28 de diciembre solicitó corregir dos pérdidas de borrador en [la versión auditada](https://github.com/georgenton/fundacion-bienestar-emocional/commit/a08a2a91f6e68e561b1e6124734ff45bb8eeccfd). Se conservaron esa historia, las migraciones, las políticas, la API y el contrato de clave de alta. El SHA de implementación de la corrección figura en C01 y la cabecera para nueva auditoría figura en la PR.

| Hallazgo | Reproducción con Chromium en la versión auditada | Cambio y regresión de navegador |
| --- | --- | --- |
| F49-UI-01 | Se retuvo la respuesta 201 de A tras comprobar la escritura mediante otra lectura de la API. Regresar permitió editar B. Al liberar A, B tomó el nombre de A y perdió el indicador de cambios. | Regresar queda deshabilitado desde el envío hasta que termina la relectura. La protección de Workspace bloquea módulo, selector y cierre mientras se muestra el aviso de guardado. La lista y el alta quedan fuera de alcance hasta terminar. El ensayo retiene por separado POST y GET y prueba ambas respuestas lentas y ambos errores. Después se comprueba el regreso limpio, otro servicio y un alta vacía. |
| F49-UI-02 | Cambiar a Casos o al segundo centro y volver dejó el valor persistido. Chromium registró cero confirmaciones en ambos casos. | Se registra la protección de navegación compartida. Ante cambios, cancelar conserva nombre, precio, excepción, equipo y cupo en el centro. Aceptar descarta. Se prueban Regresar, Casos, centro y cierre de sesión. La recarga de la pestaña usa el aviso nativo mientras hay edición o envío. Al desmontar se retiran las protecciones. |
| F49-VIS-01 | La evidencia de escritorio exhibía cortes dentro de encabezados, importe y acción. | Se permite partir los nombres largos y se conservan juntos precio, duración y acción. Se comprueban las líneas y el ancho de celda a 1440, 390 y 320 px. En móvil la cabecera permanece fuera de la vista y se usa el reflujo por filas. |

Para reproducir, ejecute el ensayo de dos centros de esta guía con la carpeta de evidencia. La ruta automatizada inicia la sesión de Administración con MFA en Chromium. La respuesta retenida del servidor corresponde a una petición real. Un 503 simulado en el envío evita la escritura y otro en la lectura posterior llega después de confirmar la escritura. El segundo escenario exige releer antes de anunciar éxito. El fallo mantiene el mismo editor, sus datos y la posibilidad de volver a intentar. La prueba de alta mantiene la misma clave al perder la respuesta y comprueba una sola fila tras el conflicto. Las operaciones de agenda, precios históricos y permisos usan la API y PostgreSQL reales, locales y sintéticos.

## Cotejo B1 por pantalla

Fuente de Claude Design del 28 de diciembre de 2026. El archivo original y su manifiesto se entregan a la persona auditora en el paquete privado. La tabla se basa en `B1_especificacion.md`, `B1_inventario_UI.csv`, los tokens, la marca y el prototipo editable. El estado describe la parte implementada y revisada en esta PR. El contraste visual independiente y la aceptación institucional siguen pendientes.

| UI-ID | Ruta o componente | Implementación comprobable o reutilizada | Diferencia pendiente |
| --- | --- | --- | --- |
| UI-001 | `Workspace` → Configuración | Parcial. Navegación existente por rol | Marco lateral, barra y agrupación B1 |
| UI-002 | `Workspace` → Centro de trabajo | Parcial. Selector de centros con membresía vigente | Selector de rol de demostración y presentación B1 |
| UI-003 | `ServiceDirectory` | Parcial. Filtro, filas, paginación, precio, duración y Editar | Acciones de baja y estados específicos de B1 |
| UI-004 | `CatalogPane` → Nuevo servicio | Parcial. Nombre, descripción, precios, equipo, duración, modalidad y cupo | Publicación explícita, barra fija y detalle de validaciones. El cupo aún permite excedentes |
| UI-005 | `CatalogPane` → Editar | Parcial. Relectura, error, reintento y protección de cambios | La confirmación se muestra dentro del editor. Falta regreso automático con resaltado |
| UI-006 | `CatalogPane` → Visibilidad | Parcial. Ocultar o deshabilitar conserva la historia | Diálogo y eliminación sin uso propuestos por diseño, sin equivalencia confirmada |
| UI-007 | `SetupForm` y Configuración | Parcial. Identidad previa y publicación | Ficha completa del centro, dominio y contacto |
| UI-008 | Configuración → Representante | Pendiente | Ficha y validación de facultades |
| UI-009 | `CenterTeam` y `TeamMember` | Parcial. Equipo existente y elegibilidad por servicio | Directorio B1 completo, especialidades y estados de invitación |
| UI-010 | `/servicios/[slug]` | Parcial. Marca del centro y acceso compartible | Dominio, contacto, horario y perfil completo |
| UI-011 | `DirectoryView` → Servicios | Parcial. Descripción ampliable, duración, precio y modalidades | Secuencia completa de reserva y panel institucional |
| UI-012 | `DirectoryView` → Profesionales | Parcial. Precio efectivo, selección única, regreso | Ficha profesional y salto a disponibilidad |
| UI-013 | Paso Fecha y hora | Pendiente en B2 | Sin exposición de huecos ni continuación pública P04–P07 |
| UI-014 | `/servicios/[slug]` móvil | Parcial. Vistas de Chromium a 390 y 320 px | Comparación visual por paso y dispositivo físico |
| UI-015 | `SubmitForm`, editor y portal | Parcial. Vacío, error, guardado, reintento y ausencia | Sesión vencida, desconexión y estados globales B1 |
| UI-016 | `Workspace` → Módulos | Pendiente de cotejo | Marcadores de lotes posteriores y su navegación lateral |
| UI-017 | `Workspace.navigate` y `CatalogPane` | Parcial. Confirmación nativa para permanecer o descartar. Espera durante envío y relectura | Diálogo B1 de tres acciones con «Guardar y continuar» y cotejo de foco |

## Recorrido de cinco minutos

Desde una copia de la rama, con el Docker local, Node y pnpm fijados y los puertos 3000/3001 libres, prepare el ensayo aislado según [la guía de dos centros](27_aislamiento_de_centros.md).

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
NEXT_PUBLIC_API_BASE_URL=http://localhost:3001 pnpm build
node scripts/devops/verify-foundation-upgrade.mjs --trial --preview
```

1. Abra la URL local indicada por el ensayo. Use Administración operativa sintética de Fundación (`operationsAdmin`) y MFA. La terminal privada indica el archivo temporal con los accesos del ensayo. Complete el segundo factor según el procedimiento local de [demostración](../README.md). Use otra ventana privada para la consulta pública.
2. En **Configuración → Servicios → Catálogo del centro**, publique el catálogo y abra el enlace. Compruebe el estado vacío. El enlace usa solo la ruta `/servicios/fundacion`.
3. Pulse **+ Nuevo servicio** y cree «Consulta de ensayo» con descripción ficticia, 60 minutos, modalidad presencial y precio de USD 32,50. Habilite dos profesionales de ensayo. Active el precio individual de un profesional y asigne USD 26,25. El otro hereda la base. Pruebe dos citas semanales como configuración. Marque la visibilidad pública y guarde.
4. Recargue, busque «ensayo», pulse Editar y confirme que reaparecen el período y la cantidad. Compruebe la descripción y ambos importes en el editor. Desde la ventana privada abra la descripción, consulte los precios, elija un profesional y vuelva a servicios.
5. Retire la visibilidad del servicio y recargue la ventana privada. Regrese a la lista y retire el catálogo del centro. La URL pasa de lista vacía a catálogo no disponible. Pulse Intro en la terminal para cerrar el ensayo.

## Qué puede comprobar el auditor

La API de gestión conserva la sesión, MFA y `agenda:configure`. Administración operativa decide la publicación del centro y del servicio y los precios individuales. Recepción conserva la configuración de la agenda interna. El servidor revalida los permisos al guardar dentro de la misma transacción de agenda. Los precios se expresan en centavos USD. La agenda toma la última tarifa base vigente al inicio de la cita. El catálogo usa la versión vigente al consultar. La excepción individual prima sobre la base, incluido cero. La agenda guarda duración, nombre e importe al retener y los conserva al reprogramar. Retirar la visibilidad deja la operación interna activa. Deshabilitar impide nuevas reservas sin borrar la cita.

- `POST /api/agenda/catalog/services` guarda definición, precio, equipo y exposición en la misma transacción. Un profesional inválido revierte todo. La clave de alta única por centro rechaza la repetición tras una respuesta perdida. La UI recarga por `GET /api/agenda/catalog` y permite confirmar el registro existente.
- `POST /api/agenda/catalog/publication` publica o retira el centro. La lectura `GET /api/public/catalog/:slug` usa la lista de centros permitidos, el ámbito RLS y una instantánea de lectura. Mientras falte publicación o el centro esté inhabilitado se devuelve el mismo 404 que para un centro inexistente. Sin opciones activas se devuelve una lista vacía. Se exponen la marca, campos públicos del servicio, modalidades y nombres y precios profesionales. Se omiten identificadores de cuenta, casos, correos, fichas, agendas internas y movimientos.
- [Pruebas del catálogo](../scripts/verify-catalog.mjs) y [ensayo de dos centros](../scripts/verify-center-trial.mjs). El servidor rechaza rol insuficiente, datos de otro centro, importe no entero, profesional inelegible y sesión revocada. La prueba de pérdida de respuesta usa una escritura real y corta la respuesta en Chromium. El resto del recorrido de publicación usa la API real. Se ensayan la agenda, conflictos de otro centro, aplicación parcial, comprobantes, revocación y el trabajador con rol restringido.
- En una base local desechable se ejecutaron `pnpm check`, `pnpm demo:verify`, los tres recorridos de bloques, portal móvil y jornada en un clon de ensayo aislado con PostgreSQL. La prueba económica depende de que el alta original conserve el nombre del servicio. Se verificaron la activación desde el buzón local y la simulación del enlace de video. Los servicios externos siguen sin acreditación.

Para reproducir las diez capturas sintéticas del catálogo use la aplicación compilada y esta orden. El CI las incluye en el artefacto de centros junto con el informe de actualización. Abra los artefactos del SHA auditado en la ejecución indicada en la PR.

```sh
FBE_CENTER_EVIDENCE_DIR="$PWD/.local/catalogo-capturas" node scripts/devops/verify-foundation-upgrade.mjs --trial
```

En local se usaron Node 24.22.3, pnpm 10.34.9, PostgreSQL 18.7 y el Chromium fijado por Playwright. Editor de escritorio y móvil, catálogo de 1440, 390 y 320 px, selección de profesional, teclado, identidad local y tipografía. En CI manda el resultado del SHA de cabecera. Entorno adicional local con puertos de ensayo libres mediante `FBE_TRIAL_WEB_ORIGIN` y `FBE_TRIAL_API_ORIGIN` y la misma URL de API en el build de Next.

## Datos, operaciones y retorno

La migración 11 es aditiva. `CenterCatalog` tiene ámbito RLS y queda vacío. Las definiciones se mantienen privadas y los precios por profesional inicialmente heredan la base. Las claves de habilitación heredan el centro del servicio y la comprobación previa del profesional. El rol de aplicación exige la política adicional. Se verificó el paso 10 a 11, la repetición y la restauración del archivo 10 en otra base desechable. Se conciliaron huellas y conteos de 52 tablas anteriores, adjuntos, libro, saldos y procesamiento. El ensayo conserva aparte la comprobación de Copilot. Las citas históricas mantienen sus condiciones. El retorno ensayado recupera el punto anterior a la actualización. Las escrituras nuevas requieren conciliación antes de volver al código antiguo, que desconoce los precios por profesional. En una incidencia retire la publicación y suspenda las escrituras antes de decidir la recuperación. Nunca ejecute un seed contra staging.

Alcance local y CI con recursos existentes y USD 0 de gasto adicional. Sin promoción ni cambios en proveedores. En la consulta de R2, el panel exigió sesión. El último valor documentado sigue siendo histórico. Verificar el respaldo vigente, lectura externa independiente, restauración funcional y presupuesto antes de promover. Correo transaccional de usuarios, sandbox de cobros, decisiones institucionales y autorización de uso real siguen pendientes.

### Diagnóstico de repetición local

La primera copia temporal dejó el buzón de activación en la raíz. Se repitió con los directorios de API y adjuntos privados del ensayo de CI. La prueba de liquidación detectó la pérdida del nombre en la respuesta de alta del servicio. Se recuperó el contrato anterior. En la verificación local de Jornada, el control de tipografía consultó el reloj antes de que apareciera. Volvió a pasar en el grupo completo con captura y sin alterar sus aserciones. Revisar este paso si se repite en CI.

### Salida de datos y siguiente entrega

S04/T23. Se revisó el material de referencia y la ficha de salida. Falta una exportación totalmente sintética autorizada del proveedor y la confirmación de qué rol puede obtenerla. El formato, alcance de adjuntos y registro de auditoría requieren esa evidencia. Mapa preliminar para comparar con la muestra y conciliar dos ensayos aislados.

| Origen por confirmar | Destino candidato | Comprobación |
| --- | --- | --- |
| Centro, personas y vínculos | Centro, ficha local, membresía, participantes | Clave del origen más centro. No unir por correo. Identificar representantes y pagadores. |
| Servicios, profesionales, horas, citas | Servicio, profesional habilitado, horario y cita | Zona, fechas, estado, modalidad e importe histórico. Resolver autores antes de importar. |
| Formularios, consentimientos, notas y adendas | Plantilla, versión, registro, encuentro y corrección | Verificar autor, fecha, finalidad y revocación. Dejar discrepancias pendientes. |
| Obligaciones, abonos y devoluciones | Libro de aplicación y reverso | Conciliar centavos, moneda y saldos netos por centro. |
| Archivos, adjuntos e historial | Objetos privados y auditoría | Tamaño, huella, autoría, alcance, descarga y referencias huérfanas. |

Para la auditoría independiente revise especialmente la exposición anónima, el límite de permisos de Recepción y la precedencia del precio. La siguiente entrega de agenda deberá acordar el período y los estados que consumen cupo antes de ensayar dos reservas simultáneas. Mantener el diseño editable y la muestra de salida en paralelo.
