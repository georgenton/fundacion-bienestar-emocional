import { apiBaseUrl } from "./auth-client";

export class ApiError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
  }
}

export async function api<T>(path: string, body?: object, signal?: AbortSignal,
  read?: (response: Response) => Promise<T>, centerId?: string): Promise<T> {
  const response = await fetch(`${apiBaseUrl}/api/${path}`, {
    credentials: "include", cache: "no-store", ...(signal ? { signal } : {}),
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(centerId ? { "X-FBE-Center": centerId } : {}),
    },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new ApiError((await response.json())?.code ?? "REQUEST_FAILED", response.status);
  return read ? read(response) : response.json();
}

const errors: Record<string, string> = {
  RIGHTS_RECIPIENT: "Revise el identificador del portal y la acreditación en este centro.",
  RIGHTS_DATE: "Revise la recepción. Debe ser anterior o igual al registro y no puede estar en el futuro.",
  RIGHTS_CHANGED: "Otra persona modificó esta solicitud. Consulte la versión actual antes de corregirla.",
  HOURS_OVERLAP: "Los bloques del mismo día no pueden cruzarse.",
  SERVICE_QUOTE_CHANGED: "Cambió el precio o la duración. Revise la cotización antes de continuar.",
  PERSON_STALE: "La ficha cambió. Vuelva a abrirla para revisar las modificaciones.",
  DOCUMENT_IN_USE: "El documento ya figura en este centro. Busque la ficha con el tipo, país y número.",
  IDENTITY_REVIEW_REQUIRED: "La corrección de documento requiere revisión de identidad.",
  TEST_PERSON_DOCUMENT: "Use un documento de ensayo 000 y siete cifras o un pasaporte SYN seguido de tres a quince letras o dígitos.",
  CENTER_CLOSED: "El centro está cerrado para parte de esa franja.",
  SCHEDULE_STALE: "El horario cambió en otra sesión. Recargue antes de volver a editar.",
  ROOM_UNAVAILABLE: "No queda un consultorio disponible durante toda la sesión y su margen.",
  SERVICE_QUOTA_EXCEEDED: "La persona alcanzó el cupo de este servicio en el período de destino.",
  QUOTA_PERSON_UNRESOLVED: "Para comprobar el cupo se requiere un único paciente vigente.",
  CENTER_CARD_STALE: "Otra sesión cambió esta ficha. Compare la versión vigente antes de reintentar.",
  SYNTHETIC_PHONE_REQUIRED: "Use un teléfono ficticio con +5930 y ocho cifras.",
  SYNTHETIC_DOCUMENT_REQUIRED: "Use la longitud indicada y prefijo 000.",
  REPRESENTATIVE_EMAIL_FIXED: "El correo registrado queda fijo en el ensayo.",
  PUBLICATION_INVALID: "Para publicar, habilite el servicio y complete descripción, precio y al menos un profesional.",
  SERVICE_ALREADY_SAVED: "Este envío ya se guardó. Recargue los servicios antes de editarlo.",
  CAPABILITY_REQUIRED: "Su perfil no permite esta operación.",
  COPILOT_DISABLED: "Desactivado por el centro",
  COPILOT_SETTINGS_CHANGED: "La configuración del copiloto cambió en otra sesión. Recárguela antes de volver a editar.",
  COPILOT_TASK_DISABLED: "La tarea fue desactivada por el centro.",
  COPILOT_HISTORY_DISABLED: "El centro desactivó el uso de antecedentes.",
  COPILOT_PROPOSAL_CHANGED: "La propuesta dejó de estar vigente. Revise el borrador y genere una nueva.",
  COPILOT_NOTE_READ_ONLY: "Esta nota no admite inserciones.",
  COPILOT_FRAGMENT_INVALID: "Confirme un fragmento exacto de hasta 2.000 caracteres.",
  COPILOT_REQUEST_INVALID: "No fue posible comprobar la solicitud del copiloto.",
  CENTER_CREATION_FORBIDDEN: "Su cuenta no tiene autorización de plataforma para configurar centros.",
  CENTER_SETUP_INVALID: "Revise el identificador, el nombre y la apariencia del centro.",
  CENTER_SETUP_CONFLICT: "El identificador ya está en uso. Corrija el identificador para crear otro centro.",
  CENTER_RESPONSIBLE_CHANGED: "La cuenta de la sesión cambió. Vuelva a abrir el asistente y confirme quién administrará el centro.",
  CENTER_OWNER_TRANSFER_REQUIRED: "El centro necesita conservar a su responsable. El traspaso de la administración todavía no está disponible.",
  INVITATION_REQUEST_CONFLICT: "Ya existe un envío con otra configuración o dejó de estar disponible. Revise las invitaciones del centro.",
  INVITATION_NOT_AVAILABLE: "La invitación ya no está pendiente en este centro.",
  AUTHENTICATION_REQUIRED: "La sesión expiró. Inicie sesión de nuevo.",
  CENTER_MEMBERSHIP_REQUIRED: "Su membresía en este centro no está activa.",
  ACCOUNT_INACTIVE: "La cuenta ya no tiene una sesión activa.",
  MFA_ENROLLMENT_REQUIRED: "Configure el segundo factor del personal antes de continuar.",
  SYNTHETIC_EMAIL_REQUIRED: "Use un correo sintético terminado en @example.test.",
  INPUT_INVALID: "Revise los campos del formulario.",
  PERSON_NOT_AVAILABLE: "La persona seleccionada ya no está disponible.",
  PATIENT_ROLE_REQUIRED: "Esta invitación solo permite vincular una cuenta de paciente.",
  ACCOUNT_ALREADY_LINKED: "La persona o el correo de acceso ya está vinculado a una cuenta.",
  USE_CENTER_REVOCATION: "Para esta cuenta, retire el acceso al centro desde su ficha.",
  SERVICE_NOT_AVAILABLE: "El servicio seleccionado ya no existe.",
  SERVICE_MODALITY_REQUIRED: "Habilite al menos una modalidad para activar el servicio.",
  SERVICE_MODALITY_DISABLED: "El servicio o la modalidad no está habilitado.",
  CASE_NOT_BOOKABLE: "Solo se puede reservar en un caso abierto con servicio y modalidad.",
  PROFESSIONAL_NOT_ELIGIBLE: "El profesional no está habilitado para ese servicio.",
  PROFESSIONAL_NOT_ASSIGNED: "Asigne al profesional al caso con vigencia que cubra toda la cita.",
  ASSIGNMENT_OVERLAP: "Ya hay una asignación de ese profesional que coincide con el período.",
  ASSIGNMENT_PERIOD_INVALID: "La vigencia final debe ser posterior al inicio y a la fecha actual.",
  HOURS_INVALID: "La hora de cierre debe ser posterior a la de apertura.",
  ABSENCE_PERIOD_INVALID: "La ausencia debe terminar después de su inicio.",
  TARIFF_VERSION_CONFLICT: "Ya existe una versión de tarifa con ese inicio de vigencia.",
  SERVICE_TARIFF_REQUIRED: "Configure una tarifa vigente para la fecha de la cita.",
  APPOINTMENT_START_INVALID: "Seleccione una hora futura dentro de los próximos doce meses.",
  APPOINTMENT_CONFLICT: "Ese intervalo se solapa con una cita o reserva, incluido su margen.",
  OUTSIDE_PROFESSIONAL_HOURS: "La cita y su margen deben caber en el horario del profesional.",
  PROFESSIONAL_ABSENT: "El profesional tiene una ausencia en ese intervalo.",
  HOLD_OWNER_REQUIRED: "La confirmación corresponde a quien hizo la reserva.",
  INQUIRY_ALREADY_REVIEWED: "Ya se revisó esta solicitud. Actualice la bandeja.",
  INQUIRY_CASE_REQUIRED: "Compruebe la participación, el servicio, la modalidad y el profesional del caso.",
  INQUIRY_REVIEW_REQUIRED: "Revise la vinculación y confirme la aceptación del importe y la hora.",
  INQUIRY_SLOT_CHANGED: "La hora o sus condiciones cambiaron. Consulte alternativas y solicite una nueva aceptación.",
  INQUIRY_BALANCE_DUE: "Falta aplicar el pago. Revise la declaración con Finanzas antes de confirmar.",
  FREE_REVIEW_REQUIRED: "Recepción debe validar la gratuidad antes de confirmar esta cita.",
  TRIAL_RESULT_UNKNOWN: "Existe un intento pendiente. Solicite la consulta del resultado.",
  TRIAL_NOT_PAYABLE: "Consulte el saldo y el estado actual del apartado.",
  CHECKOUT_NOT_PAYABLE: "Revise pagador, vigencia del apartado y saldo disponible.",
  HOLD_EXPIRED: "La reserva temporal venció. Reserve nuevamente.",
  APPOINTMENT_NOT_HELD: "La cita ya no está en reserva temporal.",
  APPOINTMENT_STALE: "La cita cambió. Actualice la agenda antes de continuar.",
  APPOINTMENT_NOT_EDITABLE: "El estado de esta cita impide el cambio solicitado.",
  APPOINTMENT_NOT_STARTED: "La asistencia se registra una vez iniciada la cita.",
  APPOINTMENT_UNCHANGED: "Seleccione una hora o un profesional diferente.",
  REQUEST_ID_CONFLICT: "El identificador de la solicitud corresponde a otra operación.",
  INVITATION_DELIVERY_NOT_CONFIGURED: "El buzón sintético de entrega no está habilitado.",
  RECORD_NOT_AVAILABLE: "Este registro no está disponible para su sesión.",
  TEMPLATE_REQUIRED_FIELDS: "Complete los apartados obligatorios de esta versión y guarde el borrador.",
  RECORD_VERSION_CHANGED: "El registro cambió. Vuelva a abrirlo y compruebe la última versión.",
  LOCAL_DRAFT_CHANGED: "Se guardó la versión enviada. Revise los cambios posteriores en el editor antes de salir.",
  CONSENT_CONFIRMATION_REQUIRED: "Confirme el texto de prueba para registrar la evidencia.",
  CONSENT_TEMPLATE_CHANGED: "Hay una versión nueva. Vuelva a abrir el consentimiento y léala.",
  CONSENT_HISTORY_ENTRY: "Solo se puede retirar la última evidencia registrada para esta finalidad.",
  CARE_CONSENT_REVIEW_REQUIRED: "Revise la evidencia vigente de atención antes de abrir una atención.",
  ENCOUNTER_CONFIRMED_APPOINTMENT_REQUIRED: "Seleccione una cita confirmada de un caso abierto con servicio y modalidad.",
  ENCOUNTER_REVIEW_PENDING: "Valide todas las notas antes de concluir la atención.",
  ENCOUNTER_NOT_OPEN: "La atención ya está concluida.",
  NOTE_IMMUTABLE: "La nota validada se conserva. Añada una adenda para corregirla.",
  NOTE_STATE_INVALID: "La nota no admite esta acción en su estado.",
  CLINICAL_ASSIGNMENT_EXISTS: "Ya hay un alcance clínico vigente para esta función.",
  PRACTICE_SIMULATION_REQUIRED: "Seleccione una práctica vigente con simulación habilitada.",
  PRACTICE_PERIOD_INVALID: "Revise el período y los integrantes de la práctica.",
  ACTIVITY_PERIOD_INVALID: "La actividad debe corresponder al período de práctica y a una fecha transcurrida.",
  ACTIVITY_CORRECTION_INVALID: "La actividad original ya fue corregida o cambió de estado.",
  ACTIVITY_REVIEW_INVALID: "La actividad ya cambió de estado.",
  ATTACHMENT_SIZE_INVALID: "Seleccione un archivo de hasta 16 KiB.",
  ATTACHMENT_TYPE_INVALID: "Seleccione un archivo .txt.",
  ATTACHMENT_CONTENT_INVALID: "El archivo debe contener texto plano UTF-8 sin marcado ni caracteres de control.",
  ATTACHMENT_VERSION_CHANGED: "El documento ya tiene una versión posterior.",
  SYNTHETIC_ATTACHMENT_BUDGET: "Se alcanzó el límite de almacenamiento de archivos sintéticos.",
  PRIVATE_STORAGE_UNAVAILABLE: "El almacenamiento privado no está disponible. Intente nuevamente.",
  DOCUMENT_REVIEW_REQUIRED: "Revise el documento antes de compartirlo.",
  INFORMATION_STATE_INVALID: "Complete el paso previo de identidad y revisión.",
  CURRENCY_INVALID: "La simulación admite USD en centavos.",
  SYNTHETIC_REFERENCE_REQUIRED: "Use una referencia ficticia con prefijo SYN-.",
  PAYMENT_REFERENCE_EXISTS: "La referencia ya existe.",
  FINANCIAL_STATE_CHANGED: "Revise el estado actual de este movimiento.",
  FINANCIAL_BALANCE_EXCEEDED: "El importe supera el saldo disponible.",
  VERIFIED_PAYMENT_REQUIRED: "Verifique un pago antes de utilizar su saldo.",
  SETTLEMENT_EMPTY: "No hay movimientos elegibles pendientes para este profesional.",
  VIDEO_HOST_CHECK_REQUIRED: "Confirme los controles del proveedor antes de continuar.",
  VIDEO_ALREADY_REGISTERED: "La cita ya tiene un enlace registrado.",
  VIDEO_LINK_ALREADY_USED: "Use un enlace independiente para esta cita.",
  PARTICIPANT_LINK_INVALID: "Introduzca un enlace de participante de Google Meet.",
  ACTIVATION_INVALID: "El enlace no es válido, ya se utilizó o perdió vigencia.",
};

export function explain(error: unknown): string {
  if (error instanceof ApiError) return errors[error.code] ?? "El servidor no pudo completar la operación.";
  return "No fue posible conectar. Intente nuevamente.";
}

export const timezone = "America/Guayaquil";
const calendar = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
const dateTime = new Intl.DateTimeFormat("es-EC", { dateStyle: "short", timeStyle: "short", timeZone: timezone });
const clock = new Intl.DateTimeFormat("es-EC", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: timezone });
const shortTime = new Intl.DateTimeFormat("es-EC", { timeStyle: "short", timeZone: timezone });

export function localDay(value: Date | string = new Date()) {
  return calendar.format(new Date(value));
}

export function moveDay(day: string, days: number) {
  const utc = new Date(`${day}T00:00:00Z`);
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

export function toInstant(local: string) {
  // The synthetic agenda uses mainland Ecuador civil time (UTC−05:00).
  return new Date(`${local}-05:00`).toISOString();
}

export const dateLabel = (value: string) => dateTime.format(new Date(value));
export const clockLabel = (value: string) => clock.format(new Date(value));
export const timeLabel = (value: string) => shortTime.format(new Date(value));
export const tariffLabel = (amount: number, currency = "USD") =>
  new Intl.NumberFormat("es-EC", { style: "currency", currency }).format(amount / 100);
export const modalities = { IN_PERSON: "Presencial", ONLINE: "En línea" } as const;
export type Modality = keyof typeof modalities;

export type CaseSummary = {
  id: string; referenceCode: string; status: string; serviceId: string | null; modality: Modality | null;
};
export type Tariff = { id: string; startsAt: string; amountMinor: number; currency: string };
export type Service = {
  id: string; name: string; enabled: boolean; modalities: Modality[]; durationMinutes: number;
  quotaPeriod: "DAY" | "WEEK" | "MONTH" | null; quotaCount: number | null;
  marginMinutes: number; tariffs: Tariff[]; published: boolean; publicDescription: string; currentPrice: number | null;
  professionals: { professionalId: string; enabled: boolean; priceMinor: number | null }[];
};
export type Absence = { id: string; startsAt: string; endsAt: string; professionalId: string };
export type Professional = {
  joinedAt: string;
  id: string; person: { displayName: string }; absences: Absence[];
  workingHours: { weekday: number; opensMinute: number; closesMinute: number }[];
};
export type CenterSchedule = {
  hours: { weekday: number; open: number; close: number }[]; closed: string[]; rooms: string[]; step: number;
};
export type Catalog = { schedule?: CenterSchedule | null; scheduleVersion?: number; published: boolean; services: Service[]; professionals: Professional[]; timezone: string };
