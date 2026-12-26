// End-to-end test in a real browser engine, with a simulated Home Assistant.
// Requires the dev dependencies:  npm install && npx playwright install chromium
// Run with:  npm run test:e2e   (about 90 seconds: three short tests, the import, the editor and the clock layout)
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const CARD = fileURLToPath(new URL("../dist/pvt-vigilance-card.js", import.meta.url));

const STUBS = `
<style>body{margin:0;padding:16px;background:#111;font-family:sans-serif;
  --primary-color:#03a9f4;--primary-text-color:#e1e1e1;--secondary-text-color:#9b9b9b;
  --card-background-color:#1c1c1c;--divider-color:rgba(225,225,225,.12);}
  #host{width:420px}</style>
<div id="host"></div>
<script>
customElements.define("ha-card", class extends HTMLElement {
  constructor(){ super(); this.attachShadow({mode:"open"}).innerHTML =
    '<style>:host{display:block;background:var(--card-background-color);border-radius:12px;color:var(--primary-text-color)}</style><slot></slot>'; }
});
customElements.define("ha-icon", class extends HTMLElement {});
customElements.define("ha-form", class extends HTMLElement {});
/* simulated Home Assistant for the "Create helpers" button */
window.makeHelperHass = function (lang, admin) {
  const log = { ws: [], api: [] }, registry = [];
  let flows = 0;
  const slug = function (s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, ""); };
  window.__hlog = log;
  return {
    language: lang, locale: { language: lang }, states: {}, user: { is_admin: admin },
    callWS: async function (msg) {
      log.ws.push(msg.type);
      await new Promise(function (r) { setTimeout(r, 5); });
      if (msg.type === "config/entity_registry/list") return registry;
      const d = msg.type.split("/")[0];
      registry.push({ entity_id: d + "." + slug(msg.name), platform: d, unique_id: slug(msg.name) });
      return { id: slug(msg.name) };
    },
    callApi: async function (method, path, data) {
      log.api.push(path);
      await new Promise(function (r) { setTimeout(r, 5); });
      if (path === "config/config_entries/flow") { flows += 1; return { type: "menu", flow_id: "f" + flows }; }
      if (data.next_step_id) return { type: "form", flow_id: path.split("/").pop() };
      registry.push({ entity_id: "sensor." + slug(data.name), platform: "template", config_entry_id: "e" + flows });
      return { type: "create_entry", result: { entry_id: "e" + flows } };
    }
  };
};
window.mountEditor = function (config, hass) {
  const ed = document.createElement("pvt-vigilance-card-editor");
  ed._hpWait = 1;
  window.__configs = [];
  ed.addEventListener("config-changed", function (ev) { window.__configs.push(ev.detail.config); });
  ed.setConfig(config);
  ed.hass = hass;
  document.getElementById("host").innerHTML = "";
  document.getElementById("host").appendChild(ed);
  window.editor = ed;
  return ed;
};
window.makeHass = function (lang, states, store, stats) {
  const log = { ws: [], services: [] };
  window.__log = log;
  window.__store = store;
  return {
    language: lang, locale: { language: lang }, states: states, user: { is_admin: true },
    callWS: async function (msg) {
      log.ws.push(JSON.parse(JSON.stringify(msg)));
      await new Promise(function (r) { setTimeout(r, 5); });
      if (msg.type === "frontend/get_user_data") return { value: window.__store };
      if (msg.type === "frontend/set_user_data") { window.__store = JSON.parse(JSON.stringify(msg.value)); return null; }
      if (msg.type === "recorder/statistics_during_period") return stats || {};
      if (msg.type === "history/history_during_period") return {};
      throw new Error("unexpected " + msg.type);
    },
    callService: async function (domain, service, data) {
      const rec = { call: domain + "." + service, entity: data.entity_id, at: performance.now() };
      log.services.push(rec);
      await new Promise(function (r) { setTimeout(r, 15); });
      rec.done = performance.now();
    }
  };
};
window.mount = function (config, hass) {
  const card = document.createElement("pvt-vigilance-card");
  card.setConfig(Object.assign({ type: "custom:pvt-vigilance-card" }, config));
  document.getElementById("host").innerHTML = "";
  document.getElementById("host").appendChild(card);
  card.hass = hass;
  window.card = card;
  return card;
};
/* simulated participant: answers each stimulus after delayMs, with an optional false start */
window.participant = function (delayMs, mode, falseStartAtWait) {
  return new Promise(function (resolve) {
    const card = window.card;
    const arena = card.shadowRoot.getElementById("arena");
    let lastStim = null, waits = 0, inWait = false;
    const fire = function () {
      if (mode === "keyboard") arena.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, composed: true }));
      else arena.dispatchEvent(new PointerEvent("pointerdown", { pointerType: mode, button: 0, bubbles: true, composed: true }));
    };
    const tick = function () {
      if (card._phase === "done" || card._phase === "idle") { resolve(card._phase); return; }
      if (card._phase === "wait" && !inWait) {
        inWait = true; waits += 1;
        if (waits === falseStartAtWait) setTimeout(fire, 100);
      }
      if (card._phase !== "wait") inWait = false;
      if (card._phase === "stim" && card._stimT !== lastStim) {
        lastStim = card._stimT;
        setTimeout(fire, delayMs);
      }
      setTimeout(tick, 4);
    };
    tick();
  });
};
</script>`;

const ENTITIES = {
  "input_number.s": { state: "0" }, "input_number.m": { state: "0" }, "input_number.b": { state: "0" },
  "input_number.w": { state: "0" }, "input_number.l": { state: "0" }, "input_number.f": { state: "0" },
  "input_datetime.d": { state: "2026-01-01 08:00:00" }, "counter.c": { state: "0" }
};
const HELPERS = {
  score_entity: "input_number.s", mean_entity: "input_number.m", best_entity: "input_number.b",
  worst_entity: "input_number.w", lapses_entity: "input_number.l", false_entity: "input_number.f",
  last_entity: "input_datetime.d", count_entity: "counter.c"
};
const shadowText = (page, id) => page.evaluate((i) => {
  const el = window.card.shadowRoot.getElementById(i); return el ? el.textContent : null;
}, id);

const browser = await chromium.launch();
const page = await browser.newPage();
page.on("pageerror", (e) => { console.error("PAGE ERROR:", e.message); process.exitCode = 1; });
await page.setContent("<!doctype html><html><body>" + STUBS + "</body></html>");
await page.addScriptTag({ path: CARD });

/* 1. full test with a mouse, one false start, helpers mirrored */
await page.evaluate(([states, helpers]) => {
  window.mount(Object.assign({ layout: "classic", duration: 30, isi_min: 1, isi_max: 1.5, warmup: 1 }, helpers),
    window.makeHass("en", states, null));
}, [ENTITIES, HELPERS]);
await page.waitForFunction(() => window.card._store !== undefined && window.card._store !== null);
assert.equal(await shadowText(page, "hchip"), "To do today");
await page.evaluate(() => window.card.shadowRoot.getElementById("startbtn").click());
const end1 = await page.evaluate(() => window.participant(250, "mouse", 4));
assert.equal(end1, "done");
await page.waitForFunction(() => window.__store && window.__store.tests && window.__store.tests.length === 1, null, { timeout: 5000 });
await page.waitForFunction(() => window.__log.services.some((s) => s.call === "input_datetime.set_datetime"), null, { timeout: 5000 });
const r1 = await page.evaluate(() => ({ store: window.__store, services: window.__log.services, saved: window.card.shadowRoot.getElementById("dsavedtxt").textContent }));
const e = r1.store.tests[0];
console.log("test 1 entry:", JSON.stringify(e));
assert.ok(e[1] >= 240 && e[1] <= 290, "mean reaction time close to the simulated 250 ms, got " + e[1]);
assert.ok(e[2] <= e[1] && e[3] >= e[1], "best <= mean <= worst");
assert.equal(e[6], 1, "one false start");
assert.equal(e[8], "mouse");
assert.ok(e[4] >= 80 && e[4] < 100, "score penalised by the false start, got " + e[4]);
assert.equal(r1.saved, "Saved to your history");
const order = r1.services.map((s) => s.call);
const iCounter = order.indexOf("counter.increment"), iDate = order.indexOf("input_datetime.set_datetime");
assert.equal(order.filter((c) => c === "input_number.set_value").length, 6);
assert.ok(order.lastIndexOf("input_number.set_value") < iCounter && iCounter < iDate, "write order values -> counter -> date");
const numbersDone = Math.max(...r1.services.filter((s) => s.call === "input_number.set_value").map((s) => s.done));
assert.ok(r1.services[iCounter].at >= numbersDone, "counter written after the values were stored");
await page.evaluate(() => window.card.shadowRoot.getElementById("closebtn").click());
assert.equal(await shadowText(page, "hchip"), "Done today");
assert.ok(await page.evaluate(() => !!window.card.shadowRoot.querySelector("#hdays svg")), "7-day chart rendered");
console.log("test 1 OK: timing, score, store, write order, history");

/* 2. keyboard answers, then the page is hidden: the test must be interrupted */
await page.evaluate(() => window.mount({ layout: "classic", duration: 30, isi_min: 1, isi_max: 1.2, warmup: 0 }, window.makeHass("en", {}, null)));
await page.waitForFunction(() => window.card._store !== null && window.card._store !== undefined);
await page.evaluate(() => { window.card.shadowRoot.getElementById("startbtn").click(); window.participant(220, "keyboard", 0); });
await page.waitForFunction(() => window.card._rts && window.card._rts.length >= 2, null, { timeout: 15000 });
const kb = await page.evaluate(() => window.card._mods.keyboard);
assert.ok(kb >= 2, "keyboard answers counted");
await page.evaluate(() => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  document.dispatchEvent(new Event("visibilitychange"));
});
assert.equal(await page.evaluate(() => window.card._phase), "idle");
assert.match(await shadowText(page, "ilast"), /interrupted/);
await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => false }); });
assert.equal(await page.evaluate(() => window.__store), null, "an interrupted test is not saved");
console.log("test 2 OK: keyboard input, interruption on hidden page");

/* 3. Italian UI and one-time import of a history recorded in helpers (synthetic data) */
const H = 3600000, t0 = Date.UTC(2026, 0, 12, 9), t1 = Date.UTC(2026, 0, 13, 15);
const stats = {
  "sensor.sm": [{ start: t0, end: t0 + H, mean: 310, min: 310, max: 310 }, { start: t1, end: t1 + H, mean: 300, min: 300, max: 300 }],
  "sensor.sb": [{ start: t0, end: t0 + H, mean: 270, min: 270, max: 270 }, { start: t1, end: t1 + H, mean: 262, min: 262, max: 262 }],
  "sensor.sw": [{ start: t0, end: t0 + H, mean: 360, min: 360, max: 360 }, { start: t1, end: t1 + H, mean: 355, min: 355, max: 355 }],
  "sensor.sc": [{ start: t0, end: t0 + H, mean: 1, min: 1, max: 1 }, { start: t1, end: t1 + H, mean: 2, min: 2, max: 2 }]
};
await page.evaluate((st) => window.mount({ layout: "classic",
  stat_mean_entity: "sensor.sm", stat_best_entity: "sensor.sb", stat_worst_entity: "sensor.sw", stat_count_entity: "sensor.sc"
}, window.makeHass("it", {}, null, st)), stats);
await page.waitForFunction(() => window.__store && window.__store.migrated === true, null, { timeout: 5000 });
const r3 = await page.evaluate(() => ({ store: window.__store, note: window.card.shadowRoot.getElementById("hnote").textContent,
  head: window.card.shadowRoot.querySelector(".hhead span").textContent, start: window.card.shadowRoot.getElementById("startlbl").textContent }));
assert.equal(r3.store.tests.length, 2);
assert.equal(r3.store.imported, 2);
assert.equal(r3.head, "Storico");
assert.equal(r3.start, "Inizia il test");
assert.match(r3.note, /2 test dal .* 2 importati dagli helper$/);
console.log("test 3 OK: Italian UI, import from helpers (" + r3.note + ")");

/* 4. visual editor: one-click creation of the helpers */
const hp = (sel) => page.evaluate((q) => { const el = window.editor.querySelector(q); return el ? { text: el.textContent, hidden: el.hidden } : null; }, sel);
await page.evaluate(() => window.mountEditor({ type: "custom:pvt-vigilance-card", duration: 120 }, window.makeHelperHass("en", true)));
await page.waitForFunction(() => window.editor.querySelector(".pvt-hp button"), null, { timeout: 5000 });
assert.equal((await hp(".pvt-hp-s")).text, "0 of 12 helpers linked");
assert.equal((await hp(".pvt-hp button")).text, "Create helpers");
await page.evaluate(() => window.editor.querySelector(".pvt-hp button").click());
assert.equal((await hp(".pvt-hp button")).text, "Creating helpers...");
await page.waitForFunction(() => /^Done:/.test(window.editor.querySelector(".pvt-hp-s").textContent), null, { timeout: 15000 });
const r4 = await page.evaluate(() => ({ status: window.editor.querySelector(".pvt-hp-s").textContent, configs: window.__configs, log: window.__hlog }));
assert.match(r4.status, /^Done: 13 created, 0 already present\./);
assert.equal(r4.configs.length, 1);
const cfg4 = r4.configs[0];
assert.equal(cfg4.duration, 120, "existing options are kept");
for (const k of ["score_entity", "mean_entity", "best_entity", "worst_entity", "lapses_entity", "false_entity", "last_entity",
  "count_entity", "stat_mean_entity", "stat_best_entity", "stat_worst_entity", "stat_count_entity"]) assert.ok(cfg4[k], "linked " + k);
assert.equal(cfg4.last_entity, "input_datetime.pvt_b_last_test");
assert.equal(cfg4.stat_mean_entity, "sensor.pvt_b_history_mean_time");
assert.equal(r4.log.ws.filter((t) => /\/create$/.test(t)).length, 8);
assert.equal(r4.log.api.filter((p) => p === "config/config_entries/flow").length, 5);
/* a user who is not an administrator sees no button */
await page.evaluate(() => window.mountEditor({ type: "custom:pvt-vigilance-card" }, window.makeHelperHass("it", false)));
await page.waitForFunction(() => window.editor.querySelector(".pvt-hp button"), null, { timeout: 5000 });
assert.equal((await hp(".pvt-hp button")).hidden, true);
assert.equal((await hp(".pvt-hp-s")).text, "Solo un amministratore pu\u00f2 creare gli helper.");
assert.equal((await hp(".pvt-hp-t")).text, "Helper per automazioni e backup");
console.log("test 4 OK: editor button creates and links 13 helpers; hidden for non-administrators");

/* 5. clock layout, full test: no score on screen, same writes as before, nothing but the test while it runs */
const visible = (ids, p = page) => p.evaluate((l) => l.filter((i) => {
  const root = window.card.shadowRoot, el = root.getElementById(i), dlg = root.getElementById("testdlg");
  if (dlg.open && !dlg.contains(el)) return false; /* covered by the full-page test */
  return el && el.getBoundingClientRect().height > 0;
}), ids);
await page.evaluate(([states, helpers]) => {
  window.mount(Object.assign({ duration: 30, isi_min: 1, isi_max: 1.5, warmup: 1 }, helpers), window.makeHass("en", states, null));
}, [ENTITIES, HELPERS]);
await page.waitForFunction(() => /No test yet/.test(window.card.shadowRoot.getElementById("cverd").textContent));
await page.evaluate(() => window.card.shadowRoot.getElementById("startbtn").click());
assert.deepEqual(await visible(["cdial", "hhead", "hchart", "startbtn", "crows", "arena", "hsub"]), ["arena"]);
assert.equal(await page.evaluate(() => window.participant(250, "touch", 3)), "done");
await page.waitForFunction(() => window.__log.services.some((s) => s.call === "input_datetime.set_datetime"), null, { timeout: 5000 });
const r5 = await page.evaluate(() => ({ store: window.__store, services: window.__log.services, text: window.card.shadowRoot.querySelector("ha-card").innerText,
  ring: !!window.card.shadowRoot.querySelector(".ringwrap, .chip") }));
const e5 = r5.store.tests[0];
console.log("test 5 entry:", JSON.stringify(e5));
assert.ok(e5[1] >= 240 && e5[1] <= 290);
assert.ok(e5[4] > 0 && e5[4] < 100, "the score is still computed and stored");
assert.deepEqual(r5.services.map((s) => s.call).slice(-2), ["counter.increment", "input_datetime.set_datetime"]);
assert.equal(r5.services[0].entity, "input_number.s", "score written first");
assert.equal(r5.ring, false);
assert.doesNotMatch(r5.text, /points|score/i);
assert.match(r5.text, /Mean time[^]*Best[^]*Worst[^]*Lapses[^]*False starts[^]*Saved to your history/);
await page.evaluate(() => window.card.shadowRoot.getElementById("closebtn").click());
assert.match(await shadowText(page, "hsub"), /^Today at /);
assert.equal(await shadowText(page, "startlbl"), "Repeat test");
assert.equal(await page.evaluate(() => window.card.shadowRoot.querySelectorAll(".seg").length), 1);
assert.deepEqual(await visible(["cdial", "hchart", "arena"]), ["cdial", "hchart"]);
/* interrupted test: the notice takes the place of the second line */
await page.evaluate(() => { window.card.shadowRoot.getElementById("startbtn").click(); window.card._abort(window.card._t("interrupted")); });
assert.match(await shadowText(page, "cline2"), /interrupted/);
assert.equal(await page.evaluate(() => window.__store.tests.length), 1);
console.log("test 5 OK: clock layout, full test, score hidden but written");

/* 6. clock layout with fixed date and invented history, in every theme, language and state */
const LIGHT = "--primary-color:#009ac7;--primary-text-color:#141414;--secondary-text-color:#5e5e5e;--card-background-color:#fff;--divider-color:rgba(0,0,0,.12);";
const COMMON = "--warning-color:#ffa600;--error-color:#db4437;--success-color:#43a047;--text-primary-color:#fff;";
const NOW = "2026-12-25T09:30:00+01:00";
const day = (d, h, m) => new Date(Date.parse("2026-12-25T00:00:00+01:00") + ((d * 24 + h) * 60 + m) * 60000).getTime();
const T = (d, h, m, mean, low, high) => [day(d, h, m), mean, low, high, 95, 0, 0, 1, "touch"];
const HISTORY = [T(-300, 4, 0, 400, 300, 640), T(-299, 3, 10, 390, 300, 600), T(-298, 4, 30, 386, 290, 600), T(-120, 15, 0, 310, 250, 420),
  T(-20, 9, 0, 280, 230, 390), T(-19, 10, 0, 284, 235, 380), T(-18, 9, 30, 282, 236, 400), T(-6, 13, 10, 306, 250, 400),
  T(-4, 17, 0, 294, 236, 412), T(-3, 20, 0, 320, 255, 390), T(0, 8, 46, 279, 238, 329)];
const PENDING = HISTORY.slice(0, -1);
const open = async (o) => {
  const c = await browser.newContext({ timezoneId: "Europe/Berlin", viewport: { width: o.width || 460, height: 1100 }, hasTouch: true });
  const p = await c.newPage();
  p.on("pageerror", (err) => { console.error("PAGE ERROR:", err.message); process.exitCode = 1; });
  await p.clock.setFixedTime(new Date(NOW));
  await p.setContent("<!doctype html><html><body>" + STUBS + "</body></html>");
  await p.evaluate(([v, w]) => { document.body.style.cssText = v; document.getElementById("host").style.width = w + "px"; },
    [COMMON + (o.light ? LIGHT + "background:#fafafa" : ""), o.card || 420]);
  await p.addScriptTag({ path: CARD });
  await p.evaluate(([cfg, lang, tests, states]) => window.mount(cfg, window.makeHass(lang, states || {}, tests && { v: 1, tests })),
    [o.config || {}, o.lang || "it", o.tests || null, o.states || null]);
  await p.waitForFunction(() => window.card._store && !window.card._storeLoading);
  await p.waitForTimeout(80);
  return p;
};
const txt = (p, id) => shadowText(p, id);
const key = async (p, id, k) => { await p.evaluate((i) => window.card.shadowRoot.getElementById(i).focus(), id); await p.keyboard.press(k); };
/* text at least 12 px on screen, texts of the dial inside the card */
const readable = (p) => p.evaluate(() => {
  const root = window.card.shadowRoot, bad = [], box = root.querySelector("ha-card").getBoundingClientRect();
  root.querySelectorAll("#idle *").forEach((el) => {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return;
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    const svg = el.closest("svg"), scale = svg ? svg.getBoundingClientRect().width / svg.viewBox.baseVal.width : 1;
    if (parseFloat(getComputedStyle(el).fontSize) * scale < 11.7) bad.push("small: " + el.textContent);
    if (r.left < box.left || r.right > box.right + 0.5) bad.push("outside: " + el.textContent);
  });
  const texts = [...root.querySelectorAll(".cnum")].concat(root.getElementById("cmid"));
  texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => {
    const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
    if (x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom) bad.push("overlap: " + a.textContent + "/" + b.textContent);
  }));
  const arc = root.querySelector(".cshow"), words = document.createRange();
  words.selectNodeContents(root.getElementById("cmid"));
  if (arc) for (let i = 0; i <= 10; i++) {
    const q = arc.getPointAtLength(arc.getTotalLength() * i / 10).matrixTransform(arc.getScreenCTM());
    for (const r of words.getClientRects()) {
      if (r.width < root.getElementById("cmid").clientWidth && q.x > r.left - 1 && q.x < r.right + 1 && q.y > r.top + 1 && q.y < r.bottom - 1) bad.push("arc over the text");
    }
  }
  root.querySelectorAll("#hchart svg").forEach((svg) => {
    const l = [...svg.querySelectorAll("text")].map((t) => [t.textContent, t.getBoundingClientRect()]);
    l.forEach(([n, x], i) => l.slice(i + 1).forEach(([m, y]) => {
      if (x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 4 && y.top < x.bottom - 4) bad.push("chart overlap: " + n + "/" + m);
    }));
  });
  return bad;
});
for (const layout of ["clock", "classic"]) for (const light of [false, true]) for (const lang of ["en", "it", "de"])
  for (const tests of [null, HISTORY.slice(-1), PENDING, HISTORY]) {
    const p = await open({ config: { layout }, light, lang, tests });
    const text = await p.evaluate(() => window.card.shadowRoot.querySelector("ha-card").innerText);
    assert.doesNotMatch(text, /undefined|NaN|\{\w+\}/);
    if (layout === "classic") {
      assert.ok(await p.evaluate(() => !!window.card.shadowRoot.getElementById("iring")));
      assert.match(text, { en: /points/, it: /punti/, de: /Punkte/ }[lang]);
    } else {
      assert.doesNotMatch(text, /punti|points|punteggio|score|punkt/i);
      assert.deepEqual(await readable(p), []);
      assert.equal(await p.evaluate(() => window.card.shadowRoot.querySelectorAll(".chand").length), tests ? 1 : 0);
    }
    await p.context().close();
  }
console.log("test 6 OK: both layouts, dark and light, en, it and de, empty / one test / to do / done");

/* 7. clock layout: texts, picks by touch and keyboard, periods */
const c7 = await open({ tests: HISTORY, config: { mean_entity: "input_number.m" }, states: { "input_number.m": { state: "279" } } });
assert.equal(await txt(c7, "hsub"), "Oggi alle 08:46");
assert.equal(await txt(c7, "cverd"), "Riflessi brillanti");
assert.equal(await txt(c7, "cline2"), "46 ms pi\u00f9 veloce della tua media");
assert.equal(await txt(c7, "startlbl"), "Ripeti il test");
assert.match(await txt(c7, "cmid"), /^La tua ora9\u201311282 ms$/);
assert.match(await txt(c7, "crows"), /^Pi\u00f9 pronto tra le 9 e le 11282 msPi\u00f9 lento tra le 3 e le 5392 ms$/);
assert.match(await txt(c7, "clegend"), /^fino a 321 msda 322 a 354da 355, lapse$/);
const dial = await c7.evaluate(() => { const r = window.card.shadowRoot.getElementById("cdial").getBoundingClientRect(); return { x: r.x, y: r.y, s: r.width / 400 }; });
const tapDial = (x, y) => c7.touchscreen.tap(dial.x + x * dial.s, dial.y + y * dial.s);
await tapDial(155, 230); // 3-5 is below on the left
const picked = await txt(c7, "cmid");
assert.match(picked, /test/);
await tapDial(155, 230);
assert.match(await txt(c7, "cmid"), /^La tua ora/, "second tap on the same band");
await tapDial(200, 60);
assert.equal(await txt(c7, "cmid"), "nessun test11\u201313");
await tapDial(200, 150);
assert.match(await txt(c7, "cmid"), /^La tua ora/, "tap on the center");
const vt = (id) => c7.evaluate((i) => window.card.shadowRoot.getElementById(i).getAttribute("aria-valuetext"), id);
assert.equal(await vt("cdial"), "dalle 9 alle 11, 282 millisecondi, 3 test");
await key(c7, "cdial", "ArrowLeft");
assert.equal(await vt("cdial"), "dalle 7 alle 9, 279 millisecondi, 1 test");
await key(c7, "cdial", "ArrowRight"); await key(c7, "cdial", "ArrowRight");
assert.equal(await vt("cdial"), "dalle 11 alle 13, nessun test");
await key(c7, "cdial", "Escape");
/* history */
assert.equal(await txt(c7, "hn"), "medio 300 ms \u00b7 4 test");
assert.equal(await txt(c7, "hptitle"), "Ultimi 7 giorni: 300 ms");
const col = (i, n) => c7.evaluate(([k, m]) => { const r = window.card.shadowRoot.getElementById("hchart").getBoundingClientRect();
  return { x: r.x + r.width * (31 + 365 * (k + 0.5) / m) / 400, y: r.y + r.height / 2 }; }, [i, n]);
const tapCol = async (i, n) => { const q = await col(i, n); await c7.touchscreen.tap(q.x, q.y); };
await tapCol(2, 7);
assert.equal(await txt(c7, "hptitle"), "lun 21 dic: 294 ms");
assert.equal(await txt(c7, "hpsub"), "da 236 a 412 \u00b7 1 test");
await tapCol(1, 7);
assert.equal(await txt(c7, "hptitle"), "dom 20 dic");
assert.equal(await txt(c7, "hpsub"), "nessun test");
await tapCol(1, 7);
assert.match(await txt(c7, "hptitle"), /^Ultimi 7 giorni/);
const a = await col(0, 7), b = await col(3, 7);
await c7.mouse.move(a.x, a.y); await c7.mouse.down(); await c7.mouse.move(b.x, b.y, { steps: 5 }); await c7.mouse.up();
assert.equal(await txt(c7, "hptitle"), "mar 22 dic: 320 ms", "dragging");
await key(c7, "hchart", "ArrowRight");
assert.equal(await txt(c7, "hptitle"), "mer 23 dic");
const period = (p) => c7.evaluate((v) => window.card.shadowRoot.querySelector('.cperiods [data-p="' + v + '"]').click(), p);
await period(30);
assert.equal(await txt(c7, "hptitle"), "Ultimi 30 giorni: 292 ms", "changing period clears the pick");
assert.equal(await c7.evaluate(() => window.card.shadowRoot.querySelectorAll(".hcaps").length), 7);
await period(365);
assert.match(await txt(c7, "hptitle"), /^Ultimi 12 mesi: \d+ ms$/);
assert.equal(await txt(c7, "hlrange"), "migliori e peggiori medi");
await key(c7, "hchart", "ArrowLeft");
assert.equal(await txt(c7, "hptitle"), "dicembre 2026: 292 ms");
assert.equal(await c7.evaluate(() => window.card.shadowRoot.querySelectorAll('[aria-pressed="true"]').length), 1);
await c7.context().close();
/* to do today, history closed, default period */
const c8 = await open({ tests: PENDING, config: { history_open: false, default_period: 30 } });
assert.equal(await txt(c8, "cverd"), "Non hai ancora fatto il test");
assert.equal(await txt(c8, "cline2"), "Di solito sei pi\u00f9 pronto tra le 9 e le 11");
assert.match(await txt(c8, "hsub"), /^Ultimo test: 22\/12 alle 20:00$/);
assert.equal(await txt(c8, "startlbl"), "Inizia il test");
assert.deepEqual(await visible(["hhead", "hbody"], c8), ["hhead"]);
await c8.evaluate(() => window.card.shadowRoot.getElementById("hhead").click());
assert.deepEqual(await visible(["hhead", "hbody"], c8), ["hhead", "hbody"]);
assert.match(await txt(c8, "hptitle"), /^Ultimi 30 giorni/);
assert.deepEqual(await readable(c8), []);
await c8.context().close();
/* German */
const cDe = await open({ tests: HISTORY, lang: "de" });
assert.equal(await txt(cDe, "hsub"), "Heute um 08:46 Uhr");
assert.equal(await txt(cDe, "cline2"), "46 ms schneller als dein Durchschnitt");
assert.match(await txt(cDe, "crows"), /^Am wachsten zwischen 9 und 11 Uhr282 msAm langsamsten zwischen 3 und 5 Uhr392 ms$/);
await cDe.locator("#host").screenshot({ path: process.env.SHOT_DE || undefined });
await cDe.context().close();
/* narrow and wide cards, no history, two cards on the same page */
for (const card of [250, 300, 339, 420, 900]) for (const lang of ["it", "en", "de"]) for (const default_period of [7, 30, 365]) {
  const p = await open({ tests: HISTORY, card, lang, width: card + 40, config: { default_period } });
  assert.deepEqual(await readable(p), [], card + " px, " + lang + ", " + default_period);
  await p.context().close();
}
const c9 = await open({ tests: HISTORY, config: { show_history: false } });
assert.equal(await txt(c9, "hhead"), null);
await c9.evaluate(() => { const first = window.card, host = document.getElementById("host"), two = document.createElement("pvt-vigilance-card");
  two.setConfig({}); host.appendChild(two); two.hass = first.hass; window.card = two; });
await c9.waitForFunction(() => window.card._store);
await key(c9, "cdial", "ArrowRight");
assert.deepEqual(await c9.evaluate(() => [...document.querySelectorAll("pvt-vigilance-card")].map((c) => c._band)), [null, 5]);
await c9.context().close();
console.log("test 7 OK: clock and history by touch and keyboard, periods, widths, two cards");

/* 8. editor: the period stays a number and defaults are not written to the YAML */
await page.evaluate(() => window.mountEditor({ type: "custom:pvt-vigilance-card", band_start: 6 }, window.makeHelperHass("it", true)));
await page.waitForFunction(() => window.editor._form && window.editor._form.data);
const cfg8 = await page.evaluate(() => {
  const f = window.editor._form, send = (v) => f.dispatchEvent(new CustomEvent("value-changed", { detail: { value: Object.assign({}, f.data, v) } }));
  send({ default_period: "30", layout: "classic" }); send({ default_period: "7", layout: "clock" });
  return window.__configs;
});
assert.deepEqual(cfg8[0], { type: "custom:pvt-vigilance-card", band_start: 6, default_period: 30, layout: "classic" });
assert.deepEqual(cfg8[1], { type: "custom:pvt-vigilance-card", band_start: 6 });
console.log("test 8 OK: editor options");

/* 9. full-page test: covers the dashboard, does not move it, closes cleanly, excludes stimuli drawn late */
const c10 = await open({ tests: HISTORY, config: { duration: 30, isi_min: 1, isi_max: 1.2, warmup: 1 } });
const full = () => c10.evaluate(() => ({ open: window.card.shadowRoot.getElementById("testdlg").open, phase: window.card._phase,
  y: window.scrollY, height: document.documentElement.scrollHeight }));
const start = () => c10.evaluate(() => window.card.shadowRoot.getElementById("startbtn").click());
await c10.evaluate(() => { const h = document.getElementById("host");
  h.style.cssText += ";margin-top:700px;transform:translateX(0);overflow:hidden;filter:brightness(1)"; window.scrollTo(0, 300); });
const before = await full();
await start();
assert.deepEqual(await full(), { ...before, open: true, phase: "count" }, "the dashboard keeps its size and scroll position");
assert.deepEqual(await c10.evaluate(() => { const r = window.card.shadowRoot.getElementById("testdlg").getBoundingClientRect();
  return [r.x, r.y, r.width - document.documentElement.clientWidth, r.height - window.innerHeight]; }), [0, 0, 0, 0]);
await c10.keyboard.press("Escape");
assert.deepEqual(await full(), before, "Escape interrupts the test");
await start();
await c10.evaluate(() => { const c = window.card, h = c.parentNode; c.remove(); h.appendChild(c); });
assert.deepEqual(await full(), before, "leaving the view interrupts the test");
await c10.context().close();
const c11 = await browser.newPage();
await c11.setContent("<!doctype html><html><body>" + STUBS + "</body></html>");
await c11.addScriptTag({ path: CARD });
await c11.evaluate(() => window.mount({ duration: 30, isi_min: 1, isi_max: 1.2, warmup: 1 }, window.makeHass("en", {}, null)));
await c11.waitForFunction(() => window.card._store);
const r9 = await c11.evaluate(async () => {
  const card = window.card, show = card._showStim; let n = 0;
  card._showStim = function () { n += 1; show.call(this);
    if (n === 4 || n === 7) requestAnimationFrame(() => { const t = performance.now(); while (performance.now() - t < 80); }); };
  card.shadowRoot.getElementById("startbtn").click();
  await window.participant(250, "touch", 0);
  return { skipped: card._skipped, lost: card._lost, scored: card._scored, rts: card._rts.length, lapses: card._lapses, fs: card._fs, n,
    note: card.shadowRoot.getElementById("dframes").textContent };
});
assert.ok(r9.skipped >= 2 && r9.lost >= 6, JSON.stringify(r9));
assert.equal(r9.rts, r9.scored);
assert.equal(r9.scored, r9.n - 1 - r9.skipped);
assert.deepEqual([r9.lapses, r9.fs], [0, 0]);
assert.match(r9.note, /^Lost frames: \d+ · excluded stimuli: \d+ · screen \d+ Hz$/);
await c11.evaluate(() => { window.mount({ fullscreen_test: false }, window.makeHass("en", {}, null)); window.card.shadowRoot.getElementById("startbtn").click(); });
assert.deepEqual(await c11.evaluate(() => ["testdlg", "arena", "idle"].map((i) => { const el = window.card.shadowRoot.getElementById(i);
  return i === "testdlg" ? el.open : el.getBoundingClientRect().height > 0; })), [false, true, false]);
await c11.close();
console.log("test 9 OK: full-page test, " + r9.note);

await browser.close();
console.log(process.exitCode ? "E2E FAILED" : "ALL E2E TESTS PASSED");
