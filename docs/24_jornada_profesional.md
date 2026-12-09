# Jornada profesional de la Fundación

Primera entrega del [issue #39](https://github.com/georgenton/fundacion-bienestar-emocional/issues/39). El recorrido usa las sesiones de personal con MFA y una base PostgreSQL con citas, personas, consentimientos y notas exclusivamente sintéticos.

## Recorrido

1. Ingrese como profesional. **Mi jornada** abre el día de Ecuador continental y destaca la primera cita confirmada que todavía corresponde atender. Los controles de fecha permiten volver a citas anteriores.
2. Seleccione **Preparar consulta**. La cabecera muestra la cita y el caso. **Ver nota anterior** muestra la última nota validada de una atención anterior del mismo caso que la API devolvió con esa sesión.
3. Abra **Nota de la sesión**. El texto sigue en memoria al alternar las pestañas o elegir Institucional, Concentración o Energía. Guardar vincula el borrador con la cita y con el expediente. Si la atención aún debe abrirse, el servidor aplica el requisito vigente de consentimiento.
4. Vuelva a la jornada. Con una edición pendiente puede **Guardar y salir**, **Seguir escribiendo** o **Descartar cambios**. El mismo control se aplica al navegar a otro módulo y al cerrar sesión. Salir de la página desde el navegador usa el aviso nativo. Los apuntes de preparación son temporales y la interfaz avisa antes de eliminarlos.
5. Reabra **Continuar borrador**. El editor recupera la versión persistida. Puede concluir la atención conservando documentación pendiente. Tras validar una nota, se corrige mediante una adenda con motivo y texto añadidos.

## Datos y diseño

| Parte | Comportamiento |
| --- | --- |
| Jornada | `GET /api/agenda/appointments/journey` resuelve el profesional desde la sesión y exige la asignación activa de agenda. Devuelve un nombre de presentación de la persona sintética cuando hay un participante activo inequívoco, el código del caso y la cita. El indicador de borrador exige además alcance clínico activo y autoría propia. |
| Preparación | La API clínica comprueba el caso y el alcance antes de devolver notas o consentimiento. El panel utiliza exclusivamente una nota validada anterior. Abrir el panel es una lectura. |
| Nota | Usa el expediente y su control de versión para editar. La primera escritura puede reintentarse con el mismo identificador de borrador. El servidor lo vincula a atención, autor y asignación después de los controles de acceso. |
| Marca | Se incorporan el logotipo completo y el colibrí del [prototipo aprobado](https://claude.ai/artifact/55RwyrtAKPywj2eAekAdVN). El colibrí se usa en la navegación compacta y sobre placa clara en la barra móvil oscura. El proyecto original y su runtime permanecen fuera del repositorio. |
| Tipografía | Atkinson Hyperlegible Next para interfaz y Atkinson Hyperlegible Mono para las horas. Ambas se sirven desde la aplicación y se acompañan de sus licencias SIL OFL. |
| Apariencia | Se conserva localmente la preferencia de tema por cuenta en el navegador. Las notas, los apuntes y los datos de citas solo viven en memoria mientras se edita. Los borradores guardados se leen del expediente. |

## Verificación reproducible

Use una base sintética desechable, credenciales locales de prueba y las versiones fijadas por el repositorio. `pnpm db:seed` reinicia los datos del destino de pruebas.

1. Ejecute `pnpm install --frozen-lockfile`, `pnpm db:migrate`, `pnpm check` y `pnpm demo:verify`. La suite de integración usa el origen habitual `http://localhost:3000`.
2. Arranque la web y la API con el entorno sintético de pruebas. Genere el fixture con `ALLOW_SYNTHETIC_SEED=true pnpm db:seed` y use `pnpm exec playwright install --only-shell chromium`.
3. Ejecute `node scripts/verify-journey-browser.mjs`. Para exportar imágenes, indique un directorio local con `FBE_JOURNEY_EVIDENCE_DIR`. El recorrido genera cita anterior, próxima cita en el mismo caso y otra cita en un caso distinto.
4. En GitHub Actions, el trabajo `verify-block-1` ejecuta este recorrido junto con los Chromium de los bloques 2, 3 y 4. El artefacto `jornada-sintetica-capturas` contiene solo PNG del recorrido. Los logs del navegador y las credenciales de prueba se mantienen en el entorno de ejecución.

El guion verifica tema y marca mediante las imágenes decodificadas y las tipografías cargadas, el foco por teclado, la nota en una ventana móvil, las tres salidas del diálogo, persistencia y reapertura por cita, denegación de un profesional ajeno, cierre con pendiente y adenda.

Las siguientes entregas cubren el portal móvil y el pago declarado, después el aislamiento entre centros, el alta y el copiloto. El margen de entrada de 15 minutos y las reglas de cierre del día siguen pendientes de decisión institucional. Esta entrega se verifica en desarrollo sintético y por PR. La promoción a OVH sigue el procedimiento de respaldo y restauración del proyecto.
