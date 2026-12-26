// Unit tests for the pure logic of the card. Run with: npm test
// The card file is loaded in a sandbox with minimal DOM stubs, then its
// top-level functions are exercised directly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { execFileSync } from "node:child_process";
import { checkEncoding } from "./check-encoding.mjs";

process.env.TZ = "UTC";

const src = readFileSync(new URL("../dist/pvt-vigilance-card.js", import.meta.url), "utf8");
const ctx = {
  console: { info() {}, warn() {}, log() {} },
  HTMLElement: class {},
  customElements: { get: () => undefined, define() {} },
  window: {},
  navigator: { language: "en-US" },
  document: {},
  setTimeout
};
vm.createContext(ctx);
vm.runInContext(
  src + "\n;globalThis.__api = { PVT_I18N, PVT_DEFAULTS, PVT_STORE_MAX, pvtLang, pvtT, pvtPlural," +
  " pvtComputeResult, pvtBands, pvtStoreMerge, pvtStoreNormalize, pvtEntryToEvent, pvtEventToEntry," +
  " pvtAgg, pvtBucket, pvtImportEvents, pvtChartSvg, pvtParseLocal, pvtEditorSchema," +
  " PVT_INPUT_HELPERS, PVT_TEMPLATE_HELPERS, PVT_HELPER_KEYS, pvtSlug, pvtTemplateState, pvtCreateHelpers," +
  " PVT_CLOCK_MIN_TESTS, pvtLayout, pvtPeriod, pvtFormData, pvtBandText, pvtMeanDiff, pvtClockBands, pvtClockBest," +
  " pvtClockLevel, pvtClockLegend, pvtClockDomain, pvtClockSegment, pvtClockHit, pvtClockSvg, pvtDays, pvtMonths," +
  " pvtSlotsAgg, pvtAxis, pvtPeriodSvg, pvtFrameMs, pvtLostFrames, PvtVigilanceCard };",
  ctx
);
const api = ctx.__api;
const plain = (o) => JSON.parse(JSON.stringify(o));

test("the card registers itself in the card picker", () => {
  assert.equal(ctx.window.customCards.length, 1);
  assert.equal(ctx.window.customCards[0].type, "pvt-vigilance-card");
});

test("lost frames: median interval, tolerance for variable refresh rates", () => {
  assert.equal(api.pvtFrameMs([]), 1000 / 60);
  assert.equal(api.pvtFrameMs([...Array(20).fill(8.3), 90, 120]), 8.3);
  assert.equal(api.pvtLostFrames(16.7, 16.7), 0);
  assert.equal(api.pvtLostFrames(16.7, 8.3), 0, "120 Hz screen that moves to 60 Hz");
  assert.equal(api.pvtLostFrames(33.4, 16.7), 1);
  assert.equal(api.pvtLostFrames(33.3, 33.3), 0, "30 Hz power saving");
  assert.equal(api.pvtLostFrames(83.5, 16.7), 4);
});

test("source file is clean UTF-8 (no BOM, LF, no invisible characters)", () => {
  const file = new URL("../dist/pvt-vigilance-card.js", import.meta.url);
  assert.deepEqual(checkEncoding(readFileSync(file)), []);
});

test("the encoding check rejects invisible, bidirectional and malformed text", () => {
  assert.deepEqual(checkEncoding('const s = "Glänzende Reflexe · 9–11 · più pronto";\n'), []);
  const cases = [
    ["bidi override", 'const s = "a\u202Eb";\n', "1:13 U+202E"],
    ["zero-width space", 'x\n"a\u200Bb"\n', "2:3 U+200B"],
    ["byte order mark", '\uFEFFconst s = 1;\n', "1:1 U+FEFF"],
    ["no-break space", 'const\u00A0s = 1;\n', "1:6 U+00A0"],
    ["CRLF", "const s = 1;\r\nconst t = 2;\n", "1:13 U+000D"],
    ["control character", 'const s = "\u0007";\n', "1:12 U+0007"]
  ];
  for (const [name, text, where] of cases) {
    const problems = checkEncoding(text);
    assert.ok(problems.some((p) => p.startsWith(where)), name + ": " + JSON.stringify(problems));
  }
  assert.match(checkEncoding(Buffer.from([0x61, 0xc3, 0x28, 0x0a]))[0], /invalid UTF-8/);
});

test("every language has exactly the keys of the English dictionary", () => {
  const en = Object.keys(api.PVT_I18N.en).sort();
  assert.deepEqual(Object.keys(api.PVT_I18N), ["en", "it", "de"]);
  for (const lang of Object.keys(api.PVT_I18N)) {
    assert.deepEqual(Object.keys(api.PVT_I18N[lang]).sort(), en, "keys of '" + lang + "' differ from 'en'");
    for (const k of en) {
      const ph = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join();
      assert.equal(ph(api.PVT_I18N[lang][k]), ph(api.PVT_I18N.en[k]), "placeholders of '" + lang + "." + k + "'");
    }
  }
});

test("language follows Home Assistant, then the browser, then English", () => {
  assert.equal(api.pvtLang({ locale: { language: "it" } }), "it");
  assert.equal(api.pvtLang({ locale: { language: "it-IT" } }), "it");
  assert.equal(api.pvtLang({ language: "it_CH" }), "it");
  assert.equal(api.pvtLang({ locale: { language: "de" } }), "de");
  assert.equal(api.pvtLang({ locale: { language: "de-CH" } }), "de");
  assert.equal(api.pvtLang({ locale: { language: "fr" } }), "en");
  assert.equal(api.pvtLang(null), "en");
});

test("translation with placeholders, plurals and fallback", () => {
  assert.equal(api.pvtT("it", "last_test", { when: "oggi" }), "Ultimo test: oggi");
  assert.equal(api.pvtPlural("en", "tests", 1), "1 test");
  assert.equal(api.pvtPlural("en", "tests", 3), "3 tests");
  assert.equal(api.pvtPlural("it", "stimuli", 1), "1 stimolo");
  assert.equal(api.pvtPlural("it", "stimuli", 2), "2 stimoli");
  assert.equal(api.pvtT("xx", "start"), "Start test");
  assert.equal(api.pvtT("it", "no_such_key"), "no_such_key");
});

test("result: mean, best, worst and score", () => {
  const r = api.pvtComputeResult([250, 300, 400], 1, 1, 40, 1);
  assert.equal(r.mean, 317);
  assert.equal(r.best, 250);
  assert.equal(r.worst, 400);
  // 100 * (1 - 2 / 41) = 95.1
  assert.equal(r.score, 95);
  const none = api.pvtComputeResult([], 40, 0, 40, 0);
  assert.equal(none.mean, null);
  assert.equal(none.score, 0);
});

test("time-of-day bands follow the configuration", () => {
  const def = api.pvtBands({});
  assert.equal(def.length, 7);
  assert.deepEqual(JSON.parse(JSON.stringify(def[0])), { from: 7, to: 9 });
  assert.deepEqual(JSON.parse(JSON.stringify(def[6])), { from: 19, to: 21 });
  const odd = api.pvtBands({ band_start: 6, band_end: 23, band_size: 3 });
  assert.deepEqual(JSON.parse(JSON.stringify(odd[odd.length - 1])), { from: 21, to: 23 });
  const bad = api.pvtBands({ band_start: 20, band_end: 3, band_size: 0 });
  assert.ok(bad.length >= 1 && bad[0].from === 20);
});

test("store: normalization, merge, de-duplication and cap", () => {
  const s = api.pvtStoreNormalize({ tests: [[2, 300, 280, 330, 90, 0, 0, 1, "t"], "junk", [1, 0], [1, 310, 300, 320, 95, 0, 0, 1, "m"]] });
  assert.equal(s.tests.length, 2);
  assert.equal(s.tests[0][0], 1);
  assert.equal(api.pvtStoreNormalize(null).tests.length, 0);
  const merged = api.pvtStoreMerge(s.tests, [[2, 305, 280, 330, 91, 0, 0, 1, "t"]]);
  assert.equal(merged.length, 2);
  assert.equal(merged[1][1], 305);
  const many = [];
  for (let i = 1; i <= api.PVT_STORE_MAX + 10; i++) many.push([i, 300, 280, 320, 90, 0, 0, 1, ""]);
  const capped = api.pvtStoreMerge(many, []);
  assert.equal(capped.length, api.PVT_STORE_MAX);
  assert.equal(capped[0][0], 11);
});

test("bucketing: last 7 days, bands, outside count and weighted mean", () => {
  const now = new Date(2026, 10, 8, 20, 0, 0);
  const at = (d, h, m) => new Date(2026, 10, d, h, m).getTime();
  const tests = [
    [at(8, 8, 30), 300, 250, 350, 95, 0, 0, 1, "t"],
    [at(8, 18, 0), 280, 240, 330, 97, 0, 0, 1, "t"],
    [at(6, 22, 30), 340, 290, 420, 85, 1, 0, 1, "t"],
    [at(1, 10, 0), 320, 260, 400, 90, 0, 0, 2, ""]
  ];
  const b = api.pvtBucket(tests.map(api.pvtEntryToEvent), {}, now);
  assert.equal(b.days.length, 7);
  assert.equal(b.days[6].today, true);
  assert.equal(b.days[6].agg.n, 2);
  assert.equal(b.days[6].agg.mean, 290);
  assert.equal(b.days[4].agg.n, 1);
  assert.equal(b.outside, 1); // 22:30 is outside 7-21
  assert.equal(b.all.n, 5);
  assert.equal(b.all.low, 240);
  assert.equal(b.all.high, 420);
  const band8 = b.bands.find((x) => x.from === 7);
  assert.equal(band8.agg.n, 1);
  const band9 = b.bands.find((x) => x.from === 9);
  assert.equal(band9.agg.n, 2); // weighted imported entry
});

test("import from helpers: hour boundaries, restarts and live test", () => {
  // Synthetic data (TZ is UTC, so the input_datetime strings are in UTC too).
  const ids = { smean: "s.m", sbest: "s.b", sworst: "s.w", scount: "s.c", last: "dt", mean: "n.m", best: "n.b", worst: "n.w" };
  const Z = (s) => Date.parse(s);
  const row = (start, mean, min, max) => ({ start: Z(start), end: Z(start) + 3600000, mean, min, max });
  const stats = {
    "s.m": [row("2026-01-12T09:00:00Z", 310, 310, 310), row("2026-01-13T15:00:00Z", 300, 300, 300),
      row("2026-01-14T10:00:00Z", 315, 315, 315), row("2026-01-14T11:00:00Z", 315, 315, 315), // hour boundary
      row("2026-01-14T17:00:00Z", 285, 280, 290)],                                          // two tests
    "s.b": [row("2026-01-12T09:00:00Z", 270, 270, 270), row("2026-01-13T15:00:00Z", 262, 262, 262),
      row("2026-01-14T10:00:00Z", 255, 255, 255), row("2026-01-14T11:00:00Z", 255, 255, 255),
      row("2026-01-14T17:00:00Z", 241, 238, 244)],
    "s.w": [row("2026-01-12T09:00:00Z", 360, 360, 360), row("2026-01-13T15:00:00Z", 355, 355, 355),
      row("2026-01-14T10:00:00Z", 400, 400, 400), row("2026-01-14T11:00:00Z", 400, 400, 400),
      row("2026-01-14T17:00:00Z", 390, 370, 410)],
    "s.c": [row("2026-01-12T09:00:00Z", 1, 1, 1), row("2026-01-13T15:00:00Z", 2, 2, 2),
      row("2026-01-14T10:00:00Z", 3, 3, 3), row("2026-01-14T11:00:00Z", 3, 3, 3),
      row("2026-01-14T17:00:00Z", 4.5, 4, 5)]
  };
  const lu = (s) => Z(s) / 1000;
  // raw window starts after the first test; a restart restores the same values
  const raw = {
    dt: [{ s: "2026-01-13 15:20:10", lu: lu("2026-01-13T06:00:00Z") },
      { s: "unavailable", lu: lu("2026-01-14T03:00:30Z") },
      { s: "2026-01-13 15:20:10", lu: lu("2026-01-14T03:01:55Z") }],
    "n.m": [{ s: "300.0", lu: lu("2026-01-13T06:00:00Z") }, { s: "unavailable", lu: lu("2026-01-14T03:00:30Z") },
      { s: "300.0", lu: lu("2026-01-14T03:01:53Z") }],
    "n.b": [{ s: "262.0", lu: lu("2026-01-13T06:00:00Z") }],
    "n.w": [{ s: "355.0", lu: lu("2026-01-13T06:00:00Z") }]
  };
  const live = { s: "2026-01-14 20:30:00", mean: 290, best: 252, worst: 335 }; // not yet in the recorder
  const ev = api.pvtImportEvents(stats, raw, live, ids);
  const all = api.pvtAgg(ev);
  assert.equal(all.n, 6);
  assert.equal(ev.filter((e) => e.mean === 315).length, 1, "hour-boundary row discarded");
  assert.equal(ev.filter((e) => e.mean === 300).length, 1, "restart does not duplicate a test");
  assert.equal(all.low, 238);
  assert.equal(all.high, 410);
  assert.equal(api.pvtAgg(api.pvtImportEvents(stats, null, null, ids)).n, 5);
  assert.equal(api.pvtAgg(api.pvtImportEvents(null, raw, live, ids)).n, 2);
  assert.equal(api.pvtAgg(api.pvtImportEvents(null, null, null, ids)).n, 0);
  const entries = ev.map(api.pvtEventToEntry);
  assert.equal(api.pvtStoreMerge(entries, []).length, ev.length);
});

test("chart: empty data gives no chart, data gives an SVG", () => {
  assert.equal(api.pvtChartSvg([{ label: "a", mean: null, low: null, high: null }]), null);
  const svg = api.pvtChartSvg([{ label: "a", mean: 300, low: 250, high: 380, sub: "2 tests" }, { label: "b", mean: 310, low: 300, high: 320 }]);
  assert.match(svg, /^<svg /);
  assert.match(svg, /polyline/);
  assert.match(svg, /2 tests/);
});

test("editor schema is localized and covers every option", () => {
  const names = [];
  const walk = (list) => list.forEach((s) => (s.schema ? walk(s.schema) : names.push(s.name)));
  walk(api.pvtEditorSchema("it"));
  for (const k of Object.keys(api.PVT_DEFAULTS)) assert.ok(names.includes(k), "missing editor field " + k);
  for (const k of api.PVT_HELPER_KEYS) assert.ok(names.includes(k), "missing editor field " + k);
  for (const lang of Object.keys(api.PVT_I18N)) {
    for (const n of names) assert.ok(api.PVT_I18N[lang]["ed_" + n], lang + ": ed_" + n);
    for (const s of api.pvtEditorSchema(lang)) if (s.schema) assert.ok(s.title && !/^ed_/.test(s.title), lang + ": " + s.name);
  }
  const it = api.pvtEditorSchema("it");
  assert.equal(it.find((s) => s.name === "g_history").title, "Storico");
});

/* ---------- clock layout ---------- */

/* one test at the given local time */
const ev = (y, mo, d, h, mi, mean, low, high, n = 1) =>
  ({ t: new Date(y, mo - 1, d, h, mi).getTime(), mean, low: low ?? mean - 40, high: high ?? mean + 80, n });
const inZone = (tz, fn) => {
  process.env.TZ = tz;
  try { fn(); } finally { process.env.TZ = "UTC"; }
};
const band = (from, mean, n) => ({ from, to: (from + 2) % 24, agg: { mean: n ? mean : null, low: null, high: null, n } });

test("options: 1.x configurations are valid and invalid values fall back to the defaults", () => {
  assert.equal(api.pvtLayout({}), "clock");
  assert.equal(api.pvtLayout({ layout: "classic" }), "classic");
  assert.equal(api.pvtLayout({ layout: "???" }), "clock");
  assert.equal(api.pvtPeriod(30), 30);
  assert.equal(api.pvtPeriod("365"), 365);
  for (const v of [undefined, null, "", 8, "x"]) assert.equal(api.pvtPeriod(v), 7);
  assert.equal(api.pvtFormData({ default_period: 30 }).default_period, "30");
  assert.equal(api.pvtFormData({}).default_period, "7");
  const old = [undefined, {}, { band_start: 6, band_end: 23, band_size: 3 }, { show_history: false },
    { title: "X", duration: 60, lapse_ms: 400, score_entity: "input_number.s", band_start: 0 }];
  for (const cfg of old) {
    const card = new api.PvtVigilanceCard();
    assert.doesNotThrow(() => card.setConfig(cfg));
    assert.ok(card.getCardSize() > 0);
    assert.equal(card.getGridOptions().min_columns, 6);
  }
});

test("clock bands: odd start hours, midnight band, weights", () => {
  const b = api.pvtClockBands([
    ev(2026, 3, 2, 0, 30, 340), ev(2026, 3, 2, 23, 0, 360), ev(2026, 3, 2, 22, 59, 330),
    ev(2026, 3, 3, 1, 0, 400), ev(2026, 3, 3, 2, 59, 380),
    ev(2026, 3, 3, 9, 0, 280), ev(2026, 3, 3, 10, 59, 310, 250, 400, 2)
  ]);
  assert.equal(b.length, 12);
  assert.deepEqual(plain(b.map((x) => x.from)), [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23]);
  assert.equal(b[11].to, 1);
  assert.equal(b[11].agg.n, 2);
  assert.equal(b[11].agg.mean, 350);
  assert.equal(b[10].agg.n, 1);
  assert.equal(b[0].agg.mean, 390);
  assert.equal(b[4].agg.n, 3);
  assert.equal(b[4].agg.mean, 300, "weighted mean");
  assert.equal(b[5].agg.mean, null);
});

test("clock best and slowest: minimum number of tests, single band, ties", () => {
  assert.equal(api.PVT_CLOCK_MIN_TESTS, 3);
  assert.equal(api.pvtClockBest([]), null);
  assert.equal(api.pvtClockBest([band(9, 280, 2), band(11, 300, 2)]), null);
  assert.equal(api.pvtClockBest([band(9, 280, 9), band(11, 300, 2)]), null, "one band is not enough");
  assert.deepEqual(plain(api.pvtClockBest([band(7, 200, 2), band(9, 280, 3), band(11, 300, 3), band(13, 500, 1)])), { best: 1, slow: 2 });
  assert.deepEqual(plain(api.pvtClockBest([band(9, 280, 3), band(11, 280, 5), band(13, 300, 3)])), { best: 1, slow: 2 }, "more tests win");
  assert.deepEqual(plain(api.pvtClockBest([band(9, 280, 3), band(11, 280, 3)])), { best: 0, slow: 1 }, "always two different bands");
});

test("clock levels at the edges and with a mean above the lapse threshold", () => {
  const lv = (ms, mean = 300, lapse = 355) => api.pvtClockLevel(ms, mean, lapse);
  assert.equal(lv(300), "fast");
  assert.equal(lv(300.4), "fast");
  assert.equal(lv(301), "mid");
  assert.equal(lv(354), "mid");
  assert.equal(lv(354.6), "lapse", "same rounding as the number on screen");
  assert.equal(lv(355), "lapse");
  assert.equal(lv(354, 354), "fast");
  assert.equal(lv(355, 400), "lapse");
  assert.equal(lv(340, 400), "fast");
  const lg = (m, l) => plain(api.pvtClockLegend(m, l)).map((x) => [x.level, x.key, x.vars]);
  assert.deepEqual(lg(300, 355), [["fast", "lg_upto", { n: 300 }], ["mid", "lg_from_to", { from: 301, to: 354 }], ["lapse", "lg_lapse", { n: 355 }]]);
  assert.deepEqual(lg(353, 355)[1], ["mid", "lg_one", { n: 354 }]);
  assert.deepEqual(lg(400, 355), [["fast", "lg_upto", { n: 354 }], ["lapse", "lg_lapse", { n: 355 }]]);
});

test("clock segments: longer means faster, no NaN on extreme values", () => {
  const bands = [band(1, 150, 1), band(3, 3000, 1), band(5, 300, 1)];
  const dom = api.pvtClockDomain(bands);
  assert.ok(dom.min <= 1000 / 3000 && dom.max >= 1000 / 150);
  assert.deepEqual(plain(api.pvtClockDomain([band(1, 300, 1)])), { min: 2.55, max: 3.55 });
  const radius = (ms, d = dom) => Number(/A([\d.]+) /.exec(api.pvtClockSegment(9, ms, d.min, d.max))[1]);
  for (const ms of [150, 300, 3000]) assert.doesNotMatch(api.pvtClockSegment(23, ms, dom.min, dom.max), /NaN|Infinity|undefined/);
  assert.equal(radius(150), 114);
  assert.equal(radius(3000), 72);
  assert.ok(radius(150) > radius(300) && radius(300) > radius(3000));
  assert.equal(radius(100, { min: 2.55, max: 3.55 }), 114, "clamped");
});

test("clock: 12 on top, clockwise, touch areas", () => {
  assert.equal(api.pvtClockHit(200, 50), 5); // 12 h -> 11-13
  assert.equal(api.pvtClockHit(300, 150), 8); // 18 h -> 17-19
  assert.equal(api.pvtClockHit(200, 250), 11); // 0 h -> 23-1
  assert.equal(api.pvtClockHit(100, 150), 2); // 6 h -> 5-7
  assert.equal(api.pvtClockHit(210, 160), -1); // center
  assert.equal(api.pvtClockHit(5, 5), null);
});

test("clock drawing: a segment only where there are tests, a hand only with a last test", () => {
  const bands = api.pvtClockBands([ev(2026, 3, 3, 9, 10, 280)]);
  const svg = api.pvtClockSvg({ bands, mean: 280, lapse: 355, last: new Date(2026, 2, 3, 9, 10), show: 4, k: 1 });
  assert.equal((svg.match(/class="seg /g) || []).length, 1);
  assert.equal((svg.match(/class="cnone"/g) || []).length, 11);
  assert.match(svg, /class="chand"/);
  assert.doesNotMatch(svg, /NaN|undefined|[gG]radient/);
  const empty = api.pvtClockSvg({ bands: api.pvtClockBands([]), mean: null, lapse: 355, last: null, show: null, k: 1 });
  assert.doesNotMatch(empty, /class="(seg |chand|cshow)/);
  assert.doesNotMatch(empty, /NaN|undefined/);
});

test("difference from the mean of the previous tests, without the last one", () => {
  assert.equal(api.pvtMeanDiff([]), null);
  assert.equal(api.pvtMeanDiff([ev(2026, 1, 1, 9, 0, 280)]), null);
  assert.equal(api.pvtMeanDiff([ev(2026, 1, 1, 9, 0, 300), ev(2026, 1, 2, 9, 0, 290), ev(2026, 1, 3, 9, 0, 279)]), -16);
  assert.equal(api.pvtMeanDiff([ev(2026, 1, 1, 9, 0, 300, 250, 350, 3), ev(2026, 1, 2, 9, 0, 340), ev(2026, 1, 3, 9, 0, 310)]), 0);
});

test("band names in Italian use the right articles", () => {
  assert.equal(api.pvtBandText("it", "between", 9, 11), "tra le 9 e le 11");
  assert.equal(api.pvtBandText("it", "between", 1, 3), "tra l'1 e le 3");
  assert.equal(api.pvtBandText("it", "between", 23, 1), "tra le 23 e l'1");
  assert.equal(api.pvtBandText("it", "range", 9, 11), "dalle 9 alle 11");
  assert.equal(api.pvtBandText("it", "range", 23, 1), "dalle 23 all'1");
  assert.equal(api.pvtBandText("de", "between", 23, 1), "zwischen 23 und 1 Uhr");
});

test("7 and 30 days: one slot per calendar day, gaps, daylight saving time", () => {
  inZone("Europe/Berlin", () => {
    for (const now of [new Date(2026, 2, 31, 0, 10), new Date(2026, 9, 28, 23, 50)]) { // after each clock change
      const slots = api.pvtDays([
        { t: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29, 0, 5).getTime(), mean: 320, low: 280, high: 400, n: 1 },
        { t: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30, 23, 55).getTime(), mean: 900, low: 900, high: 900, n: 1 },
        { t: now.getTime() - 60000, mean: 300, low: 250, high: 380, n: 1 }
      ], 30, now);
      assert.equal(slots.length, 30);
      assert.equal(new Set(slots.map((s) => s.date.getMonth() + "-" + s.date.getDate())).size, 30);
      assert.ok(slots.every((s) => s.date.getHours() === 0));
      assert.equal(slots[0].agg.mean, 320);
      assert.equal(slots[29].today, true);
      assert.equal(slots[29].agg.mean, 300);
      assert.equal(slots.filter((s) => s.agg.n).length, 2);
      assert.equal(api.pvtSlotsAgg(slots).mean, 310);
    }
  });
  const now = new Date(2026, 10, 8, 20, 0);
  const list = [ev(2026, 11, 8, 8, 0, 300), ev(2026, 11, 6, 9, 0, 340)];
  assert.deepEqual(plain(api.pvtDays(list, 7, now)), plain(api.pvtBucket(list, {}, now).days), "same days as the classic chart");
});

test("months: 12 calendar months, year change, empty months, daily average of the extremes", () => {
  const now = new Date(2027, 1, 28, 10, 0);
  const m = api.pvtMonths([
    ev(2026, 2, 27, 9, 0, 900), // 13 months back: out
    ev(2026, 3, 1, 0, 1, 330),
    ev(2026, 12, 31, 23, 59, 310),
    ev(2027, 1, 5, 9, 0, 300, 250, 400), ev(2027, 1, 5, 18, 0, 280, 230, 360, 3), ev(2027, 1, 6, 9, 0, 290, 270, 1500)
  ], now);
  assert.equal(m.length, 12);
  assert.equal(m[0].date.getFullYear() + "-" + m[0].date.getMonth(), "2026-2");
  assert.equal(m[0].agg.mean, 330);
  assert.equal(m[1].agg.n, 0);
  assert.equal(m[1].agg.mean, null);
  assert.equal(m[9].agg.mean, 310);
  assert.equal(m[10].agg.n, 5);
  assert.equal(m[10].agg.mean, 286);
  assert.equal(m[10].agg.low, 250); // (230 + 270) / 2
  assert.equal(m[10].agg.high, 950); // (400 + 1500) / 2
  assert.equal(m[11].today, true);
  const skew = api.pvtMonths([ev(2027, 2, 1, 9, 0, 250, 240, 260, 10), ev(2027, 2, 2, 9, 0, 400, 390, 410)], now)[11].agg;
  assert.ok(skew.low <= skew.mean && skew.mean <= skew.high, "the capsule always contains the mean");
});

test("period chart: axis, interrupted line, no invalid numbers", () => {
  const slot = (mean, low, high) => ({ date: new Date(), today: false, agg: { mean, low, high, n: mean === null ? 0 : 1 } });
  const none = slot(null, null, null);
  assert.deepEqual(plain(api.pvtAxis([slot(300, 250, 400)], 355)), { lo: 200, hi: 500 });
  assert.deepEqual(plain(api.pvtAxis([slot(300, 180, 560)], 355)), { lo: 100, hi: 600 });
  assert.deepEqual(plain(api.pvtAxis([slot(300, 250, 3000)], 355)), { lo: 200, hi: 700 });
  const svg = api.pvtPeriodSvg([slot(300, 250, 400), slot(310, 250, 400), none, slot(2000, 900, 3000), slot(290, 290, 290)],
    { labels: ["a", "b", "c", "d", "e"], lapse: 355, k: 1, sel: 1, capW: 12, dot: 4 });
  assert.equal((svg.match(/<polyline/g) || []).length, 2, "the line stops on a day without tests");
  assert.equal((svg.match(/class="hdot"/g) || []).length, 4);
  assert.equal((svg.match(/class="hsel"/g) || []).length, 1);
  assert.match(svg, />355</);
  assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
  const at400 = api.pvtPeriodSvg([slot(300, 250, 400)], { labels: ["a"], lapse: 398, k: 1, sel: null, capW: 12, dot: 4 });
  assert.match(at400, />398</);
  assert.doesNotMatch(at400, />400</);
});

/* ---------- one-click helpers ---------- */

/* simulated Home Assistant for helper creation */
function helperHass(lang, states, opts = {}) {
  const log = { ws: [], api: [] };
  const registry = [];
  let flows = 0, entries = 0;
  return {
    log, registry,
    language: lang, locale: { language: lang }, states: states || {}, user: { is_admin: true },
    async callWS(msg) {
      log.ws.push(plain(msg));
      if (msg.type === "config/entity_registry/list") return registry;
      const m = /^(input_number|input_datetime|counter)\/create$/.exec(msg.type);
      if (!m) throw new Error("unexpected " + msg.type);
      const id = api.pvtSlug(msg.name);
      /* the entity id may differ from domain.id (e.g. a name already used): resolved via the registry */
      const eid = m[1] + "." + id + (opts.suffix && opts.suffix[id] ? opts.suffix[id] : "");
      registry.push({ entity_id: eid, platform: m[1], unique_id: id });
      return Object.assign({ id }, msg);
    },
    async callApi(method, path, data) {
      log.api.push({ method, path, data: plain(data) });
      if (path === "config/config_entries/flow") { flows += 1; return { type: "menu", flow_id: "f" + flows, step_id: "user" }; }
      if (data.next_step_id === "sensor") return { type: "form", flow_id: path.split("/").pop(), step_id: "sensor" };
      if (opts.failTemplate) return { type: "form", errors: { state: "invalid_template" } };
      entries += 1;
      registry.push({ entity_id: "sensor." + api.pvtSlug(data.name), platform: "template", config_entry_id: "e" + entries });
      return { type: "create_entry", result: { entry_id: "e" + entries } };
    }
  };
}

test("helper names are fixed English strings with distinct object ids", () => {
  assert.equal(api.pvtSlug("PVT-B Mean time"), "pvt_b_mean_time");
  assert.equal(api.pvtSlug("  PVT-B  False starts! "), "pvt_b_false_starts");
  const specs = api.PVT_INPUT_HELPERS.concat(api.PVT_TEMPLATE_HELPERS);
  for (const sp of specs) assert.ok(/^PVT-B [A-Za-z ]+$/.test(sp.name), "plain English name: " + sp.name);
  const ids = specs.map((sp) => api.pvtSlug(sp.name));
  assert.equal(new Set(ids).size, ids.length, "helper names must be distinct");
  for (const lang of Object.keys(api.PVT_I18N)) {
    assert.ok(!Object.keys(api.PVT_I18N[lang]).some((k) => /^hn_/.test(k)), "helper names are not translated");
  }
});

test("statistics templates: value only right after a test", () => {
  const ids = { score: "input_number.s", mean: "input_number.m", best: "input_number.b", worst: "input_number.w",
    last: "input_datetime.d", count: "counter.c" };
  const mean = api.pvtTemplateState("mean", ids);
  assert.match(mean, /states\('input_number\.m'\)/);
  assert.match(mean, /state_attr\('input_datetime\.d', 'timestamp'\)/);
  assert.match(mean, /< 90 else none \}\}$/);
  assert.match(api.pvtTemplateState("worst", ids), /input_number\.w/);
  assert.match(api.pvtTemplateState("count", ids), /states\('counter\.c'\) \| int\(0\)/);
  assert.match(api.pvtTemplateState("today", ids), /input_number\.s.*input_datetime\.d.*strftime/);
});

test("create helpers: fresh install links every option, English names in every language", async () => {
  const hass = helperHass("it", {}, { suffix: { pvt_b_mean_time: "_2" } });
  const r = await api.pvtCreateHelpers(hass, { type: "custom:pvt-vigilance-card", title: "X" }, 0);
  assert.equal(r.error, null);
  assert.equal(r.created, 13);
  assert.equal(r.reused, 0);
  assert.equal(r.config.title, "X", "other options are kept");
  for (const k of api.PVT_HELPER_KEYS) assert.ok(r.config[k], "linked " + k);
  assert.equal(r.config.mean_entity, "input_number.pvt_b_mean_time_2", "entity id taken from the registry");
  assert.equal(r.config.count_entity, "counter.pvt_b_tests");
  assert.equal(r.config.last_entity, "input_datetime.pvt_b_last_test");
  assert.equal(r.config.stat_count_entity, "sensor.pvt_b_history_test_count");
  const score = hass.log.ws.find((m) => m.type === "input_number/create" && m.name === "PVT-B Score");
  assert.equal(score.unit_of_measurement, "points");
  const flows = hass.log.api.filter((c) => c.data && c.data.state);
  assert.equal(flows.length, 5);
  for (const f of flows) assert.equal(f.data.state_class, "measurement");
  const statMean = flows.find((f) => f.data.name === "PVT-B History mean time");
  assert.match(statMean.data.state, /input_number\.pvt_b_mean_time_2/);
  assert.equal(flows.find((f) => f.data.name === "PVT-B History test count").data.unit_of_measurement, "tests");
  assert.ok(flows.some((f) => f.data.name === "PVT-B Score today"));
});

test("create helpers: existing helpers are reused, nothing is created twice", async () => {
  const first = helperHass("en", {});
  const r1 = await api.pvtCreateHelpers(first, {}, 0);
  const states = {};
  for (const e of first.registry) states[e.entity_id] = { state: "0" };
  /* a card without links finds the helpers by name */
  const second = helperHass("en", states);
  const r2 = await api.pvtCreateHelpers(second, {}, 0);
  assert.equal(r2.created, 0);
  assert.equal(r2.reused, 13);
  assert.equal(second.log.ws.length + second.log.api.length, 0);
  for (const k of api.PVT_HELPER_KEYS) assert.equal(r2.config[k], r1.config[k]);
  /* helpers created by hand with other names stay linked */
  const third = helperHass("en", { "input_number.my_score": { state: "1" } });
  const r3 = await api.pvtCreateHelpers(third, { score_entity: "input_number.my_score" }, 0);
  assert.equal(r3.config.score_entity, "input_number.my_score");
  assert.equal(r3.created, 11, "no score today sensor for a score helper made by hand");
});

test("create helpers: a failure keeps what was already created", async () => {
  const hass = helperHass("en", {}, { failTemplate: true });
  const r = await api.pvtCreateHelpers(hass, {}, 0);
  assert.match(r.error, /invalid_template/);
  assert.equal(r.created, 8);
  assert.equal(r.config.last_entity, "input_datetime.pvt_b_last_test");
  assert.equal(r.config.stat_mean_entity, undefined);
});

test("the YAML package and full.yaml match what the button creates", () => {
  const pkg = readFileSync(new URL("../examples/packages/pvt_vigilance.yaml", import.meta.url), "utf8");
  const full = readFileSync(new URL("../examples/full.yaml", import.meta.url), "utf8");
  const ids = {};
  for (const sp of api.PVT_INPUT_HELPERS) {
    const id = api.pvtSlug(sp.name);
    ids[sp.key.replace("_entity", "")] = sp.domain + "." + id;
    assert.ok(pkg.includes("\n  " + id + ":\n    name: " + sp.name + "\n"), "package defines " + sp.domain + "." + id);
    assert.ok(full.includes(sp.key + ": " + sp.domain + "." + id + "\n"), "full.yaml links " + sp.key);
  }
  const tids = { score: ids.score, mean: ids.mean, best: ids.best, worst: ids.worst, last: ids.last, count: ids.count };
  for (const sp of api.PVT_TEMPLATE_HELPERS) {
    const block = "      - name: " + sp.name + "\n";
    const at = pkg.indexOf(block);
    assert.ok(at > 0, "package defines sensor " + sp.name);
    const state = /\n        state: "(.*)"\n/.exec(pkg.slice(at)) [1];
    assert.equal(state, api.pvtTemplateState(sp.kind, tids), "template of " + sp.name);
    assert.ok(new RegExp("name: " + sp.name + "\\n[^]*?unit_of_measurement: " + sp.unit + "\\n").test(pkg.slice(at)), "unit of " + sp.name);
    if (sp.key) assert.ok(full.includes(sp.key + ": sensor." + api.pvtSlug(sp.name) + "\n"), "full.yaml links " + sp.key);
  }
});

/* Tracked files must not carry data of a real installation or person. The
   patterns are built from pieces so that this file does not match itself. */
test("no personal data in the tracked files", () => {
  let files;
  try {
    files = execFileSync("git", ["ls-files"], { cwd: new URL("..", import.meta.url), encoding: "utf8" }).split("\n").filter(Boolean);
  } catch (e) {
    return; /* not a git checkout */
  }
  const root = new URL("..", import.meta.url);
  const bad = [
    ["Windows user path", new RegExp("[A-Z]:" + "\\\\" + "Users" + "\\\\", "i")],
    ["Windows user path", new RegExp("[A-Z]:/" + "Users/[^/\\s]+/", "i")],
    ["home directory", new RegExp("/ho" + "me/[a-z]")],
    ["private network address", new RegExp("\\b(192\\.168|10\\.\\d{1,3}\\.\\d{1,3}|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7]))\\.\\d{1,3}\\b")],
    ["tailnet host", new RegExp("\\.ts" + "\\.net\\b", "i")]
  ];
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/g;
  const allowedEmail = (m) => /noreply|no-reply|@example\.(com|org|net)$/i.test(m);
  const problems = [];
  for (const f of files) {
    const buf = readFileSync(new URL(f, root));
    if (/\.(png|jpe?g)$/i.test(f)) {
      /* images: no text, time or EXIF chunks in PNG, no APP1 (EXIF / XMP) or APP13 (IPTC) in JPEG */
      if (/\.png$/i.test(f)) {
        for (let i = 8; i + 8 <= buf.length;) {
          const len = buf.readUInt32BE(i);
          const type = buf.toString("latin1", i + 4, i + 8);
          if (["tEXt", "iTXt", "zTXt", "tIME", "eXIf"].includes(type)) problems.push(f + ": PNG chunk " + type);
          i += 12 + len;
        }
      } else {
        for (let i = 2; i + 4 <= buf.length && buf[i] === 0xff;) {
          const marker = buf[i + 1];
          if (marker === 0xda) break;
          if (marker === 0xe1 || marker === 0xed) problems.push(f + ": JPEG metadata segment");
          i += 2 + buf.readUInt16BE(i + 2);
        }
      }
      continue;
    }
    const text = buf.toString("utf8");
    for (const [what, re] of bad) if (re.test(text)) problems.push(f + ": " + what);
    for (const m of text.match(email) || []) if (!allowedEmail(m)) problems.push(f + ": e-mail address " + m);
  }
  assert.deepEqual(problems, []);
});
