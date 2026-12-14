import assert from "node:assert/strict";
import { test } from "node:test";

const base = process.env.LANDING_BASE_URL ?? "http://127.0.0.1:4317";

test("Separar cupo links to the Pasadía form while the event is active", async () => {
  const html = await (await fetch(base)).text();
  if (html.includes('id="pasadia-acacias"')) {
    const links = html.match(/<a\b[^>]*data-pasadia-registration[^>]*>[^<]*Separar cupo[\s\S]*?<\/a>/g) ?? [];
    assert.equal(links.length, 6);
    for (const link of links) assert.match(link, /href="\/pasadia"/);
    assert.doesNotMatch(html, /<dialog[^>]*id="lead-capture-dialog"/);
    const form = await fetch(`${base}/pasadia`);
    assert.equal(form.status, 200);
  } else {
    const description = html.match(/<p id="lead-capture-description">([^<]+)<\/p>/)?.[1] ?? "";
    assert.match(description, /registro de interés/i);
    assert.doesNotMatch(description, /Suba|13 de diciembre|20 de diciembre/i);
    assert.doesNotMatch(html, /<a[^>]*data-pasadia-registration/);
  }
});

test("the landing uses the original project logo without desktop or mobile menus", async () => {
  const html = await (await fetch(base)).text();
  const header = html.match(/<header\b[^>]*>[\s\S]*?<\/header>/)?.[0] ?? "";
  const footer = html.match(/<footer\b[^>]*>[\s\S]*?<\/footer>/)?.[0] ?? "";
  assert.doesNotMatch(header, /<nav\b|Menú|menu-toggle|mobile-navigation/);
  for (const region of [header, footer]) {
    assert.match(region, /src="\/brand\/jardines-del-encanto-refinado.svg"/);
    assert.match(region, /alt="Jardines del Encanto"/);
    assert.match(region, /width="980" height="1160"/);
  }
  const logo = await fetch(`${base}/brand/jardines-del-encanto-refinado.svg`);
  assert.equal(logo.status, 200);
  assert.match(logo.headers.get("content-type"), /image\/svg\+xml/);
});

test("the public landing renders the supplied offer and correct WhatsApp destination", async () => {
  const response = await fetch(base);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /lang="es-CO"/);
  assert.match(html, /13 millones/);
  assert.match(html, /7 × 14/);
  assert.match(html, /24 meses/);
  assert.match(html, /https:\/\/wa\.me\/573008348478\?text=/);
  assert.match(html, /Visualización arquitectónica/);
  assert.match(html, /no refleja disponibilidad en tiempo real/);
  assert.doesNotMatch(html, /The project foundation is ready/);
});

test("actual media, architectural film and original PDF are served", async () => {
  for (const [path, type] of [
    ["/media/aerial-960.webp", "image/webp"],
    ["/media/entrance-960.webp", "image/webp"],
    ["/media/neighborhood-960.webp", "image/webp"],
    ["/media/gate-960.webp", "image/webp"],
    ["/media/masterplan.webp", "image/webp"],
    ["/media/plano-jardines-del-encanto.pdf", "application/pdf"],
    ["/media/recorrido-arquitectonico.mp4", "video/mp4"],
  ]) {
    const response = await fetch(`${base}${path}`, { method: "HEAD" });
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type"), new RegExp(type));
    assert.ok(Number(response.headers.get("content-length")) > 0, path);
  }
});

test("existing infrastructure health contract and security headers remain intact", async () => {
  const response = await fetch(`${base}/health`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "ok");
  const page = await fetch(base);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
});

test("the landing keeps the project offer and explorer without an unconfirmed event countdown", async () => {
  const html = await (await fetch(base)).text();
  assert.match(html, /Precio de lanzamiento/);
  assert.match(html, /Separar cupo|Quiero mi cupo/);
  assert.match(html, /data-hero-film/);
  assert.doesNotMatch(html, /data-event-start=|Tiempo restante para la feria/);
  assert.doesNotMatch(html, /Ciclo diario/);
  const hero = html.match(/<section[^>]*id="inicio"[\s\S]*?<\/section>/)?.[0] ?? "";
  assert.ok(hero);
  assert.doesNotMatch(hero, /ACACÍAS, META/);
  assert.doesNotMatch(html, /El contador se reinicia|No indica el vencimiento/);
  assert.match(html, /data-plan-explorer/);
  assert.match(html, /<svg[^>]+data-masterplan/);
  assert.doesNotMatch(html, /Descargar plano PDF/);
});

test("outside the Pasadía the landing keeps a named cupo dialog and explicit contact consent", async () => {
  const html = await (await fetch(base)).text();
  if (html.includes('id="pasadia-acacias"')) return;
  assert.match(html, /lead-capture-title/);
  assert.match(html, /Nombre completo/);
  assert.match(html, /Número de celular/);
  assert.match(html, /Autorizo a Jardines del Encanto/);
  assert.match(html, /name="consent"/);
  assert.doesNotMatch(html, /No hay formularios de captación/);
});

test("the Acacías day trip publishes confirmed rates and leaves logistics pending", async () => {
  const html = await (await fetch(base)).text();
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? "";
  const event = main.match(/<section[^>]*id="pasadia-acacias"[\s\S]*?<\/section>/)?.[0] ?? "";
  if (Date.now() >= Date.parse("2026-12-21T00:00:00-05:00")) {
    assert.equal(event, "");
    return;
  }
  assert.ok(event);
  assert.ok(main.indexOf('id="pasadia-acacias"') < main.indexOf('class="facts-section"'));
  assert.match(event, /dateTime="2026-12-20"/i);
  assert.match(event, /Acacías, Meta/i);
  assert.match(event, /Con transporte de ida y vuelta/);
  assert.match(event, /\$80\.000/);
  assert.match(event, /\$40\.000/);
  assert.match(event, /cuando estén definidos/);
  assert.doesNotMatch(event, /Cámara de Comercio|sorteo|\d+:\d{2}/i);
  const anchor = event.match(/<a\b[^>]*data-pasadia-contact[^>]*>[\s\S]*?<\/a>/)?.[0];
  assert.ok(anchor);
  const url = new URL(anchor.match(/href="([^"]+)"/)[1].replaceAll("&amp;", "&"));
  assert.equal(url.origin, "https://wa.me");
  assert.equal(url.pathname, "/573008348478");
  assert.match(url.searchParams.get("text"), /Acacías el 20 de diciembre/);
  assert.match(anchor, /target="_blank"/);
  assert.match(anchor, /rel="noopener noreferrer"/);
});

test("the event reflows, navigates and opens only the intended WhatsApp draft", {
  skip: !process.env.HERO_PLAYWRIGHT_MODULE || Date.now() >= Date.parse("2026-12-21T00:00:00-05:00"),
}, async () => {
  const { chromium } = await import(process.env.HERO_PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.HERO_CHROMIUM_PATH ? { executablePath: process.env.HERO_CHROMIUM_PATH } : {}),
  });
  try {
    for (const width of [320, 390, 768, 1440]) {
      const context = await browser.newContext({
        viewport: { width, height: 1000 },
        reducedMotion: width === 1440 ? "no-preference" : "reduce",
      });
      // A returning visitor has already seen the automatic interest prompt.
      // Its first-visit trigger is covered separately by the hero browser tests.
      await context.addInitScript(() => sessionStorage.setItem("jardines-capture-seen-v1", "1"));
      // Keep external navigation local: no WhatsApp request or message is sent.
      await context.route("https://wa.me/**", route => route.fulfill({
        status: 200, contentType: "text/html", body: "<p>Local navigation fixture</p>",
      }));
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(base);
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px overflow`);
      assert.equal(await page.locator("header nav, .menu-toggle, .mobile-navigation").count(), 0);
      for (const image of await page.locator("header .brand-logo, footer .brand-logo").all()) {
        await image.scrollIntoViewIfNeeded();
        await page.waitForFunction(el => el.complete && el.naturalWidth > 0, await image.elementHandle());
        assert.ok(await image.evaluate(el => el.complete && el.naturalWidth > 0));
        const size = await image.boundingBox();
        assert.ok(size.width >= 88 && size.height > size.width, "original logo retains its portrait proportions");
      }
      await page.locator(".hero-event-link").click();
      await page.waitForURL("**/#pasadia-acacias");
      const event = page.locator("#pasadia-acacias");
      assert.equal(await event.locator("time").getAttribute("datetime"), "2026-12-20");
      assert.match(await event.locator("h2").innerText(), /Visita tu lote/);
      assert.match(await event.innerText(), /ACACÍAS, META/);
      const contact = event.locator("[data-pasadia-contact]");
      await contact.focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      assert.ok(await contact.evaluate(el => el.matches(":focus-visible")));
      assert.notEqual(await contact.evaluate(el => getComputedStyle(el).outlineStyle), "none");
      if (process.env.EVENT_SCREENSHOT_DIR) {
        await event.screenshot({ path: `${process.env.EVENT_SCREENSHOT_DIR}/pasadia-event-${width}.png` });
      }
      const popupPromise = page.waitForEvent("popup");
      await contact.click();
      const popup = await popupPromise;
      await popup.waitForURL("https://wa.me/**");
      const destination = new URL(popup.url());
      assert.equal(destination.hostname, "wa.me");
      assert.equal(destination.pathname, "/573008348478");
      assert.match(destination.searchParams.get("text"), /Acacías el 20 de diciembre/);
      await popup.close();
      await page.locator(".hero-actions [data-pasadia-registration]").click();
      await page.waitForURL("**/pasadia");
      await page.getByRole("heading", { name: "Inscripción al pasadía" }).waitFor();
      await page.getByRole("button", { name: "Generar cupón por pagar" }).waitFor();
      const consent = page.getByRole("checkbox", { name: /Autorizo usar mis datos/ });
      assert.equal(await consent.isChecked(), false);
      assert.equal(await consent.getAttribute("required"), "");
      assert.equal(await page.locator("dialog[open]").count(), 0);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally {
    await browser.close();
  }
});
