import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import { chromium, devices } from "playwright";

const web = process.env.WEB_ORIGIN ?? "http://localhost:3000";
const api = process.env.BETTER_AUTH_URL ?? "http://localhost:3001";
assert([web, api].every(value => /^http:\/\/localhost:\d+$/.test(value)) && process.env.SYNTHETIC_DATA_ONLY === "true");
const fixture = JSON.parse(await readFile(process.env.FBE_PATIENT_FIXTURE ?? ".local/demo-credentials.json", "utf8"));
assert(fixture.synthetic);
const { actors } = fixture;
const evidenceDir = process.env.FBE_PATIENT_EVIDENCE_DIR;
const browser = await chromium.launch();
const day = offset => new Date(Date.now() - 18_000_000 + offset * 86_400_000).toISOString().slice(0, 10);
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
const money = (amountMinor) => ({ amountMinor, currency: "USD" });
const marker = randomUUID().slice(0, 6);
const serviceName = "Consulta psicológica sintética";
const proof = Buffer.from("Comprobante ficticio del portal. Uso exclusivo en la prueba sintética.\n");
const receiptStatus = "Pago declarado · pendiente de revisión";
let phase = "identidades y agenda fuera de la primera semana";

async function login(actor, mobile = false) {
  const page = await browser.newPage(mobile ? { ...devices["iPhone 13"], timezoneId: "Pacific/Auckland" } : undefined);
  await page.goto(web);
  await page.getByLabel("Correo sintético").fill(actor.email);
  await page.getByLabel("Contraseña").fill(actor.password);
  await button(page, "Iniciar sesión").click();
  if (actor.totpSecret) {
    await page.getByLabel("Código TOTP").fill(await createOTP(base32.decode(actor.totpSecret)).totp());
    await button(page, "Verificar").click();
  }
  await button(page, mobile ? "Mi cita" : "Casos").waitFor();
  return page;
}

async function request(page, path, data, expected = data ? 201 : 200) {
  const response = await page.request.fetch(`${api}/api/${path}`, {
    method: data ? "POST" : "GET", headers: { origin: web }, ...(data ? { data } : {}),
  });
  assert.equal(response.status(), expected, path.split("/")[0]);
  return expected >= 400 ? undefined : response.json();
}

function command(page, action, fields, status = 201) {
  return request(page, "economy/commands", { action, requestId: randomUUID(), ...fields }, status);
}

async function book(page, caseId, professionalId, start, time) {
  const held = await request(page, "agenda/appointments/hold", {
    caseId, professionalId, startsAt: `${start}T${time}:00-05:00`, requestId: randomUUID(),
  });
  return request(page, `agenda/appointments/${held.id}/confirm`, { version: held.version, requestId: randomUUID() });
}

async function submit(scope, page, name, path) {
  const pending = page.waitForResponse(item => item.url() === `${api}/api/${path}` && item.request().method() === "POST");
  await button(scope, name).click();
  const response = await pending;
  assert.equal(response.status(), 201);
  return response.json();
}

async function capture(page, name) {
  if (!evidenceDir) return;
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: join(evidenceDir, `${name}-ventana.png`) });
  await page.screenshot({
    path: join(evidenceDir, `${name}.png`), fullPage: true, style: ".patient-tabs { position: static; }",
  });
}

async function checkMedia(page) {
  const logo = page.locator(".patient-brand img");
  await logo.evaluate(async img => {
    await img.decode();
    if (!img.src.endsWith("/fundacion/colibri.png") || !img.naturalWidth) throw new Error("Logotipo no disponible");
  });
  assert(await page.evaluate(async () => {
    const sans = await document.fonts.load('600 16px "Atkinson Hyperlegible Next"', "Próxima cita");
    const mono = await document.fonts.load('600 16px "Atkinson Hyperlegible Mono"', "10:00");
    return sans.length > 0 && mono.length > 0 && [...sans, ...mono].every(face => face.status === "loaded") &&
      getComputedStyle(document.querySelector(".patient-portal")).fontFamily.includes("Atkinson Hyperlegible Next") &&
      getComputedStyle(document.querySelector(".patient-time")).fontFamily.includes("Atkinson Hyperlegible Mono") &&
      document.documentElement.scrollWidth === window.innerWidth;
  }));
}

function moneyText(cents) {
  return new RegExp(`^USD\\s+${Math.floor(cents / 100)}[,.]${String(cents % 100).padStart(2, "0")}$`);
}

function portalBalance(page, cents) {
  return page.getByRole("region", { name: "Saldo de la consulta" }).locator(".patient-balance dd")
    .filter({ hasText: moneyText(cents) }).waitFor();
}

try {
  if (evidenceDir) await mkdir(evidenceDir, { recursive: true, mode: 0o700 });
  const reception = await login(actors.reception);
  const finance = await login(actors.finance);
  const professional = await login(actors.professionalB);
  const proId = actors.professionalB.accountId;
  const service = await request(reception, "agenda/catalog/services", {
    name: serviceName, enabled: true, durationMinutes: 50, marginMinutes: 10, modalities: ["ONLINE"],
  });
  await request(reception, "agenda/catalog/eligibility", { serviceId: service.id, professionalId: proId, enabled: true });
  await request(reception, "agenda/catalog/tariffs", { serviceId: service.id, ...money(2000) });
  const dates = [day(1), day(4), day(12), day(15)];
  const weekdays = new Set(dates.map(value => new Date(`${value}T12:00:00Z`).getUTCDay() || 7));
  for (const weekday of weekdays) {
    await request(reception, "agenda/catalog/hours", {
      professionalId: proId, weekday, opensMinute: 480, closesMinute: 1100, enabled: true,
    });
  }
  const makeCase = async personId => {
    const item = await request(reception, "cases", { personId, serviceId: service.id, modality: "ONLINE" });
    await request(reception, `cases/${item.id}/assignments`, { professionalId: proId });
    return item;
  };
  const care = await makeCase(actors.patient.personId);
  const otherCare = await makeCase(actors.clinicalPatient.personId);
  const otherBooking = await book(reception, otherCare.id, proId, dates[0], "08:30");
  const cancelled = await book(reception, care.id, proId, dates[1], "11:00");
  const unrelatedDebt = await command(reception, "OBLIGATION", { appointmentId: cancelled.id });
  await request(reception, `agenda/appointments/${cancelled.id}/cancel`, {
    version: cancelled.version, party: "ADMINISTRATIVE", reason: "Cancelación sintética", requestId: randomUUID(),
  });
  const original = await book(reception, care.id, proId, dates[2], "12:00");
  const appointment = await request(reception, `agenda/appointments/${original.id}/reschedule`, {
    professionalId: proId, startsAt: `${dates[3]}T10:00:00-05:00`, reason: "Reprogramación sintética",
    version: original.version, requestId: randomUUID(),
  });

  const patient = await login(actors.patient, true);
  const otherPatient = await login(actors.clinicalPatient, true);
  const summaryRoute = "portal/next-appointment";
  const summary = await request(patient, summaryRoute);
  assert.equal(summary.appointment.id, appointment.id);
  assert.deepEqual(new Set(summary.changes.map(item => item.id)), new Set([original.id, cancelled.id]));
  assert.equal((await request(otherPatient, summaryRoute)).appointment.id, otherBooking.id);
  await request(finance, summaryRoute, undefined, 404);
  const next = patient.getByRole("region", { name: "Próxima cita" });
  await next.getByText("10:00", { exact: true }).waitFor();
  assert.equal(await next.getByText("10:00", { exact: true }).getAttribute("datetime"), appointment.startsAt);
  await next.getByText("Profesional B Sintético", { exact: true }).waitFor();
  await next.getByText(serviceName, { exact: true }).waitFor();
  await next.getByText("Nuevo horario confirmado", { exact: true }).waitFor();
  assert((await request(patient, "economy")).obligations.some(item => item.id === unrelatedDebt.id));
  await next.getByText("Saldo aún no registrado", { exact: true }).waitFor();
  await next.getByText("El acceso a la videoconsulta no está disponible.", { exact: true }).waitFor();
  await patient.getByText("Cita cancelada", { exact: true }).waitFor();

  phase = "marca, foco y saldo real en tres temas";
  const obligation = await command(reception, "OBLIGATION", { appointmentId: original.id });
  await button(patient, "Actualizar cita").click();
  await next.getByText(/^USD\s+20[,.]00$/).waitFor();
  for (const [key, title] of [["institucional", "Institucional"], ["concentracion", "Concentración"], ["energia", "Energía"]]) {
    await button(patient, title).tap();
    assert.equal(await patient.locator(".patient-portal").getAttribute("data-theme"), key);
    await checkMedia(patient);
    const refresh = button(patient, "Actualizar cita");
    await refresh.focus();
    await patient.keyboard.press("Shift+Tab");
    await patient.keyboard.press("Tab");
    assert(await refresh.evaluate(node => document.activeElement === node && node.matches(":focus-visible") &&
      getComputedStyle(node).outlineWidth === "2px" && getComputedStyle(node).outlineOffset === "2px"));
    await capture(patient, `${key}-cita`);
  }
  await patient.setViewportSize({ width: 320, height: 844 });
  await checkMedia(patient);
  await capture(patient, "cita-320");
  await patient.setViewportSize({ width: 390, height: 844 });
  await button(patient, "Mi cuenta").tap();
  await portalBalance(patient, 2000);
  await button(patient, "Declarar un pago").tap();
  const input = patient.getByLabel("¿Cuánto pagó? (dólares)");
  await input.fill("10,001");
  await button(patient, "Enviar para revisión").tap();
  await patient.getByRole("alert").filter({ hasText: /hasta dos decimales/ }).waitFor();

  phase = "declaración desde móvil, respuesta perdida e idempotencia";
  const sent = [];
  let firstReceipt;
  const url = `${api}/api/economy/commands`;
  await patient.route(url, async route => {
    const body = route.request().postDataJSON();
    if (body.action !== "DECLARE") return route.continue();
    sent.push(body);
    if (sent.length > 1) return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 201);
    firstReceipt = await response.json();
    await route.abort("failed");
  });
  await input.fill("10,00");
  await capture(patient, "formulario");
  await patient.locator("form.patient-payment").evaluate(form => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await patient.getByRole("alert").filter({ hasText: /No fue posible conectar/ }).waitFor();
  assert.equal(await input.inputValue(), "10,00");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].amountMinor, 1000);
  assert.equal(sent[0].obligationId, obligation.id);
  const result = await submit(patient, patient, "Enviar para revisión", "economy/commands");
  assert.deepEqual(result, firstReceipt);
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(sent.length, 2);
  await patient.unroute(url);
  const ledger = await request(patient, "economy");
  assert.equal(ledger.receipts.filter(item => item.obligationId === obligation.id).length, 1);
  assert.equal(ledger.obligations.find(item => item.id === obligation.id).appointmentId, appointment.id);
  const receipt = patient.getByRole("article").filter({ hasText: sent[0].reference });
  await receipt.getByRole("heading", { name: receiptStatus, exact: true }).waitFor();
  await portalBalance(patient, 2000);
  await capture(patient, "pendiente");

  phase = "comprobante privado y separación de permisos";
  await receipt.getByText("Subir comprobante de prueba", { exact: true }).click();
  await receipt.getByLabel("Archivo .txt UTF-8 de hasta 16 KiB").setInputFiles({
    name: "comprobante-portal.txt", mimeType: "text/plain", buffer: proof,
  });
  const file = await submit(receipt, patient, "Guardar comprobante", `economy/receipts/${result.id}/evidence`);
  const download = patient.waitForEvent("download");
  await button(receipt, "Descargar comprobante sintético").click();
  assert.deepEqual(await readFile(await (await download).path()), proof);
  const denied = await otherPatient.request.get(`${api}/api/economy/evidence/${file.id}`);
  assert.equal(denied.status(), 404);
  assert.equal(denied.headers()["cache-control"], "no-store, private");
  await command(otherPatient, "DECLARE", {
    kind: "PAYMENT", obligationId: obligation.id, ...money(1000), reference: `SYN-AJENO-${marker}`,
  }, 404);
  await command(patient, "VERIFY", { receiptId: result.id, confirmed: true }, 403);
  await command(patient, "APPLY", { receiptId: result.id, obligationId: obligation.id, ...money(1000) }, 403);
  assert.equal(await patient.getByRole("button", { name: "Verificar referencia", exact: true }).count(), 0);

  phase = "verificación, aplicación y saldo final";
  await button(finance, "Economía").click();
  const item = finance.locator("article").filter({ hasText: sent[0].reference });
  await item.getByRole("checkbox").check();
  await submit(item, finance, "Verificar referencia", "economy/commands");
  await button(patient, "Actualizar cuenta").tap();
  await receipt.getByRole("heading", { name: "Pago verificado · pendiente de aplicación", exact: true }).waitFor();
  await portalBalance(patient, 2000);
  await item.getByText("Aplicar o devolver fondos", { exact: true }).click();
  const apply = item.locator("form").filter({ has: button(finance, "Aplicar pago") });
  await apply.getByLabel("Aplicar a obligación").selectOption(obligation.id);
  await apply.getByLabel("Importe en centavos USD").fill("1000");
  const application = await submit(apply, finance, "Aplicar pago", "economy/commands");
  await patient.reload();
  await next.getByText(/^USD\s+10[,.]00$/).waitFor();
  await button(patient, "Mi cuenta").tap();
  await receipt.getByRole("heading", { name: "Pago aplicado", exact: true }).waitFor();
  await portalBalance(patient, 1000);
  assert(await patient.evaluate(() => document.documentElement.scrollWidth === window.innerWidth));
  await capture(patient, "aplicado");

  // Refund preparation and approval do not move money. Only execution changes
  // the net application and the patient-visible status, including unused funds.
  const paymentState = async (target, status, dueMinor, appliedMinor, refundedMinor) => {
    const updated = patient.waitForResponse(response => response.url() === `${api}/api/economy` && response.request().method() === "GET");
    await button(patient, "Actualizar cuenta").tap();
    assert.equal((await updated).status(), 200);
    await target.getByRole("heading", { name: status, exact: true }).waitFor();
    await portalBalance(patient, dueMinor);
    for (const [label, cents] of [["Importe declarado", 1000], ["Aplicado a esta consulta", appliedMinor]]) {
      await target.locator("dt").filter({ hasText: new RegExp(`^${label}$`) }).locator("..").locator("dd")
        .filter({ hasText: moneyText(cents) }).waitFor();
    }
    const returned = target.locator("dt").filter({ hasText: /^Devuelto$/ });
    if (refundedMinor > 0) await returned.locator("..").locator("dd").filter({ hasText: moneyText(refundedMinor) }).waitFor();
    else assert.equal(await returned.count(), 0);
  };

  const partialRefund = await command(finance, "REFUND", {
    receiptId: result.id, applicationId: application.id, ...money(500), reason: "Devolución parcial ficticia del portal",
  });
  await paymentState(receipt, "Pago aplicado", 1000, 1000, 0);
  await command(finance, "REFUND_APPROVE", { refundId: partialRefund.id });
  await paymentState(receipt, "Pago aplicado", 1000, 1000, 0);
  await command(finance, "REFUND_EXECUTE", { refundId: partialRefund.id });
  await paymentState(receipt, "Pago con devolución parcial", 1500, 500, 500);

  const remainingRefund = await command(finance, "REFUND", {
    receiptId: result.id, applicationId: application.id, ...money(500), reason: "Devolución ficticia del importe restante",
  });
  await command(finance, "REFUND_APPROVE", { refundId: remainingRefund.id });
  await command(finance, "REFUND_EXECUTE", { refundId: remainingRefund.id });
  await paymentState(receipt, "Pago devuelto", 2000, 0, 1000);

  const unusedReference = `SYN-SIN-APLICAR-${marker}`;
  const unused = await command(patient, "DECLARE", {
    kind: "PAYMENT", obligationId: obligation.id, ...money(1000), reference: unusedReference,
  });
  await command(finance, "VERIFY", { receiptId: unused.id, confirmed: true });
  const unusedReceipt = patient.getByRole("article").filter({ hasText: unusedReference });
  await paymentState(unusedReceipt, "Pago verificado · pendiente de aplicación", 2000, 0, 0);
  const unusedRefund = await command(finance, "REFUND", {
    receiptId: unused.id, ...money(1000), reason: "Devolución ficticia de un pago sin aplicar",
  });
  await command(finance, "REFUND_APPROVE", { refundId: unusedRefund.id });
  await command(finance, "REFUND_EXECUTE", { refundId: unusedRefund.id });
  await paymentState(unusedReceipt, "Pago devuelto", 2000, 0, 1000);

  phase = "acceso de video autorizado y retirada";
  const meet = "https://meet.google.com/fbe-ptal-syn";
  await request(professional, `portal/video/${appointment.id}`, { url: meet, safetyChecked: true });
  await request(otherPatient, `portal/video/${appointment.id}/join`, {}, 404);
  await button(patient, "Mi cita").tap();
  await patient.context().route("https://meet.google.com/**", route => route.fulfill({ status: 200, body: "Destino sintético interceptado" }));
  const popup = patient.waitForEvent("popup");
  await button(patient, "Entrar a la videoconsulta").tap();
  const destination = await popup;
  await destination.waitForURL(meet);
  await request(reception, `agenda/appointments/${appointment.id}/cancel`, {
    version: appointment.version, party: "ADMINISTRATIVE", reason: "Cierre sintético de prueba", requestId: randomUUID(),
  });
  await request(patient, `portal/video/${appointment.id}/join`, {}, 404);
  await button(patient, "Actualizar cita").tap();
  await patient.getByText("No tiene citas confirmadas próximas.", { exact: true }).waitFor();
  assert.equal(await button(patient, "Entrar a la videoconsulta").count(), 0);
  console.log("Portal móvil verificado: próxima cita, declaración idempotente, comprobante, aplicación y devoluciones con saldos netos.");
} catch (error) {
  console.error(`Falló el recorrido sintético en la etapa ${phase}.`);
  if (process.env.FBE_PATIENT_DEBUG === "true") console.error(error.stack);
  process.exitCode = 1;
} finally {
  await browser.close();
}
