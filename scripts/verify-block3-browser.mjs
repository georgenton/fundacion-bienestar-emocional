import "dotenv/config";
import { verifyRights } from "./verify-rights.mjs";
import { clinicalView } from "./verify-clinical-view.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { chromium, devices } from "playwright";

const web = process.env.WEB_ORIGIN ?? "http://localhost:3000";
const api = process.env.BETTER_AUTH_URL ?? "http://localhost:3001";
assert([web, api].every(value => /^http:\/\/localhost:\d+$/.test(value)) && process.env.SYNTHETIC_DATA_ONLY === "true");
const fixture = JSON.parse(await readFile(process.env.FBE_BLOCK3_FIXTURE ?? ".local/demo-credentials.json", "utf8"));
assert(fixture.synthetic);
const { actors } = fixture;
const browser = await chromium.launch();
const mark = randomUUID().slice(0, 8);
const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
const now = () => new Date();
const date = shift => new Date(Date.now() + shift * 86400000);
const local = instant => new Date(instant.getTime() - 18_000_000).toISOString();
const button = (page, name) => page.getByRole("button", { name, exact: true });
const heading = (page, name) => page.getByRole("heading", { name, exact: true });
const label = (page, name) => page.getByLabel(name);
let phase = "sesiones";

async function session(actor, mobile = false) {
  const page = await browser.newPage(mobile ? devices["iPhone 13"] : { viewport: { width: 1440, height: 900 } });
  await page.goto(web);
  await label(page, "Correo sintético").fill(actor.email);
  await label(page, "Contraseña").fill(actor.password);
  await button(page, "Iniciar sesión").click();
  if (actor.totpSecret) {
    await page.getByLabel("Código TOTP").fill(await createOTP(base32.decode(actor.totpSecret)).totp());
    await button(page, "Verificar").click();
  }
  await button(page, mobile ? "Mi cita" : "Casos").waitFor();
  return page;
}

async function call(page, route, data, status = data ? 201 : 200) {
  const response = await page.request.fetch(`${api}/api/${route}`, {
    method: data ? "POST" : "GET", headers: { origin: web }, ...(data ? { data } : {}),
  });
  assert.equal(response.status(), status, `${phase} · ${route.split("/")[0]}`);
  return status === 200 || status === 201 ? response.json() : null;
}

async function submit(page, name, endpoint, scope = page) {
  const result = page.waitForResponse(response => response.url() === `${api}/api/${endpoint}` && response.request().method() === "POST");
  await button(scope, name).click();
  const response = await result;
  assert.equal(response.status(), 201, phase);
  return response.json();
}

async function openCase(page, id, patient = false) {
  await button(page, patient ? "Documentos del portal" : "Expediente").click();
  await label(page, "Caso del expediente").selectOption(id);
}

function expand(page, title) {
  return page.locator("summary").filter({ hasText: new RegExp(`^${title}$`) }).click();
}

try {
  const reception = await session(actors.reception);
  const coordinator = await session(actors.clinicalCoordinator);
  const professional = await session(actors.professional);
  const patient = await session(actors.clinicalPatient, true);
  const supervisor = await session(actors.clinicalSupervisor);
  const intern = await session(actors.intern);
  phase = "preparar cita con las operaciones del bloque 2";
  const proId = actors.professional.accountId;
  const service = await call(reception, "agenda/catalog/services", {
    name: `Consulta expediente ficticia ${mark}`, enabled: true, durationMinutes: 45, marginMinutes: 10, modalities: ["IN_PERSON"],
  });
  await call(reception, "agenda/catalog/eligibility", { serviceId: service.id, professionalId: proId, enabled: true });
  await call(reception, "agenda/catalog/hours", {
    professionalId: proId, weekday: new Date(`${day}T12:00:00Z`).getUTCDay() || 7,
    opensMinute: 480, closesMinute: 1100, enabled: true,
  });
  await call(reception, "agenda/catalog/tariffs", { serviceId: service.id, currency: "USD", amountMinor: 2000 });
  const care = await call(reception, "cases", { personId: actors.clinicalPatient.personId, serviceId: service.id, modality: "IN_PERSON" });
  await call(reception, `cases/${care.id}/assignments`, { professionalId: proId });
  const hold = await call(reception, "agenda/appointments/hold", {
    caseId: care.id, professionalId: proId, startsAt: `${day}T10:00:00-05:00`, requestId: randomUUID(),
  });
  await call(reception, `agenda/appointments/${hold.id}/confirm`, { version: hold.version, requestId: randomUUID() });
  const path = `clinical/cases/${care.id}`;
  await call(reception, path, null, 404);
  assert.equal(await button(reception, "Expediente").count(), 0);

  phase = "asignación y práctica de simulación";
  await openCase(coordinator, care.id);
  await label(coordinator, "Integrante").selectOption(proId);
  await submit(coordinator, "Asignar alcance clínico", `${path}/grants`);
  await label(coordinator, "Función").selectOption("SUPERVISOR");
  await label(coordinator, "Integrante").selectOption(actors.clinicalSupervisor.accountId);
  await submit(coordinator, "Asignar alcance clínico", `${path}/grants`);
  await button(coordinator, "Prácticas y horas").click();
  await expand(coordinator, "Registrar práctica sintética");
  await label(coordinator, "Pasante").selectOption(actors.intern.accountId);
  await label(coordinator, "Supervisor responsable").selectOption(actors.clinicalSupervisor.accountId);
  await label(coordinator, "Institución ficticia").fill(`Institución de prueba ${mark}`);
  await label(coordinator, "Referencia institucional de prueba").fill("REF-SIMULADA");
  await label(coordinator, "Inicio en Ecuador").fill(local(date(-2)).slice(0, 16));
  await label(coordinator, "Fin en Ecuador").fill(local(date(6)).slice(0, 16));
  const practice = await submit(coordinator, "Crear ficha de práctica", "clinical/practices");
  const practicePath = `clinical/practices/${practice.id}`;
  await label(coordinator, "Ficha de práctica").selectOption(practice.id);
  await expand(coordinator, "Cambiar supervisor o estado");
  await label(coordinator, "Habilitar participación clínica únicamente en la simulación").check();
  await label(coordinator, "Motivo del cambio").fill("Simulación institucional del recorrido.");
  await submit(coordinator, "Guardar cambio de práctica", practicePath);
  await openCase(coordinator, care.id);
  await label(coordinator, "Función").selectOption("INTERN");
  await label(coordinator, "Integrante").selectOption(actors.intern.accountId);
  await label(coordinator, "Práctica de simulación").selectOption(practice.id);
  await submit(coordinator, "Asignar alcance clínico", `${path}/grants`);

  phase = "aceptar dos finalidades desde el portal móvil";
  await openCase(patient, care.id, true);
  let careConsentId;
  for (const purpose of ["Atención individual", "Participación supervisada de pasante"]) {
    const card = patient.locator("article").filter({ has: patient.getByRole("heading", { name: new RegExp(purpose) }) });
    await card.getByRole("checkbox").check();
    const accepted = patient.waitForResponse(response => response.url() === `${api}/api/${path}/consents` && response.request().method() === "POST");
    await card.getByRole("button", { name: "Aceptar texto de prueba" }).click();
    const response = await accepted;
    assert.equal(response.status(), 201, phase);
    if (purpose === "Atención individual") careConsentId = (await response.json()).id;
    await card.getByRole("button", { name: "Retirar aceptación" }).waitFor();
  }

  phase = "retirar la aceptación anterior después de publicar otra versión";
  const revisedTemplate = await call(coordinator, "clinical/consent-templates", {
    purpose: "CARE", body: "Nueva versión ficticia para comprobar la retirada de la aceptación previa.",
  });
  await button(patient, "Documentos").click();
  await button(patient, "Consentimientos").click();
  const consentCard = patient.locator("article").filter({
    has: patient.getByRole("heading", { name: new RegExp(`Atención individual · Versión ${revisedTemplate.version}`) }),
  });
  await clinicalView(patient, "consentimiento", ".clinical-consents");
  const withdrawing = patient.waitForResponse(response =>
    response.url() === `${api}/api/${path}/consents/${careConsentId}/withdraw` && response.request().method() === "POST");
  await consentCard.getByRole("button", { name: "Retirar aceptación", exact: true }).click();
  await button(patient, "Confirmar retirada").click();
  const withdrawal = await withdrawing;
  assert.equal(withdrawal.status(), 201, phase);
  assert.equal((await withdrawal.json()).id, careConsentId);
  await consentCard.getByText("Retirado. Revisión del proceso pendiente.", { exact: true }).waitFor();
  await consentCard.getByRole("checkbox").check();
  const acceptingNew = patient.waitForResponse(response =>
    response.url() === `${api}/api/${path}/consents` && response.request().method() === "POST");
  await consentCard.getByRole("button", { name: "Aceptar texto de prueba", exact: true }).click();
  const newAcceptance = await acceptingNew;
  assert.equal(newAcceptance.status(), 201, phase);
  assert.equal((await newAcceptance.json()).templateId, revisedTemplate.id);
  await consentCard.getByRole("button", { name: "Retirar aceptación", exact: true }).waitFor();

  phase = "abrir atención y validar nota con adenda";
  await openCase(professional, care.id);
  await label(professional, "Cita confirmada").selectOption(hold.id);
  const encounter = await submit(professional, "Abrir atención", `${path}/encounters`);
  await label(professional, "Nota sintética").fill("Narrativa ficticia en navegador.");
  const recordUrl = `${api}/api/${path}`;
  await professional.route(recordUrl, route => route.fulfill({ status: 503 }), { times: 1 });
  const note = await submit(professional, "Crear borrador", `${path}/encounters/${encounter.id}/notes`);
  await button(professional, "Reintentar lectura del expediente").waitFor();
  await label(professional, "Caso del expediente").selectOption("");
  await button(professional, "Seguir escribiendo").click();
  assert.equal(await label(professional, "Caso del expediente").inputValue(), care.id);
  assert.equal(await label(professional, "Nota sintética").inputValue(), note.narrative);
  await button(professional, "Reintentar lectura del expediente").click();
  await professional.getByText("Guardado comprobado. Puede continuar.").waitFor();
  assert.equal((await call(professional, path)).encounters[0].notes.length, 1);
  await clinicalView(professional, "historia", ".clinical-content", true);
  await label(professional, "Caso del expediente").focus();
  await professional.keyboard.press("Tab");
  assert(await button(professional, "Atenciones y notas").evaluate(node => document.activeElement === node));
  await submit(professional, "Validar nota", `${path}/notes/${note.id}`);
  await expand(professional, "Añadir adenda");
  await label(professional, "Motivo de la adenda").fill("Corrección de prueba");
  const addendumText = "Adenda íntegramente ficticia.";
  await label(professional, "Texto añadido").fill(addendumText);
  const addendumUrl = `${api}/api/${path}/notes/${note.id}/addenda`;
  let addendumWrites = 0;
  await professional.route(addendumUrl, async route => {
    addendumWrites++;
    await route.fetch();
    await route.abort("failed");
  });
  await button(professional, "Consentimientos").click();
  await button(professional, "Guardar adenda y salir").click();
  await professional.getByRole("dialog").getByRole("alert").waitFor();
  await button(professional, "Seguir escribiendo").click();
  assert.equal(await label(professional, "Texto añadido").inputValue(), addendumText);
  assert(await button(professional, "Guardar adenda").isDisabled());
  await button(professional, "Consultar adendas").click();
  await professional.getByText(addendumText, { exact: true }).waitFor();
  assert.equal(addendumWrites, 1);
  await button(professional, "Consentimientos").click();
  await button(professional, "Descartar cambios").click();
  await button(professional, "Atenciones y notas").click();
  await professional.getByText(addendumText, { exact: true }).waitFor();

  phase = "aporte y horas supervisadas";
  await openCase(intern, care.id);
  await label(intern, "Nota sintética").fill("Aporte ficticio de pasante.");
  const contribution = await submit(intern, "Crear borrador", `${path}/encounters/${encounter.id}/notes`);
  assert.equal(await button(intern, "Validar nota").count(), 0);
  const submitted = await submit(intern, "Enviar a revisión", `${path}/notes/${contribution.id}`);
  await call(intern, `${path}/notes/${contribution.id}`, {
    operation: "EDIT", version: submitted.version, narrative: "Cambio ficticio fuera de estado.",
  }, 409);
  await intern.getByText(/Enviada a revisión/).waitFor();
  assert.equal(await label(intern, "Contenido del borrador").count(), 0);
  assert.equal(await button(intern, "Enviar a revisión").count(), 0);
  await button(intern, "Prácticas y horas").click();
  await label(intern, "Ficha de práctica").selectOption(practice.id);
  await label(intern, "Fecha de actividad").fill(local(now()).slice(0, 10));
  await label(intern, "Minutos").fill("90");
  const activity = await submit(intern, "Enviar actividad a revisión", `${practicePath}/hours`);
  await openCase(supervisor, care.id);
  await supervisor.getByRole("button", { name: /Pendientes de revisión · 1/ }).click();
  await clinicalView(supervisor, "supervision", ".clinical-note");
  await label(supervisor, "Observaciones para la devolución").fill("Completar la observación de prueba.");
  await submit(supervisor, "Devolver nota", `${path}/notes/${contribution.id}`);
  await supervisor.getByText("No hay notas para revisar en este caso.").waitFor();
  await openCase(intern, care.id);
  await label(intern, "Contenido del borrador").fill("Aporte ficticio revisado por pasante.");
  await submit(intern, "Guardar borrador", `${path}/notes/${contribution.id}`);
  await submit(intern, "Enviar a revisión", `${path}/notes/${contribution.id}`);
  await intern.getByText(/Enviada a revisión/).waitFor();
  await label(supervisor, "Caso del expediente").selectOption("");
  await label(supervisor, "Caso del expediente").selectOption(care.id);
  await supervisor.getByText("Aporte ficticio revisado por pasante.", { exact: true }).waitFor();
  const approved = await submit(supervisor, "Validar nota", `${path}/notes/${contribution.id}`);
  assert.equal(approved.authorId, actors.intern.accountId);
  assert.equal(approved.validatorId, actors.clinicalSupervisor.accountId);
  await button(supervisor, "Prácticas y horas").click();
  await label(supervisor, "Ficha de práctica").selectOption(practice.id);
  await submit(supervisor, "Aprobar horas", `${practicePath}/hours/${activity.id}`);

  phase = "compartir una versión privada y descargarla como paciente";
  await button(professional, "Documentos").click();
  await expand(professional, "Subir archivo sintético");
  await label(professional, "Título").fill("Resumen ficticio del expediente");
  const content = Buffer.from("Documento de prueba, sin información real.\n");
  await label(professional, "Archivo UTF-8 .txt de hasta 16 KiB").setInputFiles({
    name: "demostracion.txt", mimeType: "text/plain", buffer: content,
  });
  await button(professional, "Atenciones y notas").click();
  await button(professional, "Continuar con el archivo").click();
  assert.equal(await label(professional, "Título").inputValue(), "Resumen ficticio del expediente");
  const file = await submit(professional, "Guardar archivo privado", `${path}/files`);
  const unshared = await patient.request.get(`${api}/api/clinical/files/${file.id}`);
  assert.equal(unshared.status(), 404);
  await button(professional, "Compartir esta versión").click();
  await clinicalView(professional, "version", ".clinical-confirm");
  await button(professional, "Cancelar publicación").click();
  await call(patient, `clinical/files/${file.id}`, null, 404);
  await button(professional, "Compartir esta versión").click();
  await label(professional, "Revisé esta versión y los datos de terceros.").check();
  await submit(professional, "Confirmar publicación al paciente", `${path}/files/${file.id}/share`);
  await button(patient, "Documentos").click();
  await heading(patient, "Resumen ficticio del expediente · v1").waitFor();
  await clinicalView(patient, "documentos", ".clinical-files");
  const download = patient.waitForEvent("download");
  await button(patient, "Descargar Resumen ficticio del expediente").click();
  assert.deepEqual(await readFile(await (await download).path()), content);

  phase = "concluir la atención conservando documentación pendiente y agregar una nota posterior";
  await openCase(intern, care.id);
  await label(intern, "Nota sintética").fill("Borrador ficticio pendiente de documentación.");
  const pending = await submit(intern, "Crear borrador", `${path}/encounters/${encounter.id}/notes`);
  await button(professional, "Atenciones y notas").click();
  await professional.getByText(/Documentación a su cargo:.*1 pendientes/).waitFor();
  const completed = await submit(professional, "Concluir atención", `${path}/encounters/${encounter.id}/complete`);
  assert.equal(completed.status, "COMPLETED");
  await professional.getByText("Concluida", { exact: true }).waitFor();
  const record = await call(professional, path);
  assert(record.encounters[0].pendingNotes.some(item => item.id === pending.id && item.status === "DRAFT"));
  await label(professional, "Nota sintética").fill("Registro posterior íntegramente ficticio.");
  const late = await submit(professional, "Registrar borrador posterior", `${path}/encounters/${encounter.id}/notes`);
  assert.equal(late.status, "DRAFT");
  assert.equal(late.occurredAt, encounter.occurredAt);
  await professional.getByText(/Documentación a su cargo:.*2 pendientes/).waitFor();
  phase = "retirada de participación con el editor abierto";
  await label(intern, "Contenido del borrador").fill("Edición sintética sin autorización posterior.");
  await button(patient, "Consentimientos").click();
  const participation = patient.locator("article").filter({
    has: patient.getByRole("heading", { name: /Participación supervisada de pasante/ }),
  });
  await participation.getByRole("button", { name: "Retirar aceptación" }).click();
  await button(patient, "Confirmar retirada").click();
  await participation.getByRole("checkbox").waitFor();
  await call(intern, path, null, 404);
  await call(intern, `${path}/notes/${pending.id}`, { operation: "SUBMIT", version: pending.version }, 404);
  await intern.evaluate(() => window.dispatchEvent(new Event("focus")));
  await intern.getByRole("alert").filter({ hasText: /Acceso interrumpido/ }).waitFor();
  assert.equal(await intern.locator(".clinical-content, .clinical-text, textarea").count(), 0);
  await call(professional, path);
  // A template grant does not grant access to patient notes.
  phase = "plantillas sintéticas del centro";
  const endpoint = "clinical/note-templates";
  const formsUrl = `${api}/api/${endpoint}`;
  await call(professional, endpoint, undefined, 403);
  await call(intern, endpoint, undefined, 403);
  await button(coordinator, "Plantillas de notas").click();
  await button(coordinator, "Nueva plantilla").click();
  const trialName = "Seguimiento sintético " + mark;
  await label(coordinator, "Nombre de la plantilla").fill(trialName);
  await coordinator.getByLabel("Etiqueta del apartado").first().fill("Acuerdo ficticio");
  await coordinator.getByLabel("Obligatorio al enviar").first().check();
  await button(coordinator, "Añadir apartado").click();
  await coordinator.getByLabel("Etiqueta del apartado").last().fill("Revisión de ensayo");
  await coordinator.getByLabel("Tipo de respuesta").last().selectOption("select");
  await label(coordinator, "Opciones, una por línea").fill("Inicial\nPosterior");
  await button(coordinator, "Vista previa").click();
  await coordinator.getByRole("dialog").locator("p").filter({ hasText: trialName + " · v1" }).waitFor();
  await button(coordinator, "Cerrar vista previa").click();
  await button(coordinator, "Casos").click();
  await button(coordinator, "Seguir editando").click();
  assert.equal(await label(coordinator, "Nombre de la plantilla").inputValue(), trialName);
  await coordinator.getByLabel("Etiqueta del apartado").first().focus();
  await coordinator.keyboard.press("Tab");
  assert(await coordinator.getByLabel("Tipo de respuesta").first().evaluate(node => node === document.activeElement));
  await clinicalView(coordinator, "constructor", ".form-builder", true);

  let release;
  let firstSent;
  const sending = new Promise(resolve => { firstSent = resolve; });
  const responseGate = new Promise(resolve => { release = resolve; });
  let writes = 0;
  let refreshes = 0;
  await coordinator.route(formsUrl, async route => {
    if (route.request().method() === "POST") {
      writes++;
      const response = await route.fetch();
      assert.equal(response.status(), 201);
      if (writes === 1) {
        firstSent();
        await responseGate;
        return route.abort("failed");
      }
      return route.fulfill({ response });
    }
    refreshes++;
    if (refreshes === 1) return route.fulfill({ status: 503 });
    if (refreshes === 2) return route.fulfill({ json: [] });
    return route.continue();
  });
  await button(coordinator, "Guardar plantilla").click();
  await sending;
  try {
    await button(coordinator, "Casos").click();
    assert.equal(await label(coordinator, "Nombre de la plantilla").inputValue(), trialName);
    assert(await button(coordinator, "Guardar plantilla").isDisabled());
  } finally {
    release();
  }
  await button(coordinator, "Recuperar operación").click();
  await button(coordinator, "Reintentar lectura").click();
  await button(coordinator, "Reintentar lectura").click();
  // Integration tests can leave other drafts, published families and retired versions in this center.
  const versionCard = version => coordinator.locator("article.record").filter({
    has: heading(coordinator, `${trialName} · v${version}`),
  });
  const firstVersion = versionCard(1);
  await button(firstVersion, "Publicar versión").waitFor();
  assert.equal(writes, 2);
  assert.equal((await call(coordinator, endpoint)).filter(row => row.name === trialName).length, 1);
  await coordinator.unroute(formsUrl);
  await button(firstVersion, "Publicar versión").click();
  await submit(coordinator, "Confirmar publicación", endpoint);
  await coordinator.getByText("Versión publicada para nuevas notas.", { exact: true }).waitFor();
  await button(professional, "Documentos").click();
  await button(professional, "Atenciones y notas").click();
  await label(professional, "Formato de la nota").selectOption({ label: trialName + " · v1" });
  await label(professional, "Revisión de ensayo").selectOption("Inicial");
  const structured = await submit(professional, "Registrar borrador posterior", `${path}/encounters/${encounter.id}/notes`);
  const structuredCard = professional.locator(".clinical-note").filter({ hasText: trialName });
  await structuredCard.getByText(/Faltan apartados obligatorios/).waitFor();
  assert(await button(structuredCard, "Validar nota").isDisabled());
  await call(professional, `${path}/notes/${structured.id}`, { operation: "VALIDATE", version: 1 }, 400);
  await label(professional, "Acuerdo ficticio").fill("Seguimiento de ensayo.");
  await submit(professional, "Guardar borrador", `${path}/notes/${structured.id}`, structuredCard);
  await structuredCard.getByText("Revisión 2", { exact: true }).waitFor();
  await submit(professional, "Validar nota", `${path}/notes/${structured.id}`, structuredCard);
  await professional.getByText(/Acuerdo ficticio: Seguimiento de ensayo/).waitFor();
  phase = "edición de dos borradores por atención";
  // Use two encounters of the same case. Locate each editor by its stable
  // encounter, even when a reload changes the order or inserts a saved note.
  const nextHold = await call(reception, "agenda/appointments/hold", {
    caseId: care.id, professionalId: proId, startsAt: `${day}T15:00:00-05:00`, requestId: randomUUID(),
  });
  await call(reception, `agenda/appointments/${nextHold.id}/confirm`, { version: nextHold.version, requestId: randomUUID() });
  const nextEncounter = await call(professional, `${path}/encounters`, { appointmentId: nextHold.id });
  await button(professional, "Documentos").click();
  await button(professional, "Atenciones y notas").click();
  const draftForm = id => professional.locator(`.clinical-encounter[data-encounter="${id}"] form.clinical-new`);
  const first = draftForm(encounter.id);
  const second = draftForm(nextEncounter.id);
  const fillV1 = async (form, text, choice) => {
    await label(form, "Formato de la nota").selectOption({ label: trialName + " · v1" });
    await label(form, "Acuerdo ficticio").fill(text);
    await label(form, "Revisión de ensayo").selectOption(choice);
  };
  const createFirst = `${path}/encounters/${encounter.id}/notes`;
  const createSecond = `${path}/encounters/${nextEncounter.id}/notes`;
  const writesByEncounter = [];
  professional.on("request", request => {
    if (request.method() !== "POST") return;
    for (const url of [createFirst, createSecond]) {
      if (request.url() === `${api}/api/${url}`) writesByEncounter.push(url);
    }
  });

  await fillV1(first, "Primera respuesta ficticia", "Inicial");
  await fillV1(second, "Segunda respuesta ficticia", "Posterior");
  await button(professional, "Documentos").click();
  await button(professional, "Seguir escribiendo").click();
  const firstNote = await submit(professional, "Registrar borrador posterior", createFirst, first);
  await first.getByLabel("Nota sintética").waitFor();
  assert.deepEqual(writesByEncounter, [createFirst]);
  assert.equal(await label(second, "Acuerdo ficticio").inputValue(), "Segunda respuesta ficticia");
  assert.equal(await label(second, "Revisión de ensayo").inputValue(), "Posterior");
  const secondNote = await submit(professional, "Crear borrador", createSecond, second);
  await second.getByLabel("Nota sintética").waitFor();
  const reread = await call(professional, path);
  const savedIn = (id, note) => reread.encounters.find(item => item.id === id).notes.find(row => row.id === note.id);
  assert.deepEqual(savedIn(encounter.id, firstNote).answers, ["Primera respuesta ficticia", "Inicial"]);
  assert.deepEqual(savedIn(nextEncounter.id, secondNote).answers, ["Segunda respuesta ficticia", "Posterior"]);
  assert.deepEqual(writesByEncounter, [createFirst, createSecond]);

  await fillV1(first, "Escritura confirmada ficticia", "Inicial");
  await fillV1(second, "Otra nota pendiente de ensayo", "Posterior");
  await professional.route(recordUrl, route => route.fulfill({ status: 503 }), { times: 1 });
  await submit(professional, "Registrar borrador posterior", createFirst, first);
  await button(professional, "Reintentar lectura del expediente").click();
  await first.getByLabel("Nota sintética").waitFor();
  assert.deepEqual(writesByEncounter, [createFirst, createSecond, createFirst]);
  assert.equal(await label(second, "Acuerdo ficticio").inputValue(), "Otra nota pendiente de ensayo");
  assert.equal(await label(second, "Revisión de ensayo").inputValue(), "Posterior");
  const beforeChange = await call(professional, path);
  await button(firstVersion, "Nueva versión").click();
  await coordinator.getByLabel("Etiqueta del apartado").first().fill("Acuerdo revisado");
  await submit(coordinator, "Guardar plantilla", endpoint);
  await button(versionCard(2), "Publicar versión").click();
  await submit(coordinator, "Confirmar publicación", endpoint);
  await firstVersion.getByText("Retirada", { exact: true }).waitFor();
  await versionCard(2).getByText("Publicada", { exact: true }).waitFor();
  const afterChange = await call(professional, path);
  assert.deepEqual(afterChange.encounters, beforeChange.encounters);
  assert.equal(afterChange.templates.find(row => row.name === trialName).version, 2);
  phase = "publicación con un borrador anterior pendiente";
  // Publish from the coordinator session while this professional is writing
  // v1. A rejected create and an unrelated EDIT must both preserve local v1.
  const oldDraft = professional.locator(".clinical-note").filter({ has: professional.locator('input[value="Primera respuesta ficticia"]') });
  const staleResponse = professional.waitForResponse(r => r.url() === `${api}/api/${createSecond}` && r.request().method() === "POST");
  await button(second, "Crear borrador").click();
  assert.equal((await staleResponse).status(), 404);
  const warning = second.getByRole("alert").filter({ hasText: /ya no admite notas nuevas/ });
  await warning.waitFor();
  assert(await button(second, "Crear borrador").isDisabled());
  assert.equal(await label(second, "Acuerdo ficticio").inputValue(), "Otra nota pendiente de ensayo");
  assert.equal(await label(second, "Revisión de ensayo").inputValue(), "Posterior");

  await label(first, "Formato de la nota").selectOption({ label: trialName + " · v2" });
  await label(first, "Acuerdo revisado").fill("Contenido ficticio de la primera atención.");
  await label(oldDraft, "Acuerdo ficticio").fill("Edición sobre el formato publicado original.");
  const updated = await submit(professional, "Guardar borrador", `${path}/notes/${firstNote.id}`, oldDraft);
  assert.equal(updated.templateId, firstNote.templateId);
  await professional.locator('.clinical-note input[value="Edición sobre el formato publicado original."]').waitFor();
  assert.equal(await label(second, "Acuerdo ficticio").inputValue(), "Otra nota pendiente de ensayo");
  assert.equal(await label(first, "Acuerdo revisado").inputValue(), "Contenido ficticio de la primera atención.");
  assert.equal(await label(second, "Revisión de ensayo").inputValue(), "Posterior");
  await clinicalView(professional, "borrador-retirado", `.clinical-encounter[data-encounter="${nextEncounter.id}"] .clinical-new`, true);
  const version2 = { label: trialName + " · v2" };
  professional.once("dialog", dialog => dialog.dismiss());
  await label(second, "Formato de la nota").selectOption(version2);
  assert.equal(await label(second, "Acuerdo ficticio").inputValue(), "Otra nota pendiente de ensayo");
  professional.once("dialog", dialog => dialog.accept());
  await label(second, "Formato de la nota").selectOption(version2);
  assert.equal(await label(second, "Acuerdo revisado").inputValue(), "");
  assert.equal(await label(second, "Revisión de ensayo").inputValue(), "");
  await label(second, "Acuerdo revisado").fill("Otra respuesta de la segunda atención.");
  const v2 = await submit(professional, "Crear borrador", createSecond, second);
  await label(second, "Nota sintética").waitFor();
  assert.equal(await label(first, "Acuerdo revisado").inputValue(), "Contenido ficticio de la primera atención.");
  const finalRecord = await call(professional, path);
  const inSecond = finalRecord.encounters.find(item => item.id === nextEncounter.id).notes;
  assert.equal(inSecond.length, 2);
  assert.deepEqual(inSecond.find(row => row.id === v2.id).answers, ["Otra respuesta de la segunda atención.", ""]);
  assert.equal(inSecond.find(row => row.id === v2.id).template.version, 2);
  assert.deepEqual(inSecond.find(row => row.id === secondNote.id).answers, ["Segunda respuesta ficticia", "Posterior"]);
  assert.equal(inSecond.find(row => row.id === secondNote.id).template.version, 1);
  assert.deepEqual(writesByEncounter, [createFirst, createSecond, createFirst, createSecond, createSecond]);
  await professional.getByText(/Acuerdo ficticio: Seguimiento de ensayo/).waitFor();
  await clinicalView(professional, "historia-versionada", ".clinical-content");
  phase = "recepción de derechos por centro";
  await verifyRights({ api, patient, actors, session, submit, button, call });
  console.log("Chromium · recepción de derechos y seguimiento sintético verificados.");
  console.log("Chromium escritorio y viewport móvil: consentimiento anterior retirable, expediente, supervisión, descarga privada y cierre con documentación pendiente verificados.");
} catch (error) {
  console.error(`Falló el recorrido sintético en la etapa ${phase}.`);
  throw error;
} finally {
  await browser.close();
}
