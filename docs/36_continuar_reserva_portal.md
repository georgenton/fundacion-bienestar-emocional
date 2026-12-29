# Continuar una solicitud en el portal de ensayo

Issue #39 · T07, T08, T09, T10 y T12 · B2 v1.2 y B3 v1.1 · Datos ficticios.

## Demostración

1. En el catálogo publicado, escoja profesional, modalidad y fecha. Envíe la solicitud. El acuse solo acredita recepción. Conserve la clave del envío si la respuesta se pierde.
2. Entre en el portal con la cuenta activada por el circuito del centro. Hasta concluir la verificación se muestra una instrucción genérica. El correo, el documento y el identificador público carecen de autoridad para recuperar la solicitud.
3. En Pacientes → Solicitudes del portal, Recepción coteja la identidad, la representación de ensayo si procede y el pagador. Vincula expresamente al solicitante con su ficha del centro y selecciona el caso administrativo. Si falta cuenta se reutiliza invitación y activación con buzón local. El portal se consulta tras iniciar sesión y elegir centro. La entrega de avisos de recuperación por correo real queda pendiente.
4. En Mi cita → Mis solicitudes, actualice, escoja fecha y consulte la oferta. El valor inicial es histórico. Acepte expresamente hora e importe vigentes. Un conflicto exige volver a consultar. Apertura, cotización y apartado son estados distintos.
5. Continúe en Mi cuenta si es el pagador acreditado. Declare la transferencia ficticia o solicite la simulación. Finanzas comprueba el ingreso por el circuito de ensayo. Un intento incierto se concilia antes de volver a cobrar. Vuelva a Mi cita y confirme mientras siga vigente. Salga y entre de nuevo para contrastar el estado. Si el apartado se creó en Recepción, corresponde a Recepción confirmarlo. Recepción valida también la gratuidad de forma explícita.

## Límites y autorización

- Los cuatro caminos bajo `agenda/appointments/my/inquiries` exigen sesión, rol de paciente y membresía vigentes, ficha sintética en ese centro, revisión vinculada al solicitante y participación asistencial vigente de la persona atendida. La verificación se repite en la escritura y antes de recuperar una respuesta idempotente. Los datos de contacto y la representación pendiente quedan en Recepción. Se muestran hasta 50 solicitudes revisadas, las más recientes primero.
- El solicitante autorizado recibe la oferta y el estado de su trámite. El identificador de cobro solo acompaña a un apartado activo cuando también es pagador. Para el pagador distinto se reutiliza la proyección restringida en Mi cuenta. La relación administrativa y el saldo carecen de efectos sobre acceso al expediente. La representación de prueba vale únicamente para esta solicitud. D-07 y D-28 siguen abiertas.
- Una clave por operación se conserva ante pérdida de respuesta en la vista. Tras recarga se consulta el estado persistido. La transacción del motor vincula la solicitud al apartado y la obligación. El servidor vuelve a comprobar profesional, precio, caso, horario y sala. Se aplica el plazo provisional de diez minutos del servidor. El cronómetro de la interfaz solo dispara una relectura. El ingreso fuera de hora sigue en conciliación y requiere coordinar otra franja. D-02, D-06, D-20 y D-25 a D-27 permanecen abiertas.
- Ensayo reproducible con el comando de dos centros de la guía 35 y el bloque T12 de `scripts/verify-center-trial.mjs`. Comprueba también que otro centro y una identidad sin vínculo no leen la oferta, que una caída después del POST conserva la clave y que entrar de nuevo recupera la reserva sin acceso al expediente.

Este corte reutiliza los modelos de la entrega anterior. Para retirarlo, publicar las imágenes del padre en un ensayo aislado, cerrar o dejar vencer los apartados y conciliar los ingresos pendientes desde los módulos existentes. El retorno de código conserva las filas y la autoría. Ninguna restauración de datos forma parte del ensayo.
