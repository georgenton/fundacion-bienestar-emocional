import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const services = "agenda/catalog/services";
const publication = "agenda/catalog/publication";

function offer(site, account, priceMinor) {
  return {
    id: site.service.id, name: site.service.name, durationMinutes: 40, marginMinutes: 10,
    modalities: ["ONLINE"], enabled: true, offer: {
      description: "Sesión de ensayo", published: true, amountMinor: 2000,
      team: [{ professionalId: account.accountId, priceMinor }],
    },
  };
}

export async function verifyPublicPricing({ a, b, shared, admin, accounting, clinician, exclusive, desk, api, call }) {
  const site = a.centerId;
  const input = offer(a, shared, 1735);
  await call(accounting, site, "agenda/catalog", undefined, 403);
  await call(clinician, site, services, input, 403);
  await call(desk, site, publication, { published: true }, 403);
  await call(desk, site, services, input, 403);
  await call(admin, site, services, { ...input, centerId: b.centerId }, 400);
  await call(admin, site, services, { ...input, id: b.service.id }, 404);
  await call(exclusive, b.centerId, "agenda/catalog", undefined, 403);
  await call(exclusive, b.centerId, services, offer(b, shared, 1700), 403);
  const other = await call(admin, b.centerId, "agenda/catalog");
  assert(!other.services.some(service => service.id === a.service.id));
  const before = await call(admin, site, "agenda/catalog");
  for (const amountMinor of [-1, 2.5, "20", 100_000_001]) {
    await call(admin, site, services, { ...input, offer: { ...input.offer, amountMinor } }, 400);
  }
  await call(admin, site, services, { ...input, durationMinutes: 0 }, 400);
  for (const quota of [{ period: "DAY", count: 0 }, { period: "YEAR", count: 1 }, { period: "MONTH", count: 21 }]) {
    await call(admin, site, services, { ...input, offer: { ...input.offer, quota } }, 400);
  }
  await call(admin, site, services, { ...input, offer: { ...input.offer, team: [] } }, 400);
  // Force a failure after updating the parent and inserting a tariff. Both must roll back.
  const wrongTeam = [{ professionalId: exclusive.accountId, priceMinor: null }];
  await call(admin, b.centerId, services, { ...offer(b, shared, 1500), name: "Cambio inválido",
    offer: { ...input.offer, amountMinor: 999, team: wrongTeam } }, 400);
  assert.deepEqual((await call(admin, b.centerId, "agenda/catalog")).services, other.services);
  assert.deepEqual((await call(admin, site, "agenda/catalog")).services, before.services);
  await call(admin, site, services, input);

  await call(desk, site, "agenda/catalog/eligibility",
    { serviceId: input.id, professionalId: shared.accountId, enabled: false }, 403);
  await call(admin, null, "public/catalog/fundacion", undefined, 404);
  await call(admin, site, publication, { published: true });
  const response = await fetch(api + "/api/public/catalog/fundacion", { headers: { "X-FBE-Center": b.centerId } });
  assert.equal(response.status, 200);
  const { services: list, ...brand } = await response.json();
  assert.deepEqual(Object.keys(brand).sort(), ["color", "name"]);
  const local = before.professionals.find(person => person.id === shared.accountId);
  const { option } = list[0].professionals[0];
  assert.match(option, /^[a-f0-9]{64}$/);
  assert.deepEqual(list, [{
    name: input.name, durationMinutes: 40, modalities: ["ONLINE"], publicDescription: input.offer.description,
    amountMinor: 2000, currency: "USD", professionals: [{ name: local.person.displayName, amountMinor: 1735, option }],
  }]);
  await call(admin, b.centerId, "public/catalog/horizonte-ensayo", undefined, 404);
  await call(admin, null, "public/catalog/centro-inexistente", undefined, 404);
  // Both centers use the same admin account. Only published institutional fields may cross this boundary.
  const privatePath = "agenda/catalog/profile";
  const representative = { kind: "ID", number: "0000000099", name: "Delegación ficticia", email: "delegacion-ensayo@example.test" };
  const values = { name: "Centro de ensayo administrativo", legalName: "Identidad privada de ensayo", taxId: "0000000000123",
    specialty: "Bienestar ficticio", interests: "Orientación de prueba", mainPhone: "+593000000001",
    deskPhone: "+593000000002", whatsapp: "", province: "Pichincha", city: "Quito", address: "Av. Simulada 101",
    email: "publico-sintetico@example.test", publicContact: false, monogram: false, representative };
  const saveCard = { section: "profile", revision: 0, values };
  await call(desk, site, privatePath, undefined, 403);
  await call(desk, site, privatePath, saveCard, 403);
  await call(admin, site, privatePath, { ...saveCard, values: { ...values, email: "privado@invalid.example" } }, 400);
  await call(admin, site, privatePath, { ...saveCard, values: { ...values, taxId: "1234567890000" } }, 400);
  await call(admin, site, privatePath, { ...saveCard, values: { ...values, mainPhone: "+593999111222" } }, 400);
  await call(admin, site, privatePath, saveCard);
  await call(admin, site, privatePath, saveCard, 409);
  await call(admin, site, privatePath, { section: "representative", revision: 1, values: representative });
  await call(admin, site, privatePath, { section: "representative", revision: 2, values: { ...representative, email: "otro@example.test" } }, 400);
  const localCard = await call(admin, site, privatePath);
  assert.deepEqual(localCard.representative, representative);
  assert.equal(localCard.profile.representative, undefined);
  assert.equal((await call(admin, b.centerId, privatePath)).profile, null);
  const publicCard = await call(admin, null, "public/catalog/fundacion");
  assert.deepEqual(Object.keys(publicCard).sort(),
    ["name", "address", "city", "province", "color", "services", "monogram", "specialty", "interests"].sort());
  assert(!JSON.stringify(publicCard).includes("example.test"));
  assert(!JSON.stringify(publicCard).includes(representative.number));
  await call(admin, site, privatePath, { ...saveCard, revision: 2, values: { ...values, publicContact: true } });
  assert.deepEqual((await call(admin, null, "public/catalog/fundacion")).contact,
    { email: values.email, phone: values.mainPhone, whatsapp: "" });
}

export async function verifyCatalogEditor({ a, b, shared, admin, browser, web, api, call, button, evidence, prisma }) {
  const input = offer(a, shared, 4200);
  const read = () => call(admin, null, "public/catalog/fundacion");
  await call(admin, a.centerId, "agenda/catalog/services", { ...input, offer: { ...input.offer, published: false } });
  assert.deepEqual((await read()).services, []);
  const snapshot = await prisma.appointment.findUniqueOrThrow({ where: { id: a.booking.id } });
  assert.equal(snapshot.amountMinor, 1735);
  assert.equal(snapshot.durationMinutes, 40);
  await call(admin, a.centerId, services, { ...input, durationMinutes: 55 });
  assert.equal((await read()).services[0].professionals[0].amountMinor, 4200);
  assert.deepEqual(await prisma.appointment.findUniqueOrThrow({ where: { id: a.booking.id } }), snapshot);
  await call(admin, a.centerId, services, { ...input, enabled: false, offer: { ...input.offer, published: false } });
  assert.deepEqual((await read()).services, []);
  assert.equal((await prisma.appointment.findUniqueOrThrow({ where: { id: a.booking.id } })).amountMinor, 1735);
  await call(admin, a.centerId, services, { ...input, offer: { ...input.offer, published: false } });
  await call(admin, a.centerId, publication, { published: false });
  await call(admin, null, "public/catalog/fundacion", undefined, 404);
  await call(admin, b.centerId, services, offer(b, shared, 1900));
  await call(admin, b.centerId, publication, { published: true });

  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8500);
  const publicUrl = web + "/servicios/fundacion";
  await page.goto(web + "/servicios/horizonte-ensayo");
  await button(page, "Ver profesionales y precios").click();
  assert(await page.getByRole("radio").isChecked());
  assert.equal((await page.locator(".effective-price strong").innerText()), await page.locator(".catalog-options strong").innerText());
  await page.goto(publicUrl);
  await page.locator("main").getByRole("alert").waitFor();
  await admin.goto(web + "/?centro=fundacion");
  await button(admin, "Configuración").click();
  await admin.getByRole("heading", { name: "Servicios", exact: true }).waitFor();
  const frame = admin.locator(".admin-frame");
  const menu = admin.getByRole("navigation", { name: "Módulos", exact: true });
  const servicesEntry = button(admin, "Servicios");
  assert.equal(await menu.locator(".group-toggle").count(), 6);
  assert.equal(await servicesEntry.getAttribute("aria-current"), "page");
  await button(admin, "Contraer menú").click();
  assert.equal(await menu.locator("img").getAttribute("src"), "/fundacion/colibri.png");
  await button(admin, "Expandir menú").click();
  await button(admin, "Sección Clínica").click();
  await servicesEntry.waitFor({ state: "hidden" });
  assert(await servicesEntry.isHidden());
  await button(admin, "Sección Clínica").click();
  await servicesEntry.focus();
  await admin.keyboard.press("Enter");
  await admin.evaluate(() => document.fonts.ready);
  await menu.locator("img").evaluate(img => img.decode());
  assert(await menu.locator("img").evaluate(img => img.naturalWidth > 0));
  await frame.evaluate(el => document.fonts.load("16px " + getComputedStyle(el).fontFamily).then(() => true));
  assert(await frame.evaluate(el => document.fonts.check("16px " + getComputedStyle(el).fontFamily)));
  for (const [theme, width] of [["Institucional", 1440], ["Concentración", 390], ["Energía", 320]]) {
    const option = button(admin, theme);
    await option.click();
    assert.equal(await option.getAttribute("aria-pressed"), "true");
    await capture(admin, "b1-servicios-" + width, width);
    assert(await frame.evaluate(el => el.dataset.theme && getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)"));
    if (width < 920) {
      await button(admin, "Menú").click();
      assert.equal(await menu.getByText("Consultorios").count(), 1);
      await capture(admin, "b1-menu-" + width, width);
      await button(admin, "Ocultar menú").click();
    }
  }
  await button(admin, "Institucional").click();
  await admin.setViewportSize({ width: 1440, height: 900 });
  for (const [name, id] of [["Días no laborables","closures"],["Consultorios","rooms"],["Horario laboral","center-hours"]]) {
    await button(admin, name).click();
    await admin.waitForFunction(id => document.activeElement?.id === id, id);
  }
  await admin.locator("#professional-hours").waitFor();
  const hours = admin.locator(".calendar-settings");
  await hours.getByRole("heading", { name: "Horario del centro" }).waitFor();
  await button(admin, "Añadir tramo").click();
  await hours.getByRole("alert").waitFor();
  await capture(admin, "b2-horario", 1440);
  await capture(admin, "b2-horario-movil", 390);
  await capture(admin, "b2-horario-minimo", 320);
  await admin.setViewportSize({ width: 1440, height: 900 });
  const spaces = hours.locator("input:not([type])");
  const switchTo = admin.getByLabel("Centro de trabajo", { exact: true });
  const other = () => switchTo.selectOption(b.centerId);
  const home = () => button(admin, "Casos").click();
  const closing = hours.locator('input[name=closed]');
  await closing.fill("2028-01-12");
  await confirmDiscard(admin, home, false);
  assert.equal(await closing.inputValue(), "2028-01-12");
  await confirmDiscard(admin, home, true);
  await button(admin, "Configuración").click();
  await hours.locator('[name=open]').fill("07:17");
  await confirmDiscard(admin, other, false);
  assert.equal(await hours.locator('[name=open]').inputValue(), "07:17");
  await confirmDiscard(admin, other, true);
  await button(admin, "Casos").waitFor();
  await switchTo.selectOption(a.centerId);
  await button(admin, "Casos").waitFor();
  await button(admin, "Configuración").click();
  const current = await call(admin, a.centerId, "agenda/catalog");
  await proveWrite({ page: admin, button, api, firstCenter: a.centerId, otherCenter: b.centerId,
    leave: home, saveLabel: "Guardar horario del centro", path: "agenda/catalog/schedule", readPath: "agenda/catalog",
    prepare: () => spaces.fill("SALA EDITADA"),
    assertValues: async () => assert.equal(await spaces.inputValue(), "SALA EDITADA"),
    stored: async () => {
      const latest = await call(admin, a.centerId, "agenda/catalog");
      assert.deepEqual(latest.schedule.rooms, ["SALA EDITADA"]);
      assert.equal(latest.scheduleVersion, (current.scheduleVersion ?? 0) + 1);
    },
    capture: () => capture(admin, "f52-actualizar-vista-1440", 1440),
  });
  await home();
  await button(admin, "Configuración").click();
  await spaces.waitFor();
  assert.equal(await spaces.inputValue(), "SALA EDITADA");
  await servicesEntry.click();
  await button(admin, "Centro").click();
  const display = admin.getByLabel("Nombre del centro", { exact: false });
  assert.equal(await display.inputValue(), "Centro de ensayo administrativo");
  await display.fill("Centro recargado de ensayo");
  await confirmDiscard(admin, () => button(admin, "Representante").click(), false);
  assert.equal(await display.inputValue(), "Centro recargado de ensayo");
  await button(admin, "Guardar cambios").click();
  await admin.getByText("Ficha guardada y comprobada.", { exact: true }).waitFor();
  await capture(admin, "b1-centro-1440", 1440);
  await capture(admin, "b1-centro-320", 320);
  await admin.setViewportSize({ width: 1440, height: 900 });
  await button(admin, "Representante").click();
  const representativeEmail = admin.getByLabel("Correo del representante");
  await representativeEmail.waitFor();
  assert(await representativeEmail.isDisabled());
  await capture(admin, "b1-representante-390", 390);
  await admin.setViewportSize({ width: 1440, height: 900 });
  await button(admin, "Profesionales").click();
  await admin.getByLabel("Buscar profesional", { exact: true }).fill("sin-matches-ficticios");
  await admin.getByText("0 profesionales activos en el centro").waitFor();
  await admin.getByLabel("Buscar profesional", { exact: true }).fill("");
  await capture(admin, "b1-directorio-1440", 1440);
  await button(admin, "Servicios").click();
  await admin.getByRole("heading", { name: "Servicios", exact: true }).waitFor();
  await button(admin, "Publicar catálogo").click();
  await button(admin, "Retirar catálogo").waitFor();
  await button(page, "Reintentar").click();
  await page.getByText("Por ahora no hay servicios publicados.").waitFor();

  const name = "Consulta individual de ensayo";
  await admin.getByLabel("Buscar servicio").fill("sin-coincidencias-en-el-ensayo");
  await admin.getByRole("button", { name: "Limpiar búsqueda" }).click();
  await admin.getByRole("table").waitFor();
  for (const width of [1440, 390, 320]) {
    await capture(admin, width === 1440 ? "catalogo-listado" : "catalogo-listado-" + width, width);
    const cells = admin.locator(".offer-list tbody td, .offer-list tbody button");
    const labels = width === 1440 ? cells.or(admin.locator(".offer-list thead th")) : cells;
    const split = await labels.evaluateAll(items => items.filter(item => {
      const range = document.createRange();
      range.selectNodeContents(item.firstChild);
      return range.getClientRects().length > 1 || item.scrollWidth > item.clientWidth + 1;
    }).map(item => item.textContent));
    assert.deepEqual(split, [], "Encabezados, valores y Editar deben quedar completos a " + width + " px");
  }
  await admin.setViewportSize({ width: 1440, height: 900 });
  await button(admin, "+ Nuevo servicio").click();
  await admin.getByLabel("Nombre del servicio").fill(name);
  await admin.getByLabel("Descripción pública").fill("Prueba");
  await serviceDecision(admin, () => button(admin, "← Regresar").click(), false);
  assert.equal(await admin.getByLabel("Nombre del servicio").inputValue(), name);
  await admin.getByLabel("Descripción pública").fill("Sesión individual en consultorio. Ejemplo ficticio.");
  await admin.getByLabel("Precio por sesión (USD)").fill("32,50");
  await button(admin, "1 h").click();
  await admin.getByLabel("Por semana", { exact: true }).check();
  await button(admin, "Aumentar cantidad").click();
  await admin.getByLabel("Visible en el catálogo público").check();
  const save = button(admin, "Guardar servicio");
  await save.click();
  await admin.getByRole("alert").filter({ hasText: /profesional/i }).waitFor();
  const team = admin.locator('input[name="team"][value="' + shared.accountId + '"]');
  await team.check();
  const price = admin.locator('input[name="price-' + shared.accountId + '"]');
  const member = team.locator("..").locator("..");
  await member.getByRole("checkbox", { name: /Precio diferente/ }).check();
  await price.fill("26.25");
  await team.uncheck();
  assert.equal(await price.count(), 0);
  await team.check();
  await price.fill("26.25");
  const second = admin.locator('input[name="team"]:not([value="' + shared.accountId + '"])').first();
  await second.check();

  // Drop the first successful response. The retry must not duplicate the service.
  const url = api + "/api/" + services;
  await admin.route(url, async route => {
    if (route.request().method() !== "POST") return route.continue();
    const result = await route.fetch();
    assert.equal(result.status(), 201);
    await route.abort();
  }, { times: 1 });
  await save.click();
  await admin.locator("form").getByRole("alert").waitFor();
  await save.click();
  await admin.getByText(/ya se guardó|ya fue guardado|ya está guardado/).waitFor();
  const persisted = (await call(admin, a.centerId, "agenda/catalog")).services.filter(service => service.name === name);
  assert.equal(persisted.length, 1);
  const [service] = persisted;
  assert.equal(service.currentPrice, 3250);
  assert.equal(service.quotaPeriod, "WEEK");
  assert.equal(service.quotaCount, 2);
  assert.equal(service.tariffs.length, 1);
  await serviceDecision(admin, () => button(admin, "← Regresar").click(), true);
  await admin.goto(web + "/?centro=fundacion");
  await button(admin, "Casos").waitFor();
  await button(admin, "Configuración").click();
  await admin.getByLabel("Buscar servicio").fill("individual");
  await admin.getByRole("cell", { name: "1 hora", exact: true }).waitFor();
  await admin.getByRole("table").getByText("Visible", { exact: true }).waitFor();
  await button(admin, "Editar " + name).click();
  assert(await admin.getByLabel("Por semana", { exact: true }).isChecked());
  assert.equal(await admin.getByLabel("Cantidad de citas").inputValue(), "2");
  assert.equal(await price.inputValue(), "26.25");
  const description = "Atención individual ficticia. Durante la sesión se revisan objetivos y se definen actividades para la próxima consulta. Texto actualizado.";
  await admin.getByLabel("Descripción pública").fill(description);
  await save.focus();
  await admin.keyboard.press("Enter");
  await admin.getByText("Servicio guardado.", { exact: true }).waitFor();
  assert.equal((await read()).services[0].publicDescription, description);
  const [visible] = (await read()).services;
  assert.deepEqual(visible.professionals.map(person => person.amountMinor).sort(), [2625, 3250]);
  assert.equal(visible.durationMinutes, 60);

  async function capture(tab, file, width) {
    await tab.setViewportSize({ width, height: width < 500 ? 844 : 960 });
    await tab.evaluate(() => document.fonts.ready);
    assert(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), file);
    if (!evidence) return;
    await mkdir(evidence, { recursive: true, mode: 0o700 });
    await tab.screenshot({ path: resolve(evidence, file + ".png"), fullPage: true,
      mask: tab === admin ? [tab.locator(".session"), tab.locator(".center-selector")] : [] });
  }
  await capture(admin, "catalogo-editor", 1440);
  await capture(admin, "b1-editor-320", 320);
  await capture(admin, "catalogo-editor-movil", 390);
  await admin.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await page.getByRole("heading", { name }).waitFor();
  await page.locator("summary").focus();
  await page.keyboard.press("Enter");
  await page.locator("details").getByText(/Texto actualizado/).last().waitFor();
  await page.locator(".catalog-identity img").evaluate(img => img.decode());
  assert(await page.locator(".catalog-identity img").evaluate(image => image.naturalWidth > 0));
  assert(await page.evaluate(() => Array.from(document.fonts).some(face => face.status === "loaded" && face.family.includes("Atkinson"))));
  await capture(page, "catalogo-servicios", 1440);
  await capture(page, "catalogo-390", 390);
  await button(page, "Concentración").click();
  await capture(page, "catalogo-320", 320);
  await button(page, "Energía").click();
  await button(page, "Ver profesionales y precios").focus();
  await page.keyboard.press("Enter");
  await page.getByText(/26[.,]25/).waitFor();
  const choice = page.getByRole("radio").filter({ visible: true }).first();
  assert(await page.locator("#catalog-title").evaluate(el => document.activeElement === el));
  await choice.focus();
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  assert(await choice.evaluate(el => document.activeElement === el));
  await choice.press("Space");
  await page.locator('.catalog-options input[type="radio"]:checked').waitFor();
  assert(await choice.isChecked());
  assert.equal(await page.locator(".effective-price strong").innerText(), await choice.locator("..").locator("strong").innerText());
  await capture(page, "catalogo-precios", 390);
  await button(page, "Volver a servicios").click();
  await page.getByRole("heading", { name }).waitFor();
  await admin.getByLabel("Visible en el catálogo público").uncheck();
  const hidden = admin.waitForResponse(r => r.url() === url && r.request().method() === "POST");
  await save.click();
  assert.equal((await hidden).status(), 201);
  await admin.getByText("Servicio guardado.", { exact: true }).waitFor();
  assert.deepEqual((await read()).services, []);
  await page.reload();
  await page.getByText("Por ahora no hay servicios publicados.").waitFor();
  await verifyServiceNavigation(admin, button, a, b, api, capture);
  await page.close();
}

async function verifyServiceNavigation(admin, button, a, b, api, capture) {
  const back = button(admin, "← Regresar");
  const save = button(admin, "Guardar servicio");
  const cases = button(admin, "Casos");
  const logout = button(admin, "Cerrar sesión");
  const center = admin.getByLabel("Centro de trabajo", { exact: true });
  const title = admin.getByLabel("Nombre del servicio");
  const dirty = admin.getByText("Cambios sin guardar", { exact: true });
  const saved = admin.getByText("Servicio guardado.", { exact: true });
  const error = admin.locator(".service-definition").getByRole("alert");
  const url = api + "/api/" + services;
  const catalog = api + "/api/agenda/catalog";

  // Block the response, not the database transaction. A failed POST is intercepted
  // before forwarding; a failed refresh occurs after the real write.
  for (const [path, fail] of [[url, false], [catalog, false], [url, true], [catalog, true]]) {
    const draft = "Servicio de ensayo " + (path === url ? "A" : "B") + (fail ? " pendiente" : " actualizado");
    await title.fill(draft);
    const held = Promise.withResolvers();
    const pending = admin.waitForRequest(path);
    const resume = Promise.withResolvers();
    await admin.route(path, async route => {
      const response = fail ? null : await route.fetch();
      held.resolve(response?.status());
      await resume.promise;
      if (fail) await route.fulfill({ status: 503, json: { code: "REQUEST_FAILED" } });
      else await route.fulfill({ response });
    }, { times: 1 });
    await save.click();
    try {
      await pending;
      assert.equal(await held.promise, fail ? undefined : path === url ? 201 : 200);
      const record = await admin.request.get(catalog, { headers: { "X-FBE-Center": a.centerId } });
      assert.equal(record.status(), 200);
      assert.equal((await record.json()).services.some(item => item.name === draft), !fail || path === catalog);
      assert(await back.isDisabled());
      await cases.click();
      await button(admin, "Citas").click();
      await center.selectOption(b.centerId);
      await logout.click();
      assert.equal(await center.inputValue(), a.centerId);
      assert.equal(await title.inputValue(), draft);
      assert(await admin.getByText(/Espere para salir del editor/).isVisible());
      if (path === url && !fail) await capture(admin, "catalogo-guardando", 1440);
    } finally {
      resume.resolve();
    }
    await (fail ? error : saved).waitFor();
    assert.equal(await title.inputValue(), draft);
    assert.equal(await dirty.isVisible(), fail);
    assert.equal(await saved.isVisible(), !fail);
    assert(await back.isEnabled());
  }
  // Retry in the same editor after a failed refresh, then leave without a prompt.
  await save.click();
  await saved.waitFor();
  assert.equal(await admin.locator("#offer-heading").innerText(), await title.inputValue());
  await back.click();
  await admin.getByLabel("Buscar servicio").fill("");
  await button(admin, "Editar " + a.service.name).click();
  // UI-017 – native validation and failed POST/read never execute the deferred destination.
  const saveThenLeave = async () => {
    await back.click();
    await button(admin, "Guardar y continuar").click();
  };
  const originalName = await title.inputValue();
  await title.fill("");
  await saveThenLeave();
  assert.equal(await title.inputValue(), "");
  await title.fill(originalName);
  for (const path of [url, catalog]) {
    await admin.route(path, route => route.fulfill({ status: 503, json: { code: "REQUEST_FAILED" } }), { times: 1 });
    await saveThenLeave();
    await error.waitFor();
    assert.equal(await title.inputValue(), originalName);
  }
  await saveThenLeave();
  await button(admin, "Editar " + originalName).click();
  await title.fill("Borrador de otro servicio");
  await serviceDecision(admin, () => back.click(), true);
  await button(admin, "+ Nuevo servicio").click();
  assert.equal(await title.inputValue(), "");
  await back.click();
  await button(admin, "Editar Servicio de ensayo B pendiente").click();
  const price = admin.getByLabel("Precio por sesión (USD)");
  const custom = admin.locator('input[name^="price-"]').first();
  const quota = admin.getByLabel("Cantidad de citas");
  const team = admin.locator('input[name="team"]:checked');
  await title.fill("Borrador que debe conservarse");
  await price.fill("45.35");
  await custom.fill("28.35");
  await button(admin, "Aumentar cantidad").click();
  const values = () => Promise.all([title.inputValue(), price.inputValue(), custom.inputValue(), quota.inputValue(),
    team.evaluateAll(inputs => inputs.map(input => input.value))]);
  const original = await values();
  assert.equal(original[4].length, 2);
  for (const action of [() => cases.click(), () => center.selectOption(b.centerId), () => logout.click(), () => back.click()]) {
    await serviceDecision(admin, action, false);
    assert.deepEqual(await values(), original);
    assert.equal(await center.inputValue(), a.centerId);
    assert(await dirty.isVisible());
  }
  await serviceDecision(admin, () => cases.click(), true);
  await button(admin, "Configuración").click();
  await button(admin, "Editar Servicio de ensayo B pendiente").click();
  assert.equal(await title.inputValue(), "Servicio de ensayo B pendiente");
  await title.fill("Descartar antes del cambio de centro");
  await serviceDecision(admin, () => center.selectOption(b.centerId), true);
  await button(admin, "Casos").waitFor();
  assert.equal(await center.inputValue(), b.centerId);
  await button(admin, "Configuración").click();
  await admin.getByRole("heading", { name: "Servicios", exact: true }).waitFor();
  assert.equal(await title.count(), 0);
  assert.equal(await admin.getByText("Servicio de ensayo B pendiente").count(), 0);
  await button(admin, "Editar " + b.service.name).click();
  await title.fill("Descartar antes de salir");
  await serviceDecision(admin, () => logout.click(), true);
  await button(admin, "Iniciar sesión").waitFor();
}

export async function proveWrite({ page, button, api, firstCenter, otherCenter, leave, saveLabel,
  path, readPath, prepare, assertValues, stored, capture }) {
  const center = page.getByLabel("Centro de trabajo", { exact: true });
  const logout = button(page, "Cerrar sesión");
  const actions = [leave, () => center.selectOption(otherCenter), () => logout.click()];
  const preventsReload = () => page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  const url = api + "/api/" + path;
  const read = api + "/api/" + readPath;
  await prepare();
  assert(await preventsReload());
  for (const action of actions) {
    await confirmDiscard(page, action, false);
    await assertValues();
  }
  const hold = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const writes = [];
  await page.route(url, async route => {
    writes.push(route.request().postDataJSON().requestId);
    const reply = await route.fetch();
    assert.equal(reply.status(), 201);
    if (writes.length === 1) {
      hold.resolve();
      await resume.promise;
      return route.abort();
    }
    await route.fulfill({ response: reply });
  });
  const paused = Promise.withResolvers();
  const released = Promise.withResolvers();
  let readings = 0;
  await page.route(read, async route => {
    const reply = await route.fetch();
    if (++readings === 1) {
      paused.resolve();
      await released.promise;
      return route.abort();
    }
    await route.fulfill({ response: reply });
  });
  const block = async () => {
    assert(await preventsReload());
    for (const action of actions) await action();
    assert.equal(await center.inputValue(), firstCenter);
    await assertValues();
  };
  try {
    await button(page, saveLabel).click();
    await hold.promise;
    await block();
    resume.resolve();
    await button(page, "Verificar operación").click();
    await paused.promise;
    await block();
    released.resolve();
    await page.getByText("Guardado; vista pendiente de actualizar.", { exact: true }).waitFor();
    await capture();
    await button(page, "Actualizar vista").click();
    await page.getByText("Guardado y verificado.", { exact: true }).waitFor();
    assert.deepEqual(writes, [writes[0], writes[0]]);
    assert.match(writes[0], /^[a-f0-9-]{36}$/);
    assert.equal(readings, 2);
    assert.equal(await preventsReload(), false);
    await stored();
  } finally {
    resume.resolve();
    released.resolve();
    await page.unroute(url);
    await page.unroute(read);
  }
}

async function serviceDecision(page, action, discard) {
  await action();
  const modal = page.getByRole("dialog", { name: "Servicio con cambios sin guardar" });
  await modal.getByRole("button", { name: discard ? "Descartar y salir" : "Seguir editando" }).click();
  await modal.waitFor({ state: "hidden" });
}

export async function confirmDiscard(page, action, discard) {
  const confirm = page.waitForEvent("dialog").then(async dialog => {
    assert.equal(dialog.type(), "confirm");
    assert.match(dialog.message(), /descartar/i);
    if (discard) await dialog.accept();
    else await dialog.dismiss();
  });
  await Promise.all([confirm, action()]);
}
