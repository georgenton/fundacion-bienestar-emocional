# Pulido visual y usabilidad de la consulta

Entrega del [issue #39](https://github.com/georgenton/fundacion-bienestar-emocional/issues/39) sobre `e0195c366bd5449ec6f7b3d8c901ee9b9530741f`, que integra la PR #45 y su corrección de auditoría. El visor de Claude Design resultó inaccesible. La comparación usó la galería privada suministrada, [las capturas auditadas](https://github.com/georgenton/fundacion-bienestar-emocional/actions/runs/48911990848) y una reproducción local de la base en Chromium antes de editar los estilos.

## Recorrido de cinco minutos con David

1. Abra **Mi jornada** en Fundación. Compruebe la próxima consulta y distinga **Mi jornada** de **Agenda** en la barra móvil. Alterne Institucional, Concentración y Energía. Busque el centro activo en la cabecera.
2. Entre en **Preparar consulta**, pase a **Nota de la sesión** y escriba un fragmento ficticio. Abra **Copiloto**, elija **Ordenar** y confirme el fragmento. La propuesta editable toma el foco. En escritorio se mantiene visible el editor junto a **Ver origen**, **Volver al fragmento**, **Insertar en el borrador** y **Volver a la nota**.
3. Inserte, vea **Cambios sin guardar** y deshaga. Vuelva a insertar y use **Guardar borrador**. Salga y reabra la cita. En móvil compruebe que **Volver a la nota** recupera el cursor y que cancelar una solicitud conserva el texto.
4. Cambie a Horizonte y compruebe el centro activo y **Desactivado por el centro**. Con el perfil sintético de paciente, compare la hora, el profesional y el acceso de la cita. En **Mi cuenta**, distinga el saldo, la declaración pendiente y el importe aplicado.

## Cómo reproducir y leer las capturas

```bash
pnpm install --frozen-lockfile
pnpm exec playwright install --only-shell chromium
NEXT_PUBLIC_API_BASE_URL=http://localhost:3001 pnpm build
FBE_CENTER_EVIDENCE_DIR="$PWD/.local/pulido" node scripts/devops/verify-foundation-upgrade.mjs --trial
```

Añada `--preview` para abrir el entorno desechable en una terminal local y recorrerlo con los perfiles de prueba. El guion muestra la dirección y la ubicación privada del archivo de credenciales. Pulse Intro para cerrar el entorno. La reproducción publica capturas de página completa y archivos con el sufijo `-ventana` de la ventana efectivamente visible. Para comparar variantes mantenga el mismo nombre de captura, tamaño, tema y estado. La galería de referencia permanece privada.

## Controles y alcance comprobado

- La propuesta descartada al abandonar el panel deja un aviso. Una revisión tardía queda fuera al cambiar el borrador. Borrar una selección exige volver a elegirla, aun si queda un pasaje idéntico en el documento. Deshacer una inserción ambigua conserva el texto hasta que el profesional resuelve el conflicto.
- El portal sigue usando los estados del servidor para el acceso de video y el registro financiero. El formulario conserva el importe ante una respuesta perdida y el reintento reutiliza la clave de solicitud. Las pruebas conservan la regresión de roles, comprobantes y saldos.
- Se revisa Chromium a 390 × 844 y 1440 × 900, el reflujo a 320 px y el escalado emulado. Los ensayos de teclado, foco, contraste, textos largos y ventana reducida usan emulación. Quedan pendientes un teléfono físico con su teclado virtual y la validación con un lector de pantalla. Las pantallas de MFA se ejercitan sin capturarlas.

David puede valorar los rótulos de navegación y la prioridad entre acceso a la cita y saldo pendiente. El visto bueno institucional del recorrido y el uso con personas reales quedan dentro de la revisión ya definida. Los cambios son de interfaz y pruebas. Los recorridos usan datos ficticios y el CI existente, con costo incremental de US$0.
