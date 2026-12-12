import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { caseActions, FOUNDATION_CENTER_ID as foundation } from "@fbe/access-policy";
import { prisma } from "@fbe/database";

const phrase = "Refiere que retomó sus caminatas. Acuerdan traer el registro el martes.";
const original = "Acuerdan traer la hoja ficticia el lunes.";
const correction = "Acuerdan traer la hoja ficticia el miércoles.";
const config = { enabled: true, prepare: true, organize: true, review: true, question: true, history: false };
const digest = text => createHash("sha256").update(text).digest("hex");

export async function verifyCopilot({
  a, b, clinician, otherTab, admin, exclusive, runtime, actors, evidence, api, call, button, select, openNote, revised, secondText,
}) {
  const shared = actors.professional;
  const appointment = await prisma.appointment.findUniqueOrThrow({ where: { id: a.booking.id } });
  const assignment = await prisma.caseAssignment.findFirstOrThrow({ where: { caseId: a.care.id, accountId: shared.accountId,
    allowedActions: { has: caseActions.noteWrite } } });
  const { caseId, professionalId, createdByAccountId, serviceId, tariffId, serviceName, modality,
    durationMinutes, marginMinutes, currency, amountMinor } = appointment;
  const earlier = date => new Date(date.getTime() - 2 * 86_400_000);
  const historical = await prisma.appointment.create({ data: {
    caseId, professionalId, createdByAccountId, serviceId, tariffId, serviceName, modality, durationMinutes, marginMinutes,
    currency, amountMinor, status: "CONFIRMED", startsAt: earlier(appointment.startsAt), endsAt: earlier(appointment.endsAt),
    occupiedUntil: earlier(appointment.occupiedUntil), attendance: "ATTENDED",
  } });
  const encounter = await prisma.encounter.create({ data: {
    caseId, appointmentId: historical.id, professionalId, occurredAt: historical.startsAt, status: "COMPLETED",
    completedAt: historical.endsAt,
  } });
  await prisma.caseAssignment.update({ where: { id: assignment.id },
    data: { allowedActions: { push: [caseActions.noteValidate, caseActions.addendumWrite] } } });
  const clinical = `clinical/cases/${a.care.id}`;
  const historicalDraft = await call(clinician, foundation, `${clinical}/encounters/${encounter.id}/notes`, { narrative: original });
  const prior = await call(clinician, foundation, `${clinical}/notes/${historicalDraft.id}`, {
    operation: "VALIDATE", version: historicalDraft.version,
  });
  const addendum = await call(clinician, foundation, `${clinical}/notes/${prior.id}/addenda`, {
    reason: "Corrección ficticia para la demostración.", narrative: correction,
  });
  const path = `copilot/appointments/${appointment.id}`;
  const foldedPath = `copilot/appointments/${b.booking.id}`;
  const task = (task, fragment = phrase, current = revised) => ({
    task, source: { kind: "draft" }, fragment, draftDigest: digest(current), confirmed: true,
  });
  const checkApply = (task, source, result, current = revised) => ({
    task, source, fragmentDigest: result.fragmentDigest, draftDigest: digest(current), expires: result.expires, receipt: result.receipt,
  });
  const note = page => page.getByRole("textbox", { name: "Contenido de la nota", exact: true });
  const panel = page => page.getByRole("complementary", { name: "Copiloto" });
  const result = page => page.getByRole("textbox", { name: "Propuesta editable" });
  const openPanel = page => button(page, "Copiloto").click();
  const backToFragment = () => button(clinician, "Volver al fragmento");
  const visibleInWindow = locator => locator.evaluate(node => {
    const rect = node.getBoundingClientRect();
    const viewport = window.visualViewport;
    return rect.top >= (viewport?.offsetTop ?? 0) &&
      rect.bottom <= (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight) + 1 &&
      rect.left >= 0 && rect.right <= innerWidth + 1;
  });
  const expectSetting = async (page, key, enabled) => assert.equal((await call(page, key, "copilot/settings")).enabled, enabled);
  const configure = async changes => {
    const current = await call(admin, foundation, "copilot/settings");
    return call(admin, foundation, "copilot/settings", { ...current, ...changes });
  };
  const capture = async (page, name, width = 1440) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Desborde en ${name}`);
    if (!evidence) return;
    await mkdir(evidence, { recursive: true, mode: 0o700 });
    await page.screenshot({ path: resolve(evidence, `${name}-ventana.png`) });
    await page.screenshot({ path: resolve(evidence, `${name}.png`), fullPage: true });
  };

  assert.equal(await prisma.centerCopilot.count(), 0);
  await expectSetting(admin, foundation, false);
  await expectSetting(admin, b.centerId, false);
  await call(clinician, foundation, `${path}/execute`, task("organize"), 409);
  await call(clinician, foundation, "copilot/settings", config, 403);
  await button(admin, "Configuración").click();
  const settings = admin.getByRole("group", { name: "Permisos de la simulación" });
  for (const label of ["Habilitar el copiloto", "Preparar", "Ordenar", "Revisar", "Pregunta libre"]) {
    await settings.getByRole("checkbox", { name: label, exact: true }).check();
  }
  await button(admin, "Guardar configuración del copiloto").click();
  await admin.getByRole("status").filter({ hasText: "Cambios guardados." }).waitFor();
  await expectSetting(admin, foundation, true);
  await expectSetting(admin, b.centerId, false);
  // A parked tab cannot undo another operator's decision to turn the panel off.
  await call(admin, foundation, "copilot/settings", config, 400);
  assert.equal((await call(admin, foundation, "copilot/settings", { ...config, version: 0 }, 409)).code,
    "COPILOT_SETTINGS_CHANGED");
  const disabled = await configure({ enabled: false });
  await button(admin, "Guardar configuración del copiloto").click();
  await admin.getByText(/La configuración del copiloto cambió en otra sesión/).waitFor();
  await button(admin, "Recargar configuración del copiloto").click();
  const toggle = settings.getByRole("checkbox", { name: "Habilitar el copiloto", exact: true });
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), false);
  assert.deepEqual(await call(admin, foundation, "copilot/settings"), disabled);
  await configure({ enabled: true });
  assert.equal(await runtime.centerCopilot.count(), 0);
  await runtime.$transaction(async db => {
    await db.$queryRaw`SELECT set_config('fbe.center_id', ${b.centerId}, true)`;
    assert.equal(await db.centerCopilot.count(), 0);
    assert.equal(await db.$executeRaw`UPDATE "CenterCopilot" SET enabled = false WHERE "centerId" = ${foundation}::uuid`, 0);
  });
  await assert.rejects(runtime.$transaction(async db => {
    await db.$queryRaw`SELECT set_config('fbe.center_id', ${foundation}, true)`;
    await db.centerCopilot.create({ data: { centerId: b.centerId, enabled: true } });
  }));

  // Authenticated roles never turn a foreign, unrelated or revoked visit into a source.
  for (const [page, center, target] of [[exclusive, foundation, path], [admin, foundation, path],
    [clinician, foundation, foldedPath], [clinician, b.centerId, path], [clinician, foundation, `copilot/appointments/${randomUUID()}`]]) {
    const denied = await call(page, center, `${target}/execute`, task("organize"), 404);
    assert.deepEqual(denied, { statusCode: 404, code: "RECORD_NOT_AVAILABLE" });
  }
  assert.equal((await call(clinician, foundation, `${path}/source`, {}, 409)).code, "COPILOT_HISTORY_DISABLED");
  await call(clinician, foundation, `${path}/execute`, { ...task("organize"), confirmed: false }, 400);
  const correct = await call(clinician, foundation, `${path}/execute`, task("organize"));
  const command = checkApply("organize", { kind: "draft" }, correct);
  await call(clinician, foundation, `${path}/apply`, { ...command, draftDigest: digest("otra versión ficticia") }, 409);
  await call(clinician, foundation, `${path}/apply`, { ...command, fragmentDigest: digest("fragmento ficticio distinto") }, 409);
  await call(clinician, b.centerId, `${path}/apply`, command, 404);
  await prisma.caseAssignment.update({ where: { id: assignment.id }, data: { revokedAt: new Date() } });
  await call(clinician, foundation, `${path}/apply`, command, 404);
  await prisma.caseAssignment.update({ where: { id: assignment.id }, data: { revokedAt: null } });
  const role = { centerId: foundation, accountId: shared.accountId, role: { code: "PROFESSIONAL" } };
  assert.equal((await prisma.accountRole.updateMany({ where: role, data: { endsAt: new Date() } })).count, 1);
  await call(clinician, foundation, `${path}/apply`, command, 404);
  await prisma.accountRole.updateMany({ where: role, data: { endsAt: null } });
  const scratchSource = { kind: "scratch" };
  await call(clinician, foundation, `copilot/appointments/${historical.id}/execute`, task("organize"), 409);
  const guarded = await call(clinician, foundation, `copilot/appointments/${historical.id}/execute`, { ...task("organize"), source: scratchSource });
  assert.equal((await call(clinician, foundation, `copilot/appointments/${historical.id}/apply`,
    checkApply("organize", scratchSource, guarded), 409)).code, "COPILOT_NOTE_READ_ONLY");

  await button(clinician, "Mi jornada").click();
  await openNote(clinician);
  const ready = await call(clinician, foundation, path);
  assert(ready.available && ready.editable && ready.settings.enabled && ready.settings.prepare);
  const posts = [];
  clinician.on("request", request => {
    if (request.url().startsWith(`${api}/api/${path}/`) && request.method() === "POST") posts.push(request.url().split("/").at(-1));
  });
  await clinician.setViewportSize({ width: 390, height: 844 });
  await openPanel(clinician);
  await panel(clinician).getByText("Simulación con datos de prueba").waitFor();
  await clinician.getByLabel("Tarea", { exact: true }).waitFor();
  assert.deepEqual(posts, []);
  assert.equal(await clinician.evaluate(() => document.activeElement?.id), "copilot-heading");
  assert(await visibleInWindow(clinician.getByRole("heading", { name: "Copiloto", exact: true })));
  assert(await visibleInWindow(clinician.getByLabel("Tarea", { exact: true })));
  await capture(clinician, "copiloto-activo-390", 390);
  await clinician.keyboard.press("Escape");
  await panel(clinician).waitFor({ state: "hidden" });
  await clinician.waitForFunction(() => document.activeElement?.textContent === "Copiloto");
  await openPanel(clinician);
  for (const theme of ["Institucional", "Concentración", "Energía"]) {
    await button(clinician, theme).focus();
    await clinician.keyboard.press("Enter");
    assert.equal(await button(clinician, theme).getAttribute("aria-pressed"), "true");
    assert.equal(await note(clinician).inputValue(), revised);
    assert.equal(await clinician.locator(".journey-shell").evaluate(node => {
      const tokens = getComputedStyle(node);
      const linear = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
      const luminance = name => {
        const color = tokens.getPropertyValue(name).trim().slice(1);
        const value = color.length === 3 ? Array.from(color, hex => hex + hex).join("") : color;
        const [r, g, b] = value.match(/../g).map(pair => linear(parseInt(pair, 16) / 255));
        return .2126 * r + .7152 * g + .0722 * b;
      };
      return (luminance("--j-surface") + .05) / (luminance("--j-text") + .05) >= 4.5;
    }), true);
  }
  assert.equal(await clinician.evaluate(async () => {
    await document.fonts.load('16px "Atkinson Hyperlegible Next"');
    const logo = document.querySelector(".journey-mobile-brand img");
    return document.fonts.check('16px "Atkinson Hyperlegible Next"') && logo.complete && logo.naturalWidth > 0;
  }), true);

  await clinician.getByRole("tab", { name: "Preparación" }).click();
  const scratch = clinician.getByLabel(/Mis apuntes para empezar/);
  await scratch.fill(phrase);
  await button(clinician, "Usar selección de mis apuntes").click();
  await button(clinician, "Preparar con este fragmento").click();
  await result(clinician).waitFor();
  assert.match(await result(clinician).inputValue(), /Acuerdan traer el registro el martes\./);
  await clinician.getByText("Ver origen", { exact: true }).click();
  const origin = panel(clinician).locator("blockquote");
  await origin.waitFor();
  assert.equal(await origin.textContent(), phrase);
  await capture(clinician, "copiloto-origen-1440");
  await scratch.fill("");
  await panel(clinician).getByText(/Los apuntes cambiaron/).waitFor();
  assert.equal(await result(clinician).count(), 0);
  assert.equal(await clinician.getByLabel("Fragmento exacto para confirmar").count(), 0);

  await configure({ history: true });
  // Reading from an unrelated second assignment must not extend the writer's access.
  const writer = await prisma.caseAssignment.findUniqueOrThrow({ where: { id: assignment.id } });
  const reader = await prisma.caseAssignment.create({ data: {
    caseId, accountId: shared.accountId, function: writer.function, startsAt: writer.startsAt,
    allowedActions: [caseActions.recordRead],
  } });
  await prisma.caseAssignment.update({ where: { id: writer.id },
    data: { allowedActions: writer.allowedActions.filter(action => action !== caseActions.recordRead) } });
  assert.equal((await call(clinician, foundation, `${path}/source`, {}, 404)).code, "RECORD_NOT_AVAILABLE");
  await prisma.caseAssignment.update({ where: { id: writer.id }, data: { allowedActions: writer.allowedActions } });
  await prisma.caseAssignment.update({ where: { id: reader.id }, data: { revokedAt: new Date() } });
  const priorButton = button(clinician, "Consultar nota validada anterior");
  await priorButton.click();
  await panel(clinician).getByText(/El texto original tiene adendas/).waitFor();
  await panel(clinician).getByRole("button", { name: /Adenda más reciente/ }).click();
  assert.equal(await clinician.getByLabel("Fragmento exacto para confirmar").inputValue(), correction);
  await button(clinician, "Preparar con este fragmento").click();
  assert.match(await result(clinician).inputValue(), /miércoles/);
  const preview = await call(clinician, foundation, `${path}/source`, {});
  const revision = preview.sources.find(item => item.addendumId === addendum.id).revision;
  const source = { kind: "history", noteId: prior.id, addendumId: addendum.id, revision };
  const fromHistory = await call(clinician, foundation, `${path}/execute`, { ...task("prepare", correction), source });
  await call(clinician, foundation, `${path}/execute`, { ...task("prepare", "No coincide."), source }, 400);
  await call(clinician, foundation, `${path}/execute`, {
    ...task("prepare", correction), source: { ...source, noteId: randomUUID() },
  }, 404);
  await call(clinician, foundation, `${clinical}/notes/${prior.id}/addenda`, {
    reason: "Segunda corrección ficticia.", narrative: "Acuerdan traer la hoja ficticia el jueves.",
  });
  await call(clinician, foundation, `${path}/apply`, checkApply("prepare", source, fromHistory), 404);
  const afterCorrection = await call(clinician, foundation, `${path}/source`, {});
  const originalSource = { kind: "history", noteId: prior.id, addendumId: null, revision: afterCorrection.sources[0].revision };
  assert.equal((await call(clinician, foundation, `${path}/execute`, { ...task("prepare", original), source: originalSource })).proposal,
    `Línea 1 · ${original}`);

  await clinician.getByRole("tab", { name: "Nota de la sesión" }).click();
  async function selectFragment(key, input) {
    if (await backToFragment().isVisible()) await backToFragment().click();
    await note(clinician).fill(input);
    await note(clinician).evaluate(element => element.setSelectionRange(0, element.value.length));
    await clinician.getByLabel("Tarea", { exact: true }).selectOption(key);
    await button(clinician, "Usar selección del borrador").click();
    assert.equal(await clinician.getByLabel("Fragmento exacto para confirmar").inputValue(), input);
  }
  const double = "Acuerdos:\n\nIntervención:\nRefiere que retomó sus caminatas.\nRefiere que retomó sus caminatas.";
  await selectFragment("review", double);
  await button(clinician, "Revisar este fragmento").click();
  assert.match(await result(clinician).inputValue(), /Línea 1.*Encabezado vacío[\s\S]*Líneas 4 y 5.*Frase repetida/);
  await selectFragment("question", phrase);
  const question = clinician.getByLabel("Pregunta sobre el fragmento");
  await question.fill("¿Qué acordaron?");
  await button(clinician, "Responder sobre este fragmento").click();
  assert.match(await result(clinician).inputValue(), /«Acuerdan traer el registro el martes\.»/);
  await backToFragment().click();
  assert.equal(await clinician.getByLabel("Fragmento exacto para confirmar").inputValue(), phrase);
  await question.fill("¿Qué tratamiento recomienda?");
  await button(clinician, "Responder sobre este fragmento").click();
  assert.equal(await result(clinician).inputValue(), "El dato no consta en el fragmento confirmado.");

  await selectFragment("organize", phrase);
  const routePath = `${api}/api/${path}/execute`;
  await clinician.route(routePath, route => route.abort("failed"), { times: 1 });
  await button(clinician, "Ordenar este fragmento").click();
  await panel(clinician).getByRole("alert").filter({ hasText: /no fue posible conectar/i }).waitFor();
  assert.equal(await note(clinician).inputValue(), phrase);
  await button(clinician, "Ordenar este fragmento").click();
  assert.equal(await result(clinician).inputValue(),
    "Lo referido\nRefiere que retomó sus caminatas.\n\nAcuerdo\nAcuerdan traer el registro el martes.");
  await capture(clinician, "copiloto-recuperacion-390", 390);
  const edited = "Selección ficticia editada para la demostración.";
  await result(clinician).fill(edited);
  await capture(clinician, "copiloto-propuesta-editable-1440");
  assert(await result(clinician).evaluate(element => element === document.activeElement));
  for (const locator of [result(clinician), panel(clinician).getByText("Ver origen", { exact: true }),
    button(clinician, "Insertar en el borrador"), button(clinician, "Volver a la nota"), button(clinician, "Guardar borrador")]) {
    assert(await visibleInWindow(locator), "Las acciones y la propuesta deben caber en la ventana de 1440 × 900");
  }
  const applyCount = posts.filter(item => item === "apply").length;
  await button(clinician, "Insertar en el borrador").evaluate(element => { element.click(); element.click(); });
  await panel(clinician).getByText("Propuesta insertada en el borrador.").waitFor();
  assert.equal(posts.filter(item => item === "apply").length, applyCount + 1);
  assert.equal(await note(clinician).inputValue(), `${phrase}\n\n${edited}`);
  assert.equal((await prisma.clinicalNote.findFirstOrThrow({ where: { encounter: { appointmentId: appointment.id } } })).narrative, revised);
  await note(clinician).fill(`Inicio ficticio. ${phrase}\n\n${edited}`);
  await note(clinician).fill(`Inicio ficticio. ${phrase}\n\n${edited}\nFinal ficticio.`);
  await button(clinician, "Deshacer inserción").click();
  assert.equal(await note(clinician).inputValue(), `Inicio ficticio. ${phrase}\nFinal ficticio.`);
  await selectFragment("organize", phrase);
  await button(clinician, "Ordenar este fragmento").click();
  await button(clinician, "Insertar en el borrador").click();
  await panel(clinician).getByText("Propuesta insertada en el borrador.").waitFor();
  await note(clinician).fill((await note(clinician).inputValue()).replace("Lo referido", "Registro ficticio"));
  await panel(clinician).getByRole("alert").filter({ hasText: "La inserción se editó" }).waitFor();
  await button(clinician, "Conservar edición").click();
  assert.match(await note(clinician).inputValue(), /Registro ficticio/);

  // A global edit can leave one of two identical passages. Never guess which survived.
  await selectFragment("organize", "Inicio\n\nDuplicado");
  await button(clinician, "Ordenar este fragmento").click();
  await result(clinician).fill("Duplicado");
  await button(clinician, "Insertar en el borrador").click();
  await panel(clinician).getByText("Propuesta insertada en el borrador.").waitFor();
  assert.equal(await note(clinician).inputValue(), "Inicio\n\nDuplicado\n\nDuplicado");
  await note(clinician).fill("Otro inicio\n\nDuplicado");
  await button(clinician, "Conservar edición").click();
  assert.equal(await note(clinician).inputValue(), "Otro inicio\n\nDuplicado");

  // Removing one occurrence must not silently select an identical passage.
  await selectFragment("organize", `${phrase}\n\n${phrase}`);
  await clinician.getByLabel("Fragmento exacto para confirmar").fill(phrase);
  const requestsBeforeEdit = posts.length;
  await note(clinician).fill(phrase);
  await panel(clinician).getByText(/El fragmento ya no coincide/).waitFor();
  assert(await button(clinician, "Ordenar este fragmento").isDisabled());
  assert.equal(posts.length, requestsBeforeEdit);
  await note(clinician).fill("Texto sin el fragmento.");
  assert(await button(clinician, "Ordenar este fragmento").isDisabled());

  async function delayResponse(action, endpoint = routePath) {
    const arrived = Promise.withResolvers();
    const release = Promise.withResolvers();
    await clinician.route(endpoint, async route => {
      try {
        const response = await route.fetch();
        arrived.resolve();
        await release.promise;
        await route.fulfill({ response }).catch(() => undefined);
      } catch (error) { arrived.reject(error); }
    }, { times: 1 });
    await action();
    await Promise.race([arrived.promise, delay(10_000).then(() => { throw new Error("No llegó la respuesta del copiloto"); })]);
    return release.resolve;
  }
  // On mobile, returning with a proposal preserves the selection of the editor.
  await clinician.setViewportSize({ width: 390, height: 844 });
  const scaling = await clinician.context().newCDPSession(clinician);
  await scaling.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
  await clinician.waitForFunction(() => (visualViewport?.scale ?? 1) >= 1.9);
  await scaling.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
  await scaling.detach();
  await button(clinician, "Cerrar copiloto").click();
  await note(clinician).fill(phrase);
  await note(clinician).evaluate(element => { element.focus(); element.setSelectionRange(7, 21, "backward"); });
  await openPanel(clinician);
  await clinician.getByLabel("Tarea", { exact: true }).selectOption("organize");
  await button(clinician, "Usar selección del borrador").click();
  const cancelled = await delayResponse(() => button(clinician, "Ordenar este fragmento").click());
  await button(clinician, "Volver a la nota").click();
  cancelled();
  await clinician.getByRole("status").filter({ hasText: /Operación del copiloto cancelada/ }).waitFor();
  assert.equal(await note(clinician).inputValue(), phrase);
  await openPanel(clinician);
  await clinician.getByLabel("Tarea", { exact: true }).selectOption("organize");
  await button(clinician, "Usar selección del borrador").click();
  await button(clinician, "Ordenar este fragmento").click();
  await clinician.waitForFunction(() => document.activeElement?.closest(".journey-copilot-result") !== null &&
    document.activeElement?.tagName === "TEXTAREA");
  await clinician.setViewportSize({ width: 390, height: 520 });
  await button(clinician, "Volver a la nota").scrollIntoViewIfNeeded();
  assert(await visibleInWindow(button(clinician, "Volver a la nota")));
  await button(clinician, "Volver a la nota").click();
  await clinician.waitForFunction(() => document.activeElement?.id === "session-note");
  assert.deepEqual(await note(clinician).evaluate(element => [element.selectionStart, element.selectionEnd, element.selectionDirection]),
    [7, 21, "backward"]);
  await clinician.getByRole("status").filter({ hasText: /Propuesta pendiente descartada/ }).waitFor();
  assert.equal(await note(clinician).inputValue(), phrase);
  await clinician.setViewportSize({ width: 320, height: 844 });
  await openPanel(clinician);
  await clinician.getByLabel("Tarea", { exact: true }).waitFor();
  for (const label of ["Mi jornada", "Agenda"]) {
    assert(await button(clinician, label).locator("span").isVisible());
  }
  await capture(clinician, "copiloto-estrecho-320", 320);
  // At half the CSS viewport a desktop browser at 200% needs the narrow reflow.
  await clinician.setViewportSize({ width: 720, height: 450 });
  assert(await clinician.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await clinician.setViewportSize({ width: 1440, height: 900 });
  // Make the note dirty so the next check really changes the saved version.
  await note(clinician).fill("Texto ficticio por reemplazar.");
  await selectFragment("organize", phrase);
  await button(clinician, "Ordenar este fragmento").click();
  const afterSave = await delayResponse(() => button(clinician, "Insertar en el borrador").click(),
    `${api}/api/${path}/apply`);
  await button(clinician, "Guardar borrador").click();
  await clinician.getByText("Borrador guardado", { exact: true }).waitFor();
  afterSave();
  await panel(clinician).getByText(/El borrador cambió/).waitFor();
  await panel(clinician).getByText("Procesando la solicitud…").waitFor({ state: "hidden" });
  assert.equal(await note(clinician).inputValue(), phrase);
  assert.equal(await clinician.getByText("Cambios sin guardar", { exact: true }).count(), 0);
  await button(clinician, "Revisar el borrador actual").click();
  await selectFragment("organize", phrase);
  const release = await delayResponse(() => button(clinician, "Ordenar este fragmento").click());
  await note(clinician).fill(`${phrase} Edición nueva.`);
  release();
  await panel(clinician).getByText(/El borrador cambió/).waitFor();
  assert.equal(await button(clinician, "Insertar en el borrador").count(), 0);
  await button(clinician, "Revisar el borrador actual").click();
  const fullDraft = phrase.padEnd(8_000, "x");
  await note(clinician).fill(fullDraft);
  await clinician.getByLabel("Tarea", { exact: true }).selectOption("organize");
  await note(clinician).evaluate((element, length) => element.setSelectionRange(0, length), phrase.length);
  await button(clinician, "Usar selección del borrador").click();
  await button(clinician, "Ordenar este fragmento").click();
  await button(clinician, "Insertar en el borrador").click();
  await panel(clinician).getByRole("alert").filter({ hasText: /límite de 8.000 caracteres/ }).waitFor();
  assert(digest(await note(clinician).inputValue()) === digest(fullDraft), "El editor debe conservar todo el texto");
  await selectFragment("organize", phrase);
  await button(clinician, "Ordenar este fragmento").click();
  const expectedInsertion = await result(clinician).inputValue();
  await button(clinician, "Insertar en el borrador").click();
  await panel(clinician).getByText("Propuesta insertada en el borrador.").waitFor();
  await button(clinician, "Volver a la nota").click();
  await panel(clinician).waitFor({ state: "hidden" });
  await clinician.waitForFunction(() => document.activeElement?.id === "session-note");
  await clinician.getByText("Cambios sin guardar", { exact: true }).waitFor();
  const inserted = await note(clinician).inputValue();
  assert.equal(inserted, `${phrase}\n\n${expectedInsertion}`);
  await button(clinician, "Guardar borrador").click();
  await clinician.getByText("Borrador guardado", { exact: true }).waitFor();
  assert.equal((await prisma.clinicalNote.findFirstOrThrow({ where: { encounter: { appointmentId: appointment.id } } })).narrative, inserted);
  await openPanel(clinician);
  await clinician.getByLabel("Tarea", { exact: true }).selectOption("organize");
  await button(clinician, "Usar selección del borrador").click();
  await button(clinician, "Ordenar este fragmento").click();
  await result(clinician).waitFor();
  await configure({ organize: false });
  await result(clinician).waitFor({ state: "hidden" });
  assert.equal((await call(clinician, foundation, `${path}/apply`, command, 409)).code, "COPILOT_TASK_DISABLED");
  assert.equal(await note(clinician).inputValue(), inserted);
  await configure({ organize: true });
  await clinician.getByRole("option", { name: "Ordenar", exact: true }).waitFor({ state: "attached" });
  await clinician.getByLabel("Tarea", { exact: true }).selectOption("organize");
  await button(clinician, "Usar selección del borrador").click();
  const late = await delayResponse(() => button(clinician, "Ordenar este fragmento").click());
  await select(clinician, b.centerId);
  await openNote(clinician);
  late();
  await openPanel(clinician);
  await panel(clinician).getByText("Desactivado por el centro", { exact: true }).waitFor();
  assert.equal(await note(clinician).inputValue(), secondText);
  assert.equal(await note(otherTab).inputValue(), secondText);
  assert.equal(await result(clinician).count(), 0);
  await capture(clinician, "copiloto-desactivado-horizonte");
  await select(clinician, foundation);
  await openNote(clinician);
  assert.equal(await note(clinician).inputValue(), inserted);
  const audited = await prisma.auditEvent.findMany({ where: { centerId: foundation, action: { startsWith: "COPILOT_" } } });
  assert(audited.some(event => event.action === "COPILOT_APPLY" && event.decision === "ALLOWED"));
  assert(audited.some(event => event.action === "COPILOT_APPLY" && event.decision === "DENIED"));
  assert(audited.every(event => event.context === null));
  assert.equal(await clinician.evaluate(text => [localStorage, sessionStorage].every(storage =>
    Object.values(storage).every(value => !value.includes(text))), phrase), true);
  await note(clinician).fill(revised);
  await button(clinician, "Guardar borrador").click();
  await clinician.getByText("Borrador guardado", { exact: true }).waitFor();
}
