import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { prisma } from "@fbe/database";
import { chromium, devices } from "playwright";

const web = process.env.WEB_ORIGIN ?? "http://localhost:3000";
const api = process.env.BETTER_AUTH_URL ?? "http://localhost:3001";
assert([web, api].every(value => /^http:\/\/localhost:\d+$/.test(value)) && process.env.SYNTHETIC_DATA_ONLY === "true");
assert(process.env.APP_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(process.env.DATABASE_URL).hostname));
const evidence = process.env.FBE_JOURNEY_EVIDENCE_DIR;
const fixture = JSON.parse(await readFile(process.env.FBE_JOURNEY_FIXTURE ?? ".local/demo-credentials.json", "utf8"));
assert(fixture.synthetic);
const { actors } = fixture;
const browser = await chromium.launch();
const localDay = (days) => new Date(Date.now() - 18_000_000 + days * 86_400_000).toISOString().slice(0, 10);
const priorDay = localDay(1);
const today = localDay(2);
const priorText = "Nota anterior ficticia. Se acordó retomar el ejercicio de respiración de prueba.";
const priorCorrection = "Adenda ficticia: el acuerdo corregido es practicar una pausa breve.";
const initialText = "Borrador sintético. Revisamos los acuerdos de la consulta anterior y practicamos una pausa.";
const editText = `${initialText} Próxima sesión: revisar el ejercicio ficticio.`;
const button = (page, name) => page.getByRole("button", { name, exact: true });
const heading = (page, name) => page.getByRole("heading", { name, exact: true });
const note = page => page.getByRole("textbox", { name: "Contenido de la nota" });
let phase = "sesiones y citas sintéticas";

async function signIn(actor, viewport) {
  const page = await browser.newPage(viewport);
  await page.goto(web);
  await page.getByLabel("Correo sintético").fill(actor.email);
  await page.getByLabel("Contraseña").fill(actor.password);
  await button(page, "Iniciar sesión").click();
  if (actor.totpSecret) {
    await page.getByLabel("Código TOTP").fill(await createOTP(base32.decode(actor.totpSecret)).totp());
    await button(page, "Verificar").click();
  }
  await button(page, "Casos").waitFor();
  return page;
}

async function call(page, path, data, status = data ? 201 : 200) {
  const response = await page.request.fetch(`${api}/api/${path}`, {
    method: data ? "POST" : "GET", headers: { origin: web }, ...(data ? { data } : {}),
  });
  assert.equal(response.status(), status, path.split("/")[0]);
  return status === 200 || status === 201 ? response.json() : null;
}

async function book(reception, caseId, professionalId, day, time) {
  const hold = await call(reception, "agenda/appointments/hold", {
    caseId, professionalId, startsAt: `${day}T${time}:00-05:00`, requestId: randomUUID(),
  });
  return call(reception, `agenda/appointments/${hold.id}/confirm`, { version: hold.version, requestId: randomUUID() });
}

async function capture(page, name) {
  if (!evidence) return;
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: join(evidence, `${name}.png`), fullPage: true });
}

async function loseCreationResponse(page, routePattern, afterCommit = async () => {}) {
  let committed;
  let failure;
  const handler = async route => {
    if (route.request().method() !== "POST") return route.continue();
    try {
      const response = await route.fetch();
      assert.equal(response.status(), 201, "La creación debe confirmarse antes de perder la respuesta");
      committed = await response.json();
      await afterCommit(committed);
    } catch (error) {
      failure = error;
    }
    await route.abort("failed");
  };
  await page.route(routePattern, handler);
  return async () => {
    await page.unroute(routePattern, handler);
    if (failure) throw failure;
    assert(committed, "El corte debe producirse después del commit de la nota");
    return committed;
  };
}

async function checkBrand(page, theme) {
  const brand = page.getByRole("img", { name: "Fundación para el Bienestar Emocional", exact: true });
  await brand.waitFor();
  const expected = theme === "concentracion" || theme === "mobile" ? "colibri.png" : "logotipo.png";
  await brand.evaluate(async (img, name) => {
    await img.decode();
    if (!img.src.endsWith(name) || img.naturalWidth === 0) throw new Error("El logotipo aprobado no cargó");
  }, expected);
  assert(await page.evaluate(async () => {
    const sans = await document.fonts.load('600 16px "Atkinson Hyperlegible Next"', "Preparación");
    const mono = await document.fonts.load('600 16px "Atkinson Hyperlegible Mono"', "10:00");
    return sans.length > 0 && mono.length > 0 && [...sans, ...mono].every(face => face.status === "loaded") &&
      getComputedStyle(document.querySelector(".journey-day")).fontFamily.includes("Atkinson Hyperlegible Next") &&
      getComputedStyle(document.querySelector(".journey-clock")).fontFamily.includes("Atkinson Hyperlegible Mono");
  }));
}

async function selectTestDay(page) {
  await heading(page, "Mi jornada").waitFor();
  await button(page, "Día siguiente").click();
  await button(page, "Día siguiente").click();
  await heading(page, "Próxima consulta").waitFor();
}

async function openNote(page, caseCode) {
  if (caseCode) await page.getByRole("button", { name: new RegExp(`(?:Abrir atención|Continuar borrador) · ${caseCode} ·`) }).click();
  else await button(page, "Preparar consulta").click();
  const selectedTab = page.getByRole("tab", { name: "Nota de la sesión" });
  await selectedTab.waitFor();
  const opensDraftDirectly = await selectedTab.getAttribute("aria-selected") === "true";
  if (!opensDraftDirectly) await button(page, "Pasar a la nota").click();
  return opensDraftDirectly;
}

try {
  if (evidence) await mkdir(evidence, { recursive: true, mode: 0o700 });
  const reception = await signIn(actors.reception);
  const coordinator = await signIn(actors.clinicalCoordinator);
  const professional = await signIn(actors.professional, { viewport: { width: 1440, height: 920 } });
  const other = await signIn(actors.professionalB);
  const proId = actors.professional.accountId;
  const service = await call(reception, "agenda/catalog/services", {
    name: "Consulta psicológica ficticia", enabled: true, durationMinutes: 50, marginMinutes: 10, modalities: ["IN_PERSON"],
  });
  await call(reception, "agenda/catalog/eligibility", { serviceId: service.id, professionalId: proId, enabled: true });
  await call(reception, "agenda/catalog/tariffs", { serviceId: service.id, currency: "USD", amountMinor: 2000 });
  for (const day of [priorDay, today]) {
    await call(reception, "agenda/catalog/hours", {
      professionalId: proId, weekday: new Date(`${day}T12:00:00Z`).getUTCDay() || 7,
      opensMinute: 480, closesMinute: 1100, enabled: true,
    });
  }
  const makeCase = async personId => {
    const item = await call(reception, "cases", { personId, serviceId: service.id, modality: "IN_PERSON" });
    await call(reception, `cases/${item.id}/assignments`, { professionalId: proId });
    await call(coordinator, `clinical/cases/${item.id}/grants`, { accountId: proId, function: "TREATING_PROFESSIONAL" });
    return item;
  };
  const care = await makeCase(actors.clinicalPatient.personId);
  const otherCare = await makeCase(actors.patient.personId);
  const path = `clinical/cases/${care.id}`;
  const consent = (await call(professional, `${path}/consents`)).templates.find(template => template.purpose === "CARE");
  await call(professional, `${path}/consents`, { templateId: consent.id, medium: "STAFF_WITNESSED", confirmed: true });
  const previous = await book(reception, care.id, proId, priorDay, "10:00");
  const selected = await book(reception, care.id, proId, today, "10:00");
  await book(reception, otherCare.id, proId, today, "12:00");
  const earlier = await call(professional, `${path}/encounters`, { appointmentId: previous.id });
  const antecedent = await call(professional, `${path}/encounters/${earlier.id}/notes`, { narrative: priorText });
  await call(professional, `${path}/notes/${antecedent.id}`, { operation: "VALIDATE", version: antecedent.version });
  await call(professional, `${path}/notes/${antecedent.id}/addenda`, {
    reason: "Corrección ficticia del acuerdo", narrative: priorCorrection,
  });
  await call(professional, `${path}/encounters/${earlier.id}/complete`, {});
  const unseen = await call(professional, `${path}/encounters/${earlier.id}/notes`, { narrative: "Borrador anterior que debe quedar fuera de Preparación." });
  await call(other, path, undefined, 404);
  const journeyRoute = `agenda/appointments/journey?start=${today}T05:00:00Z&end=${localDay(3)}T05:00:00Z`;
  assert.deepEqual((await call(other, `${journeyRoute}&professionalId=${proId}`)).appointments, []);
  await call(reception, journeyRoute, undefined, 403);
  const visible = (await call(professional, journeyRoute)).appointments;
  const attendee = visible.find(item => item.id === selected.id);
  assert.equal(attendee.caseCode, care.referenceCode);
  assert.equal(attendee.patientName, "Paciente de Expediente Sintético");
  assert(!JSON.stringify(visible).includes(priorText));

  phase = "jornada, preparación y nota en los tres temas";
  await selectTestDay(professional);
  for (const [theme, name] of [["institucional", "Institucional"], ["concentracion", "Concentración"], ["energia", "Energía"]]) {
    await button(professional, name).click();
    await checkBrand(professional, theme);
    const prepare = button(professional, "Preparar consulta");
    await prepare.focus();
    await professional.keyboard.press("Shift+Tab");
    await professional.keyboard.press("Tab");
    assert(await prepare.evaluate(el => el === document.activeElement && el.matches(":focus-visible") &&
      getComputedStyle(el).outlineWidth === "2px" && getComputedStyle(el).outlineOffset === "2px"));
    await capture(professional, `${theme}-jornada`);
    await professional.keyboard.press("Enter");
    await professional.getByText("Ver nota anterior", { exact: true }).click();
    await professional.getByText(priorText, { exact: true }).waitFor();
    await professional.getByText(priorCorrection, { exact: true }).waitFor();
    assert.equal(await professional.getByText(unseen.narrative, { exact: true }).count(), 0);
    await capture(professional, `${theme}-preparacion`);
    await button(professional, "Pasar a la nota").click();
    await note(professional).fill(initialText);
    // Tab selection is tested from the tab itself so typing keys stay with the editor.
    await professional.getByRole("tab", { name: "Nota de la sesión" }).focus();
    await professional.keyboard.press("ArrowLeft");
    assert.equal(await professional.getByRole("tab", { name: "Preparación" }).getAttribute("aria-selected"), "true");
    await professional.keyboard.press("ArrowRight");
    assert.equal(await note(professional).inputValue(), initialText);
    await capture(professional, `${theme}-nota`);
    if (theme !== "energia") {
      await button(professional, "Volver a Mi jornada").click();
      await button(professional, "Descartar cambios").click();
      await heading(professional, "Mi jornada").waitFor();
    }
  }
  for (const name of ["Institucional", "Concentración", "Energía"]) {
    await button(professional, name).click();
    assert.equal(await note(professional).inputValue(), initialText);
    await heading(professional, attendee.patientName).waitFor();
  }
  assert(!(await call(professional, path)).encounters.some(item => item.appointmentId === selected.id));

  phase = "guardar, continuar, descartar y reabrir el caso correcto";
  await button(professional, "Volver a Mi jornada").click();
  await button(professional, "Seguir escribiendo").click();
  assert.equal(await note(professional).inputValue(), initialText);
  await button(professional, "Volver a Mi jornada").click();
  const creationRoute = new RegExp(`/api/${path}/encounters/[^/]+/notes$`);
  const firstLostResponse = await loseCreationResponse(professional, creationRoute);
  await button(professional, "Guardar y salir").click();
  await professional.getByRole("alert").filter({ hasText: /no fue posible conectar/i }).waitFor();
  const firstCommitted = await firstLostResponse();
  assert.equal(await note(professional).inputValue(), initialText);
  await professional.route(`${api}/api/${path}`, route => route.fulfill({ status: 503 }), { times: 1 });
  await button(professional, "Guardar y salir").click();
  await button(professional, "Seguir escribiendo").click();
  await button(professional, "Reintentar lectura").click();
  await professional.getByText("Borrador guardado.", { exact: true }).waitFor();
  assert.equal(await note(professional).inputValue(), initialText);
  await button(professional, "Volver a Mi jornada").click();
  await heading(professional, "Mi jornada").waitFor();
  const stored = (await call(professional, path)).encounters.find(item => item.appointmentId === selected.id);
  assert.equal(stored.notes.length, 1);
  assert.equal(stored.notes[0].id, firstCommitted.id);
  assert.equal(stored.notes[0].version, 1);
  assert.equal(stored.notes[0].narrative, initialText);
  const replay = await call(professional, `${path}/encounters/${stored.id}/notes`, { draftId: stored.notes[0].id, narrative: initialText });
  assert.equal(replay.id, stored.notes[0].id);
  assert.equal((await call(professional, path)).encounters.find(item => item.id === stored.id).notes.length, 1);
  await call(professional, `${path}/encounters/${earlier.id}/notes`, { draftId: replay.id, narrative: initialText }, 404);

  assert.equal(await openNote(professional, care.referenceCode), true);
  assert.equal(await note(professional).inputValue(), initialText);
  for (const theme of ["Institucional", "Concentración", "Energía"]) {
    await button(professional, theme).click();
    const text = `${initialText} Prueba de guardado en ${theme}.`;
    await note(professional).fill(text);
    await button(professional, "Guardar borrador").click();
    await professional.getByText("Borrador guardado", { exact: true }).waitFor();
    await button(professional, "Volver a Mi jornada").click();
    assert.equal(await openNote(professional, care.referenceCode), true);
    assert.equal(await note(professional).inputValue(), text);
  }
  await note(professional).fill(editText);
  await button(professional, "Guardar borrador").click();
  await professional.getByText("Borrador guardado", { exact: true }).waitFor();
  assert.equal(await note(professional).inputValue(), editText);
  await note(professional).fill("Texto ficticio que se descartará.");
  await button(professional, "Casos").click();
  await button(professional, "Descartar cambios").click();
  await heading(professional, "Casos autorizados").waitFor();
  await button(professional, "Mi jornada").click();
  await selectTestDay(professional);
  await openNote(professional, otherCare.referenceCode);
  assert.equal(await note(professional).inputValue(), "");
  await note(professional).fill("Texto de prueba sin consentimiento vigente.");
  await button(professional, "Guardar borrador").click();
  await professional.getByRole("alert").filter({ hasText: /evidencia vigente/i }).waitFor();
  assert.equal(await note(professional).inputValue(), "Texto de prueba sin consentimiento vigente.");
  await button(professional, "Volver a Mi jornada").click();
  await button(professional, "Descartar cambios").click();
  await openNote(professional, care.referenceCode);
  assert.equal(await note(professional).inputValue(), editText);
  await call(other, `${path}/notes/${stored.notes[0].id}`, { operation: "EDIT", version: 2, narrative: "Edición no autorizada." }, 404);

  phase = "concluir con documentación pendiente, validar y añadir adenda";
  const scratchText = "Apuntes ficticios que requieren aviso antes de concluir.";
  await professional.getByRole("tab", { name: "Preparación" }).click();
  await professional.getByLabel("Mis apuntes para empezar").fill(scratchText);
  await professional.getByRole("tab", { name: "Nota de la sesión" }).click();
  await button(professional, "Concluir atención").click();
  await professional.getByRole("dialog").getByText(/apuntes de preparación.*se eliminarán al concluir/i).waitFor();
  await button(professional, "Volver a la nota").click();
  assert.equal((await call(professional, path)).encounters.find(item => item.id === stored.id).status, "OPEN");
  await professional.getByRole("tab", { name: "Preparación" }).click();
  assert.equal(await professional.getByLabel("Mis apuntes para empezar").inputValue(), scratchText);
  await professional.getByRole("tab", { name: "Nota de la sesión" }).click();
  await button(professional, "Concluir atención").click();
  await professional.getByRole("dialog").getByText(/apuntes de preparación.*se eliminarán al concluir/i).waitFor();
  await button(professional, "Concluir con documentación pendiente").click();
  await heading(professional, "Mi jornada").waitFor();
  await openNote(professional, care.referenceCode);
  await professional.getByText("Atención concluida. Documentación pendiente.").waitFor();
  assert.equal(await professional.locator(".journey-note-meta").count(), 1);
  assert.equal(await note(professional).inputValue(), editText);
  await button(professional, "Validar nota").click();
  await professional.getByRole("status").filter({ hasText: "Nota validada" }).waitFor();
  assert.equal(await professional.locator(".journey-note-meta").count(), 1);
  assert.equal(await professional.getByText(/^La nota está cerrada\./).count(), 1);
  await professional.getByText("Añadir adenda", { exact: true }).click();
  await professional.getByLabel("Motivo de la adenda").fill("Aclaración de prueba");
  await professional.getByLabel("Texto añadido").fill("Corrección ficticia registrada como adenda.");
  await button(professional, "Guardar adenda").click();
  await professional.getByText("Corrección ficticia registrada como adenda.", { exact: true }).waitFor();
  const result = (await call(professional, path)).encounters.find(item => item.id === stored.id);
  assert.equal(result.status, "COMPLETED");
  assert.equal(result.notes[0].narrative, editText);
  assert.equal(result.notes[0].status, "VALIDATED");
  assert.equal(result.notes[0].addenda.length, 1);

  phase = "vista móvil con logo compacto";
  const mobile = await signIn(actors.professional, devices["iPhone 13"]);
  await selectTestDay(mobile);
  await checkBrand(mobile, "mobile");
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth === window.innerWidth));
  await capture(mobile, "movil-jornada");
  await openNote(mobile, care.referenceCode);
  await mobile.getByText(editText, { exact: true }).waitFor();
  assert(await mobile.evaluate(() => document.documentElement.scrollWidth === window.innerWidth));
  await capture(mobile, "movil-nota");

  phase = "reintento de creación con respuesta perdida y edición en otra sesión";
  const raceAppointment = await book(reception, care.id, proId, today, "14:00");
  await button(professional, "Volver a Mi jornada").click();
  await button(professional, `Abrir atención · ${care.referenceCode} · 14:00`).click();
  await button(professional, "Pasar a la nota").click();
  const localText = "Borrador ficticio original cuya respuesta se pierde.";
  const concurrentText = "Edición ficticia posterior guardada desde otra sesión.";
  await note(professional).fill(localText);
  let concurrent;
  const lostConcurrentResponse = await loseCreationResponse(professional, creationRoute, async created => {
    concurrent = await call(mobile, `${path}/notes/${created.id}`, {
      operation: "EDIT", version: created.version, narrative: concurrentText,
    });
  });
  await button(professional, "Guardar borrador").click();
  await professional.getByRole("alert").filter({ hasText: /no fue posible conectar/i }).waitFor();
  const lostConcurrent = await lostConcurrentResponse();
  assert.equal(concurrent.version, 2);
  assert.equal(await note(professional).inputValue(), localText);
  await button(professional, "Guardar borrador").click();
  await professional.getByRole("alert").filter({ hasText: /el registro cambió/i }).waitFor();
  assert.equal(await note(professional).inputValue(), localText);
  const preserved = (await call(mobile, path)).encounters.find(item => item.appointmentId === raceAppointment.id);
  assert.equal(preserved.notes.length, 1);
  assert.equal(preserved.notes[0].id, lostConcurrent.id);
  assert.equal(preserved.notes[0].version, concurrent.version);
  assert.equal(preserved.notes[0].narrative, concurrentText);
  await button(professional, "Volver a Mi jornada").click();
  await button(professional, "Descartar cambios").click();
  await button(professional, `Continuar borrador · ${care.referenceCode} · 14:00`).click();
  assert.equal(await note(professional).inputValue(), concurrentText);
  phase = "revocación de membresía con el expediente abierto";
  const me = await call(professional, "me");
  assert.equal(me.accountId, proId);
  // Only touch the synthetic fixture in the same local database as this journey.
  await prisma.appointment.findFirstOrThrow({
    where: { id: raceAppointment.id, professionalId: proId, careCase: { synthetic: true, centerId: me.centerId } },
    select: { id: true },
  });
  const membership = { centerId: me.centerId, accountId: proId, personId: me.personId };
  const revokedAt = new Date();
  const revoked = await prisma.centerMembership.updateMany({
    where: { ...membership, status: "ACTIVE" }, data: { status: "REVOKED", revokedAt },
  });
  assert.equal(revoked.count, 1);
  try {
    await note(professional).fill("Prueba sintética que no debe guardarse tras retirar la membresía.");
    const denied = professional.waitForResponse(response =>
      response.url() === `${api}/api/${path}/notes/${concurrent.id}` && response.request().method() === "POST");
    await button(professional, "Guardar borrador").click();
    const response = await denied;
    assert.equal(response.status(), 403);
    assert.equal((await response.json()).code, "CENTER_MEMBERSHIP_REQUIRED");
    await professional.getByRole("alert").filter({ hasText: /membresía en este centro no está activa/i }).waitFor();
    assert.equal(await professional.locator(".journey-consultation, #session-note").count(), 0);
    assert.equal(await professional.getByText(attendee.patientName, { exact: true }).count(), 0);
    assert.equal(await professional.getByText(priorText, { exact: true }).count(), 0);
    await button(professional, "Cerrar sesión").waitFor();
  } finally {
    const restored = await prisma.centerMembership.updateMany({
      where: { ...membership, status: "REVOKED", revokedAt }, data: { status: "ACTIVE", revokedAt: null },
    });
    assert.equal(restored.count, 1);
  }
  await button(professional, "Volver a comprobar el acceso").click();
  await heading(professional, "Mi jornada").waitFor();
  assert.equal((await call(professional, "me")).accountId, proId);
  const recovered = (await call(professional, path)).encounters.find(item => item.appointmentId === raceAppointment.id);
  assert.equal(recovered.notes[0].narrative, concurrentText);
  assert.equal(recovered.notes[0].version, concurrent.version);
  console.log("Jornada sintética verificada contra la API: temas, teclado, móvil, borrador, reintento, concurrencia, cierre, adendas y revocación.");
} catch (error) {
  console.error(`Falló el recorrido sintético en la etapa ${phase}.`);
  if (process.env.FBE_JOURNEY_DEBUG === "true") console.error(error.stack);
  process.exitCode = 1;
} finally {
  await browser.close();
  await prisma.$disconnect();
}
