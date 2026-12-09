# Jornada profesional de la Fundación

Primera entrega del [issue #39](https://github.com/georgenton/fundacion-bienestar-emocional/issues/39). El recorrido usa las sesiones de personal con MFA y una base PostgreSQL con citas, personas, consentimientos y notas exclusivamente sintéticos.

## Recorrido

1. Ingrese como profesional. **Mi jornada** abre el día de Ecuador continental y destaca la primera cita confirmada que todavía corresponde atender. Los controles de fecha permiten volver a citas anteriores.
2. Seleccione **Preparar consulta**. La cabecera muestra la cita y el caso. **Ver nota anterior** muestra la última nota validada de una atención anterior del mismo caso que la API devolvió con esa sesión, junto con sus adendas, fechas y motivos.
3. Abra **Nota de la sesión**. El texto sigue en memoria al alternar las pestañas o elegir Institucional, Concentración o Energía. Guardar vincula el borrador con la cita y con el expediente. Si la atención aún debe abrirse, el servidor aplica el requisito vigente de consentimiento.
4. Vuelva a la jornada. Con una edición pendiente puede **Guardar y salir**, **Seguir escribiendo** o **Descartar cambios**. El mismo control se aplica al navegar a otro módulo y al cerrar sesión. Salir de la página desde el navegador usa el aviso nativo. Los apuntes de preparación son temporales y la interfaz avisa antes de eliminarlos.
5. Reabra **Continuar borrador**. El editor recupera la versión persistida. Puede concluir la atención conservando documentación pendiente. Si quedan apuntes temporales, el diálogo de cierre advierte que se eliminarán; cancelar conserva el texto. Tras validar una nota, se corrige mediante una adenda con motivo y texto añadidos.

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

## Auditoría de la primera entrega — 9 de diciembre de 2026

La revisión independiente partió de `a216cf2408da1cce541471470b34faec67e9a1e6` en la [PR #40](https://github.com/georgenton/fundacion-bienestar-emocional/pull/40). El [CI de esa revisión](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/48342729335) acreditó 15 pruebas unitarias, 36 integraciones PostgreSQL y los recorridos Chromium. Se descargó el artefacto `16302659349`, se comprobó su SHA-256 `08365f3a9722a6146127aba385623ae659fbbb42a3079c7af4db956c1aa62050` y se inspeccionaron sus 11 PNG sintéticos.

Se corrigieron tres hallazgos P2 en `consultation.tsx`:

| Hallazgo y reproducción | Corrección y regresión incorporada |
| --- | --- |
| Una nota anterior validada con una adenda mostraba solo el original en Preparación. | Se muestran también sus adendas en el orden de la API. El guion crea una corrección anterior y exige que sea visible en los tres temas. |
| El primer guardado podía confirmarse en el servidor y perder su respuesta. Si otra pestaña editaba ese borrador antes del reintento, el editor adoptaba la nueva versión y sobrescribía el texto sin advertir el conflicto. | Un reintento con contenido diferente y una revisión posterior a la creación produce el aviso de versión cambiada, conservando el texto local. El guion confirma la creación contra la API, interrumpe solo la respuesta, edita desde otra sesión y comprueba que el reintento no sustituya esa edición. También prueba la recuperación sin edición concurrente, con una sola nota persistida. |
| Concluir una atención evitaba el aviso de los apuntes temporales y los eliminaba al regresar a la jornada. | El diálogo de cierre informa la eliminación. Cancelarlo conserva los apuntes y la atención; confirmar realiza el cierre después del aviso. |

La instalación congelada con pnpm 10.34.9 y TypeScript de la web aprobaron localmente. Las reproducciones usaron los métodos de guardado con persistencia simulada y el componente React real sobre JSDOM para los apuntes y las adendas. El navegador Chromium local no estaba disponible; los casos de red, persistencia y pantalla se verifican mediante el guion versionado y los controles obligatorios del commit corregido en la PR. La evidencia de la revisión inicial no se presenta como ejecución de esas nuevas regresiones.

Las capturas examinadas acreditan legibilidad y carga de marca en escritorio y viewport móvil. La comprobación móvil de esta entrega abre una nota ya validada; no constituye una prueba de escritura con teclado virtual ni en un dispositivo físico. No se realizó una comparación de píxeles con el lienzo privado original. La integración en GitHub y la publicación de imágenes se distinguen de la promoción manual a staging.
