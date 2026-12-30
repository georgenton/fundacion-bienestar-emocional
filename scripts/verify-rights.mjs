import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { clinicalView } from "./verify-clinical-view.mjs";

export async function verifyRightsCenters({ desk, login, actors, call, foundation, horizon, f, secondPatient, runtime, button, select }) {
  const member = await login(actors.patient, f.name, "Mi cita");
  const description = "Consulta ficticia de Fundación";
  const message = { centerId: foundation, requestId: randomUUID(), operation: "SUBMIT", category: "ACCESS", description };
  const receipt = await call(member, foundation, "rights", message);
  const personal = "rights/mine/" + receipt.id;
  const queue = "rights/desk/" + receipt.id;
  assert.equal((await call(member, foundation, personal)).description, description);
  assert.equal((await call(member, foundation, "rights/mine")).personId, actors.patient.personId);
  assert.equal((await call(member, horizon, "rights/mine")).personId, secondPatient.id);
  await call(member, horizon, personal, undefined, 404);
  await call(member, horizon, "rights", message, 404);
  await call(desk, horizon, queue, undefined, 404);
  assert.equal((await call(desk, horizon, "rights/desk")).items.length, 0);
  await call(desk, horizon, "rights", { centerId: horizon, requestId: randomUUID(), id: receipt.id, revision: 1,
    operation: "VERIFY", verification: "IN_PERSON", identityConfirmed: true }, 403);
  await member.context().close();

  assert.equal(await runtime.rightsIntake.count(), 0);
  assert.equal(await runtime.rightsOperation.count(), 0);
  for (const id of [foundation, horizon]) {
    await runtime.$transaction(async db => {
      await db.$queryRaw`SELECT set_config('fbe.center_id', ${id}, true)`;
      const count = Number(id === foundation);
      assert.equal(await db.rightsIntake.count({ where: { id: receipt.id } }), count);
      assert.equal(await db.rightsOperation.count({ where: { intakeId: receipt.id } }), count);
      assert.equal(await db.$executeRaw`UPDATE "RightsIntake" SET revision = 2 WHERE "centerId" <> ${id}::uuid`, 0);
    });
  }
  await assert.rejects(runtime.$transaction(async db => {
    await db.$queryRaw`SELECT set_config('fbe.center_id', ${foundation}, true)`;
    await db.$executeRaw`DELETE FROM "RightsOperation" WHERE false`;
  }), error => error.meta?.code === "42501" || /permission denied/.test(error.message));

  await button(desk, "Derechos del paciente").click();
  await button(desk, "Registrar solicitud").click();
  await desk.locator('[name="applicant"]').fill("Recepción local ficticia");
  await desk.locator('textarea[name="description"]').fill("Cambio de centro ficticio");
  await select(desk, horizon);
  await button(desk, "Seguir aquí").click();
  assert.equal(await desk.locator("#workspace-center").inputValue(), foundation);
  await select(desk, horizon);
  await button(desk, "Guardar y continuar").click();
  await desk.waitForFunction(id => document.getElementById("workspace-center")?.value === id, horizon);
  await button(desk, "Derechos del paciente").click();
  await desk.locator(".rights-list").getByRole("button").first().waitFor({ state: "hidden" });
  const result = await call(desk, foundation, "rights/desk");
  assert.equal(result.items.length, 2);
  assert.equal((await call(desk, horizon, "rights/desk")).items.length, 0);
  const manual = result.items.find(row => row.channel !== "PORTAL");
  assert.equal((await call(desk, foundation, "rights/desk/" + manual.id)).description, "Cambio de centro ficticio");
  await call(desk, horizon, "rights", { centerId: horizon, requestId: randomUUID(), operation: "EDIT", id: manual.id, revision: 1,
    receivedAt: manual.receivedAt, category: "ACCESS", description }, 404);
  await select(desk, foundation);
  await desk.waitForFunction(id => document.getElementById("workspace-center")?.value === id, foundation);
}

export async function verifyRights({ api, patient, actors, session, submit, button, call }) {
  const desk = await session(actors.rightsDesk);
  const post = api + "/api/rights";
  const screen = page => page.locator(".rights");
  const form = page => screen(page).locator("form");
  const field = (page, name) => form(page).locator('[name="' + name + '"]');
  const receipt = (page, reference) => page.getByRole("heading", { name: reference, exact: true }).waitFor();
  const open = (page, key) => page.locator(".rights-list button").filter({ hasText: key }).click();
  const again = page => button(page, "Volver a la lista").click();
  const own = async () => {
    await patient.locator("summary").filter({ hasText: "Más opciones" }).click();
    await button(patient, "Mis derechos").click();
    await button(patient, "Iniciar una solicitud").waitFor();
  };
  const checkBrand = async page => {
    assert(await page.evaluate(async () => {
      await document.fonts.ready;
      const font = getComputedStyle(document.querySelector(".rights h2")).fontFamily;
      return font.includes("Atkinson") && [...document.fonts].some(face => face.family.includes("Atkinson") && face.status === "loaded")
        && [...document.images].some(im => im.src.startsWith(location.origin + "/") && im.naturalWidth > 0);
    }));
  };
  const description = "Quiero consultar mis datos de ensayo";
  await own();
  await button(patient, "Iniciar una solicitud").click();
  await field(patient, "description").fill(description);
  await clinicalView(patient, "derechos-portal", ".rights", true);
  await checkBrand(patient);
  await button(patient, "Mi cita").click();
  await patient.getByRole("dialog").waitFor();
  assert(await patient.getByRole("dialog").evaluate(el => el.contains(document.activeElement)));
  await patient.keyboard.press("Escape");
  assert.equal(await field(patient, "description").inputValue(), description);

  // Lose the HTTP response after commit. Replay the exact operation, then only re-read.
  let writes = 0;
  let saved;
  await patient.route(post, async route => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch();
    assert.equal(response.status(), 201);
    const row = await response.json();
    if (++writes === 1) {
      saved = row;
      return route.abort();
    }
    assert(row.replay && saved.id === row.id);
    await route.fulfill({ response });
  });
  await button(patient, "Mi cita").click();
  await button(patient, "Guardar y continuar").click();
  await button(patient, "Comprobar envío").waitFor();
  assert.equal(await field(patient, "description").inputValue(), description);
  const url = post + "/mine/" + saved.id;
  await patient.route(url, route => route.fulfill({ status: 503, json: { code: "UNAVAILABLE" } }), { times: 1 });
  await button(patient, "Comprobar envío").click();
  await button(patient, "Reintentar lectura").waitFor();
  assert.equal(await patient.getByRole("dialog").count(), 1);
  assert.equal(await field(patient, "description").inputValue(), description);
  await button(patient, "Reintentar lectura").click();
  await receipt(patient, saved.reference);
  assert.equal(writes, 2);
  await patient.unroute(post);
  await again(patient);
  await open(patient, saved.reference);
  await receipt(patient, saved.reference);
  assert.equal(await screen(patient).locator(".rights-description").textContent(), description);
  const personId = (await call(patient, "rights/mine")).personId;
  await again(patient);

  await button(desk, "Derechos del paciente").click();
  await button(desk, "Registrar solicitud").click();
  const narrative = "Recepción ficticia por escrito";
  await field(desk, "applicant").fill("Titular ficticio del ensayo");
  await field(desk, "channel").selectOption("WRITTEN");
  await field(desk, "description").fill(narrative);
  await clinicalView(desk, "derechos-asistida", ".rights", true);
  await checkBrand(desk);
  await desk.route(post, route => route.fulfill({ status: 400, json: { code: "RIGHTS_DATE" } }), { times: 1 });
  await button(desk, "Casos").click();
  await button(desk, "Guardar y continuar").click();
  await desk.getByRole("dialog").getByRole("status").waitFor();
  await button(desk, "Seguir aquí").click();
  assert.equal(await field(desk, "description").inputValue(), narrative);
  const row = await submit(desk, "Registrar solicitud", "rights", form(desk));
  await receipt(desk, row.reference);
  const path = "rights/desk/" + row.id;
  await again(desk);
  await form(desk).locator("input").fill(row.reference);
  await form(desk).locator("select").first().selectOption("PENDING");
  await button(desk, "Buscar").click();
  await button(desk, "Registrar solicitud").waitFor({ state: "visible" });
  await desk.waitForFunction(() => document.querySelectorAll(".rights-list button").length === 1);
  assert(!(await screen(desk).innerText()).includes(narrative));
  await clinicalView(desk, "derechos-bandeja", ".rights", true);
  await open(desk, row.reference);
  await button(desk, "Corregir recepción").click();
  const other = await call(desk, path);
  await field(desk, "description").fill("Edición antigua ficticia");
  const newer = "Edición concurrente de ensayo";
  await desk.route(post, async route => {
    const { centerId } = route.request().postDataJSON();
    await call(desk, "rights", { centerId, operation: "EDIT", requestId: randomUUID(), id: row.id,
      category: other.category, revision: other.revision, receivedAt: other.receivedAt, description: newer });
    await route.continue();
  }, { times: 1 });
  await button(desk, "Guardar corrección").click();
  await button(desk, "Descartar y consultar versión actual").click();
  await button(desk, "Descartar cambios").click();
  await screen(desk).getByText(newer, { exact: true }).waitFor();

  await button(desk, "Comprobar identidad").click();
  await field(desk, "identityConfirmed").check();
  await field(desk, "verification").selectOption("IN_PERSON");
  await field(desk, "personId").fill(personId);
  await clinicalView(desk, "derechos-identidad", ".rights", true);
  await submit(desk, "Confirmar comprobación", "rights");
  await receipt(desk, row.reference);
  await button(patient, "Buscar").click();
  await open(patient, row.reference);
  await screen(patient).getByText(newer, { exact: true }).waitFor();
  await clinicalView(patient, "derechos-seguimiento", ".rights", true);
  await again(patient);

  // A confirmed write cannot authorize its own subsequent read.
  await button(desk, "Volver a la lista").click();
  await button(desk, "Registrar solicitud").click();
  await field(desk, "applicant").fill("Solicitante ficticio tardío");
  await field(desk, "description").fill(narrative);
  const gate = Promise.withResolvers();
  const committed = Promise.withResolvers();
  await desk.route(post, async route => {
    const response = await route.fetch();
    committed.resolve(await response.json());
    await gate.promise;
    await route.fulfill({ response });
  });
  await button(desk, "Casos").click();
  await button(desk, "Guardar y continuar").click();
  const last = await committed.promise;
  try {
    assert(await desk.getByRole("dialog").isVisible());
    assert(await button(desk, "Seguir aquí").isDisabled());
    await desk.route(post + "/desk/" + last.id, route => route.fulfill({ status: 403, json: { code: "CAPABILITY_REQUIRED" } }));
  } finally { gate.resolve(); }
  await desk.getByText(/Acceso interrumpido/).waitFor();
  assert.equal(await desk.getByText(narrative).count(), 0);
  assert.equal(await desk.locator('.rights, .rights-description, .rights-list, .rights-card').count(), 0);
  assert.equal((await call(desk, "rights/desk/" + last.id)).revision, 1);
  await desk.close();
}
