# Copiloto del psicólogo por centro

Sexta entrega del [issue #39](https://github.com/georgenton/fundacion-bienestar-emocional/issues/39). Base `0e89345856806d7f03349b671a39f194f824d7bd`, que integra la PR #44 y la corrección `84a5e37fd01a457b39dbc39cef2c79f1caacd0f4`.

## Recorrido de cinco minutos

Después de compilar como se indica abajo, ejecute `node scripts/devops/verify-foundation-upgrade.mjs --trial --preview` en una terminal local. El ensayo imprime la dirección de la aplicación y la ubicación privada del archivo de credenciales sintéticas. Use dos perfiles de navegador independientes para Administración operativa (`operationsAdmin`) y Profesional (`professional`). Pulse Intro en la terminal al terminar para retirar el entorno desechable.

1. En la base de ensayo, entre a Fundación con el perfil sintético de Administración operativa y abra **Configuración → Copiloto del centro**. Habilite el simulador y sus cuatro tareas. Deje antecedentes apagados al principio.
2. Con la cuenta sintética profesional y MFA, abra **Mi jornada → Día siguiente → Preparar consulta → Copiloto** para la cita ficticia de las 10:00 de Ecuador. Seleccione apuntes o pase a la nota y seleccione «Refiere que retomó sus caminatas. Acuerdan traer el registro el martes.» Revise y, si procede, recorte el fragmento antes de pulsar una tarea.
3. Use **Ordenar**, abra **Ver origen**, edite la propuesta e insértela. **Deshacer inserción** la retira y conserva cambios posteriores fuera del texto insertado. Si se editó la inserción, el panel pide revisar esos cambios. Inserte de nuevo y pulse **Guardar borrador** en la nota.
4. Pruebe **Preparar** con sus propios apuntes, **Revisar** con una frase repetida o un encabezado vacío y **Pregunta libre** con «¿Qué acordaron?». Para probar el antecedente, habilítelo desde el perfil administrativo y elija explícitamente la nota original o la corrección de la adenda.
5. Cambie a Horizonte y avance al día siguiente para abrir la cita de las 12:00 de Ecuador. Su centro muestra «Desactivado por el centro». Vuelva a Fundación, avance de nuevo al día siguiente y reabra el borrador. En móvil, **Volver a la nota** cierra el panel y lleva el foco al editor. Escape dentro del panel devuelve el foco al botón de apertura.

## API, permisos y simulación

- La configuración por centro vive en PostgreSQL con RLS. Se crea al primer guardado de Administración operativa y las seis opciones empiezan apagadas. El rol SQL de ejecución carece de permiso para borrar la configuración. La API mantiene la barrera del ensayo de loopback. La configuración ordinaria y el entorno de producción dejan el copiloto apagado. La configuración concede únicamente acceso administrativo al simulador.
- El servidor resuelve sesión y MFA, membresía vigente, centro, cita confirmada, caso sintético abierto y asignación clínica de profesional tratante con escritura. Antecedentes requiere además lectura del expediente. El servidor selecciona la última nota validada de una atención anterior del mismo caso. Ofrece por separado el original y la adenda más reciente cuando existe, con una indicación de corrección. El expediente conserva el historial completo. Una adenda nueva invalida el resultado preparado desde la fuente anterior.
- El adaptador ejecuta reglas de texto en NestJS. **Preparar** cita acuerdos explícitos. **Ordenar** separa frases reconocibles conservando las palabras. **Revisar** localiza encabezados vacíos y frases idénticas. **Pregunta libre** cita acuerdos, declaraciones explícitas y frases que contienen un término entre comillas, o comunica que el dato no consta. La respuesta se limita al texto confirmado.
- Al incorporar una propuesta, la API valida una prueba temporal ligada a sesión, cuenta, centro, cita, asignación, fuente, tarea, configuración y versiones del borrador. El navegador verifica además la versión vigente y el límite de 8.000 caracteres. La verificación del servidor autoriza la acción del editor. El flujo habitual de guardado es el único que escribe la nota. Validar, añadir adenda y concluir siguen siendo acciones independientes.
- Fragmento, pregunta, resultado y deshacer viven en memoria durante la atención. La lectura de configuración no lleva contenido. Al cambiar cita, centro o sesión se abortan las solicitudes y se descartan las respuestas antiguas. La auditoría conserva la acción, la decisión y los identificadores técnicos del contexto. Las capturas usan frases preparadas de prueba.

## Controles verificados en la auditoría

- **Dos sesiones de administración.** Cada guardado incluye la versión que se abrió. El primer guardado parte de cero. Si alguien cambió la configuración, la API devuelve `409 COPILOT_SETTINGS_CHANGED`. Pulse «Recargar configuración del copiloto» y revise las opciones vigentes antes de editar. Así una pantalla anterior no puede reactivar un permiso retirado.
- **Antecedentes.** La misma asignación tratante vigente que autoriza la escritura debe permitir la lectura del expediente. Las asignaciones separadas con permisos parciales no se combinan. El panel indica el límite de 2.000 caracteres para revisar si la última frase de la fuente está completa.
- **Cambios durante la consulta.** Al borrar los apuntes elegidos se retira la propuesta que dependía de ellos. Si se guarda la nota mientras llega una autorización para insertar, prevalece la versión guardada. Al validar se cierra el panel. Cuando una edición deja dos pasajes idénticos reducidos a uno, «Conservar edición» evita que Deshacer elimine el texto restante.
- **Citas textuales.** Las pruebas cubren decimales, títulos abreviados y horas en español. Un encabezado vacío no cuenta como acuerdo. El simulador reconoce patrones acotados. El profesional debe contrastar cada propuesta con «Ver origen».

## Verificación y recuperación

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
NEXT_PUBLIC_API_BASE_URL=http://localhost:3001 pnpm build
FBE_CENTER_EVIDENCE_DIR="$PWD/.local/copiloto-capturas" node scripts/devops/verify-foundation-upgrade.mjs --trial
```

El ensayo comprueba que la web y la API tengan puertos locales distintos y libres antes de arrancarlas. Si alguno está ocupado, conserva el servicio ajeno. Abre una base PostgreSQL desechable, aplica las migraciones integradas en orden y prueba Next y Nest compilados con Chromium. El mismo guion cubre las entregas de aislamiento, alta e invitaciones. El CI guarda las capturas a 390 y 1440 px en `centros-sinteticos-capturas` y la conciliación en `foundation-upgrade-evidence`. El visor del prototipo resultó inaccesible durante esta entrega. Se comparan las variantes de escritorio y móvil con la jornada integrada, incluidos los temas, los logotipos y Atkinson Hyperlegible.

La migración 10 añade únicamente la configuración. La copia de la versión 9 incluye una fila ficticia en cada una de las tablas de responsable y permiso de alta. Se comparan las huellas de 52 tablas. El ensayo inserta una configuración temporal con el rol de ejecución, comprueba las seis opciones apagadas, la versión inicial y la ausencia de permisos de borrado y truncado, y revierte esa transacción. El ensayo compara la versión 9 antes y después, incluidas las huellas de filas, vínculos, saldos y adjuntos. También restaura el archivo de la versión 9 y sus adjuntos en un destino aparte. Un retorno operativo debe conciliar los guardados humanos posteriores a la toma de la copia. La promoción sigue siendo manual y exige el respaldo externo vigente, su lectura de vuelta y una restauración comprobada. [Procedimiento de staging](10_devops_y_despliegue.md) · [Recuperación operativa](15_operacion_y_recuperacion_staging.md)

## Decisiones institucionales

David y la institución deben evaluar el valor del flujo y decidir el alcance asistencial, las fuentes autorizadas, el consentimiento, la retención, el control de calidad y el proceso de revisión humana. Un proveedor real y su presupuesto requieren una decisión separada. Esta simulación usa únicamente datos ficticios y el cómputo local y de CI existente, con costo incremental de US$0.
