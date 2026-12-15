// 짤뽑기최적화 화면 시험. 돌리기: node --test coding/앱/짤뽑기최적화/e2e.test.mjs
// 2026-11-27 사용자 "하드코딩, 결함 체크 테스트": 이 세션에서 넣은 기능을 크로미움(390x844)으로 눌러 본다.
// 제미니·NovelAI는 가짜 응답으로 대신한다(밖으로 안 나가고 돈이 안 든다). coding/ 폴더를 이 파일이 직접 띄운다.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
// ESM import는 전역에 깐 playwright를 못 찾아서 require로 부른다 (coding/tools/shot.mjs와 같음)
const { chromium } = createRequire(import.meta.url)("playwright");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."); // coding/
const KEY = "짤뽑기최적화/v1";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".png": "image/png" };
let server, base, browser;

test.before(async () => {
  server = http.createServer((req, res) => {
    const f = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
    const file = fs.existsSync(f) && fs.statSync(f).isDirectory() ? path.join(f, "index.html") : f;
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/앱/짤뽑기최적화/`;
  browser = await chromium.launch();
});
test.after(async () => { await browser?.close(); server?.close(); });

// seed: 처음 저장 데이터(한 번만 심음). reply: 가짜 비서 답(글 또는 함수). 돌려주는 것: page, 오류 목록, 비서에게 간 요청들, 뽑기 요청들
async function open(seed = {}, reply = "응") {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errs = [], asks = [], gens = [];
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => { if (m.type() === "error" && !/status of 500/.test(m.text())) errs.push(m.text()); });
  // 2026-12-01: 비서 사고 조종이 기본으로 켜져 비서는 streamGenerateContent(SSE, JSON {reasoning, answer})로 묻는다. 그 주소면 같은 답을 SSE로 감싸 준다.
  await p.route(/generativelanguage/, (r) => { const b = JSON.parse(r.request().postData()); asks.push(b); const t = typeof reply === "function" ? reply(asks.length, b) : reply;
    if (/streamGenerateContent/.test(r.request().url())) return r.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ reasoning: "1단계: 시험", answer: t }) }] } }] })}\n\n` });
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] }) }); });
  await p.route(/encode-vibe/, (r) => r.fulfill({ status: 200, contentType: "application/octet-stream", body: Buffer.from("VIBE") }));
  await p.route(/generate-image/, (r) => { gens.push(JSON.parse(r.request().postData())); r.fulfill({ status: 500, body: "test" }); });
  await p.route(/danbooru/, (r) => r.abort());
  await p.addInitScript(([k, v]) => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem(k, JSON.stringify(v)); sessionStorage.setItem("seeded", "1"); } }, [KEY, seed]);
  await p.goto(`${base}#/gen`); await p.waitForTimeout(900);
  // 앱은 저장을 0.3초 모아 한다(2026-11-27). 읽기 전에 pagehide를 보내 바로 쓰게 한다
  const data = () => p.evaluate((k) => { dispatchEvent(new Event("pagehide")); return JSON.parse(localStorage.getItem(k)); }, KEY);
  const ask = async (q) => { await p.fill("#qask", q); await p.click("#qsend"); await p.waitForSelector(".qreply"); await p.waitForTimeout(200); };
  return { p, errs, asks, gens, data, ask };
}
const slots = { count: "1girl, solo", traits: "blonde hair, red eyes", outfit: "business suit", pose: "standing", bg: "office", rest: "" };

test("칸 읽기: `- outfit:`·`**pose:**`·한국어 칸 이름은 그 칸만 바꾸고 고정 캐릭터는 남긴다", async () => {
  const { p, errs, data, ask } = await open({ settings: { aiKey: "x" }, draft: { slots } }, "```scene\n- outfit: red dress\n**pose:** sitting\n배경: night city\n```");
  await ask("a"); await p.click('.qreply [data-kind="scene"]'); await p.waitForTimeout(200);
  const s = (await data()).draft.slots;
  assert.equal(s.traits, "blonde hair, red eyes"); assert.equal(s.outfit, "red dress"); assert.equal(s.pose, "sitting"); assert.equal(s.bg, "night city");
  assert.deepEqual(errs, []); await p.close();
});

test("칩: 겹친 태그가 있는 칩(Heavy·Light)을 하나 빼도 다른 칩은 켜진 채 남는다", async () => {
  const { p, errs } = await open({});
  const nc = p.locator(".slot:has(#slot-neg) [data-pchip]");
  await nc.nth(0).click(); await nc.nth(1).click(); await nc.nth(0).click(); await p.waitForTimeout(200);
  assert.equal(await nc.nth(1).getAttribute("aria-pressed"), "true");
  assert.deepEqual(errs, []); await p.close();
});

test("칩: 다른 칩에 통째로 든 칩(Heavy ⊂ Human Focus)은 넣지 않으면 꺼져 보인다", async () => {
  const { p, errs } = await open({});
  const nc = p.locator(".slot:has(#slot-neg) [data-pchip]");
  await nc.nth(2).click(); await p.waitForTimeout(200);
  assert.equal(await nc.nth(0).getAttribute("aria-pressed"), "false");
  await nc.nth(0).click(); await p.waitForTimeout(200);
  assert.equal(await nc.nth(0).getAttribute("aria-pressed"), "true");
  assert.deepEqual(errs, []); await p.close();
});

test("배경 깔기: 꺼지면 배경 칸 대신 simple background, 켜면 배경 칸이 간다", async () => {
  const { p, errs } = await open({ draft: { slots } });
  const full = () => p.evaluate(() => document.getElementById("sprevtxt")?.textContent || "");
  assert.match(await full(), /simple background/); assert.doesNotMatch(await full(), /office/);
  await p.click("#bgOn"); await p.waitForTimeout(200);
  assert.match(await full(), /office/);
  assert.deepEqual(errs, []); await p.close();
});

test("그림체 칩: 하나만 켜지고 바꿔 넣어도 작가 태그는 남는다", async () => {
  const { p, errs, data } = await open({ taste: { style: "painterly, artist:foo" } });
  const sb = p.locator(".stylebar [data-pchip]");
  await sb.nth(1).click(); await p.waitForTimeout(200);
  const st = (await data()).taste.style;
  assert.match(st, /artist:foo/); assert.doesNotMatch(st, /^painterly/);
  assert.equal((await sb.evaluateAll((els) => els.filter((e) => e.getAttribute("aria-pressed") === "true"))).length, 1);
  assert.deepEqual(errs, []); await p.close();
});

test("비서 인물: 프리셋 이름이면 그 인물로, 새 인물은 프리셋으로 저장된다", async () => {
  let n = 0;
  const { p, errs, data, ask } = await open({ settings: { aiKey: "x" } }, () => (++n === 1 ? "```person\n키아나\n```" : "```person\nname: 분홍\n1girl, pink hair, twintails, maid, apron\n```"));
  p.on("dialog", (d) => d.accept(d.defaultValue()));
  await ask("키아나로"); await p.click('.qreply [data-kind="person"]'); await p.waitForTimeout(200);
  assert.match((await data()).draft.slots.traits, /silver hair/);
  await ask("새 인물"); await p.click('.qreply [data-kind="person"]'); await p.click(".qreply [data-pcsave]"); await p.click("dialog.appdlg[open] button:not(.ghost)"); await p.waitForTimeout(300); // 이름은 앱 모양 창(전문가 검토 19번)
  const d = await data();
  assert.equal(d.presets[0].name, "분홍"); assert.match(d.presets[0].outfit, /maid/); assert.doesNotMatch(d.presets[0].text, /maid/);
  assert.deepEqual(errs, []); await p.close();
});

test("인물 모두 넣기: 인물이 든 장면 블록 둘은 인물별 프롬프트에 한 명씩 들어간다", async () => {
  const { p, errs, data, ask } = await open({ settings: { aiKey: "x", model: "nai-diffusion-4-5-full" } }, "```scene\ncount: 1girl\ntraits: pink hair\noutfit: maid\npose: standing\n```\n```scene\ncount: 1boy\ntraits: black hair\noutfit: suit\n```");
  await ask("둘"); await p.click(".qreply [data-blkall]"); await p.waitForTimeout(300);
  const d = (await data()).draft;
  assert.equal(d.slots.count, "1girl, 1boy"); assert.equal(d.chars.length, 2); assert.equal(d.slots.traits, "");
  assert.deepEqual(errs, []); await p.close();
});

test("비서 설정: 시드·크기·모델을 바꾸고 되돌리기로 돌아온다, v4는 V4.5로 읽지 않는다", async () => {
  let n = 0;
  const { p, errs, data, ask } = await open({ settings: { aiKey: "x" } }, () => (++n === 1 ? '```params\n{"seed": 123, "width": 1000, "height": 1500, "model": "v4.5"}\n```' : "```params\nmodel: v4\n```"));
  await ask("a"); await p.click('.qreply [data-kind="params"]'); await p.waitForTimeout(200);
  let d = await data();
  assert.equal(d.draft.seed, 123); assert.equal(d.settings.customW, 1024); assert.equal(d.settings.customH, 1472); assert.equal(d.settings.model, "nai-diffusion-4-5-full");
  await p.getByRole("button", { name: "되돌리기" }).first().click(); await p.waitForTimeout(200);
  d = await data(); assert.equal(d.draft.seed, null); assert.equal(d.settings.model, "nai-diffusion-5-full");
  await ask("b"); await p.click('.qreply [data-kind="params"]'); await p.waitForTimeout(200);
  assert.equal((await data()).settings.model, "nai-diffusion-5-full");
  assert.deepEqual(errs, []); await p.close();
});

test("비서 요청: 차단 기준 끔, 지난 태그 검색 결과는 한 줄로, 평소 질문에는 서랍 목록이 안 간다", async () => {
  const big = "[태그 검색 결과] (앱이 찾음)\n‘silver hair’: " + "silver trim(2), ".repeat(40);
  const { errs, asks, ask } = await open({ settings: { aiKey: "x" }, chat: [{ role: "user", text: "q", at: 1 }, { role: "model", text: "a", at: 2 }, { role: "user", text: big, at: 3 }, { role: "model", text: "b", at: 4 }] });
  await ask("앉게");
  const b = asks[0];
  assert.ok(b.safetySettings.every((x) => x.threshold === "OFF"));
  assert.equal(b.contents[2].parts[0].text, "[태그 검색 결과 생략: silver hair]");
  assert.doesNotMatch(b.systemInstruction.parts[0].text, /고를 때는 refs 블록/);
  assert.deepEqual(errs, []);
});

// 시험 바꾼 이유: 사용자가 뽑기 전 점검이 멈춰 세우는 것을 싫어함(2026-11-27). 처음엔 끄고, 켜도 멈추지 않고 알림만.
test("뽑기 전 점검: 처음엔 꺼져 있어 바로 뽑고, 켜면 멈추지 않고 알림만 띄운다", async () => {
  const { p, errs, gens } = await open({ settings: { token: "pst-x" }, draft: { slots: { ...slots, count: "1girl, solo, 2girls" } } });
  await p.click("#go"); await p.waitForTimeout(800);
  assert.equal(gens.length, 1); assert.equal(await p.locator(".diag").count(), 0);
  await p.evaluate((k) => { dispatchEvent(new Event("pagehide")); const x = JSON.parse(localStorage.getItem(k)); x.settings.preCheck = true; x.draft.slots.pose = "kneeling"; localStorage.setItem(k, JSON.stringify(x)); }, KEY);
  await p.reload(); await p.waitForTimeout(900);
  await p.click("#go"); await p.waitForTimeout(800);
  assert.equal(gens.length, 2); assert.match(await p.locator(".toast").innerText().catch(() => ""), /점검: \d+개 걸림|뽑기 실패/);
  assert.deepEqual(errs, []); await p.close();
});

test("모든 화면: 콘솔 오류가 없고 폰 폭(390)을 넘치지 않는다", async () => {
  const { p, errs } = await open({ settings: { aiKey: "x" }, draft: { slots } });
  for (const r of ["gen", "ai", "keep", "vault", "set"]) {
    await p.evaluate((h) => { location.hash = h; }, `#/${r}`); await p.waitForTimeout(400);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > 390), false, `${r} 화면이 옆으로 넘침`);
  }
  assert.deepEqual(errs, []); await p.close();
});

// 시험용 PNG (한 가지 색, 가로세로 n). 앱은 너무 작은 그림을 서랍에 안 넣어서 64로 쓴다.
import zlib from "node:zlib";
function pngOf(n) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(n, 0); ih.writeUInt32BE(n, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.concat(Array.from({ length: n }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(n * 3, 0x60)])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// ── 종합 점검 (2026-11-27 사용자: 종합 점검 및 개선): 실제 폰에서 터질 만한 저장 데이터 ──
async function openRaw(raw) {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  await p.addInitScript(([k, v]) => { if (!sessionStorage.getItem("seeded")) { if (v != null) localStorage.setItem(k, v); sessionStorage.setItem("seeded", "1"); } }, [KEY, raw]);
  const t0 = Date.now(); await p.goto(`${base}#/gen`); await p.waitForSelector("#go", { timeout: 8000 }).catch(() => {}); const ms = Date.now() - t0;
  return { p, errs, ms };
}
for (const [name, raw] of [
  ["저장 데이터 없음", null],
  ["망가진 저장 데이터(JSON 아님)", "{이건 JSON이 아님"],
  ["옛 꼴(칸 없이 scene 글만, 새 칸 없음)", JSON.stringify({ settings: { token: "", model: "nai-diffusion-4-5-full" }, taste: { style: "painterly" }, draft: { scene: "1girl, solo, red dress, sitting, office" }, log: [{ id: "a", scene: "1girl", seed: 1, verdict: "keep", at: 1 }], presets: [{ id: "p1", name: "옛 프리셋", text: "1girl, silver hair, maid", to: "scene" }], chat: [{ role: "user", text: "옛 질문" }, { role: "model", text: "옛 답\n```scene\n1girl, smile\n```" }] })],
  ["값 꼴이 틀림(숫자 자리에 글, 배열 자리에 null)", JSON.stringify({ settings: { steps: "많이", scale: null, size: "없는크기", customW: "x" }, draft: { slots: null, chars: null, neg: 3 }, chat: null, presets: "x", log: {} })],
]) {
  test(`저장 데이터: ${name} — 열리고 뽑기 버튼이 보이며 콘솔 오류가 없다`, async () => {
    const { p, errs } = await openRaw(raw);
    assert.equal(await p.locator("#go").count(), 1, "뽑기 버튼이 안 보임");
    for (const r of ["ai", "keep", "set", "gen"]) { await p.evaluate((h) => { location.hash = h; }, `#/${r}`); await p.waitForTimeout(250); }
    assert.deepEqual(errs, []); await p.close();
  });
}
test("많이 쌓인 데이터(기록 400·대화 40·프리셋 60): 열리고, 칩 하나 누르는 데 폰 기준(CPU 4배 느리게) 0.4초 안", async () => {
  const log = Array.from({ length: 400 }, (_, i) => ({ id: `l${i}`, scene: "1girl, solo, smile", style: "painterly", seed: i, verdict: i % 3 ? "drop" : "keep", at: 1e12 + i, w: 832, h: 1216, steps: 28, scale: 5, model: "nai-diffusion-5-full" }));
  const chat = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? "model" : "user", text: i % 2 ? "답\n```scene\npose: sitting\n```" : `질문 ${i}`, at: i }));
  const presets = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, name: `내 자세 ${i}`, text: `pose${i}, sitting`, to: "scene", kind: "자세·구도", slot: "pose" }));
  const { p, errs } = await openRaw(JSON.stringify({ log, chat, presets }));
  const cdp = await p.context().newCDPSession(p); await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const chip = p.locator(".slot:has(#slot-pose) [data-pchip]").first();
  const t0 = Date.now(); await chip.click(); await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))); const ms = Date.now() - t0;
  assert.ok(ms < 400, `칩 하나에 ${ms}ms`);
  assert.deepEqual(errs, []); await p.close();
});
test("그림 저장(IndexedDB)이 실패하면 알리고 화면 위에 경고가 뜬다", async () => {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.addInitScript(([k]) => {
    if (!sessionStorage.getItem("seeded")) { localStorage.setItem(k, JSON.stringify({ settings: { model: "nai-diffusion-4-5-full" } })); sessionStorage.setItem("seeded", "1"); }
    const put = IDBObjectStore.prototype.put; // 서랍(ref)에 쓰는 것만 실패시킨다 (저장 공간이 찬 것처럼)
    IDBObjectStore.prototype.put = function (...a) { const q = put.apply(this, a); if (this.name === "ref") queueMicrotask(() => { try { this.transaction.abort(); } catch {} }); return q; };
  }, [KEY]);
  await p.goto(`${base}#/gen`); await p.waitForTimeout(900);
  await p.locator('button.tool[data-tool="ref"]').click(); await p.waitForTimeout(200);
  const png = pngOf(64);
  await p.setInputFiles("#refFile", { name: "a.png", mimeType: "image/png", buffer: png });
  await p.waitForFunction(() => /저장이 실패했음/.test(document.getElementById("screen").innerText), null, { timeout: 5000 }).catch(() => {});
  const scr = await p.locator("#screen").innerText();
  assert.match(scr, /저장이 실패했음/, `화면: ${scr.slice(0, 200)} | 알림: ${await p.locator(".toast").innerText().catch(() => "없음")}`);
  assert.deepEqual(errs, []); await p.close();
});
test("처음 기본값: 기본 그림체와 기본 빼는 것이 서로 지우는 태그가 없다", async () => {
  const { p, errs } = await open({});
  await p.click("#go"); await p.waitForTimeout(400);
  const txt = await p.locator(".diag").innerText().catch(() => "");
  assert.doesNotMatch(txt, /기본 빼는 것에 둘 다/);
  assert.deepEqual(errs, []); await p.close();
});
test("보관함 프리셋으로 찾기: 그 프리셋 태그가 다 든 그림만 보인다", async () => {
  const rec = (id, scene) => ({ id, scene, style: "", negative: "", seed: 1, verdict: "keep", at: 1e12, w: 832, h: 1216, steps: 28, scale: 5, model: "nai-diffusion-5-full" });
  const { p, errs } = await open({ presets: [{ id: "m1", name: "메이드", text: "maid, apron", to: "scene", kind: "의상", slot: "outfit" }],
    log: [rec("a", "1girl, {maid}, apron, smile"), rec("b", "1girl, maid, apron, sitting"), rec("c", "1girl, suit"), ...Array.from({ length: 5 }, (_, i) => rec(`x${i}`, "1girl, dress"))] });
  await p.evaluate(() => { location.hash = "#/keep"; }); await p.waitForTimeout(500);
  await p.selectOption("#kpreset", "own:m1"); await p.waitForTimeout(200);
  const shown = await p.locator(".kgrid a[data-thumb]:not([hidden])").evaluateAll((els) => els.map((e) => e.dataset.thumb).sort());
  assert.deepEqual(shown, ["a", "b"]);
  assert.match(await p.locator("#kqN").innerText(), /2장 찾음/);
  assert.deepEqual(errs, []); await p.close();
});
test("태그 사전: 뽑기 화면에서 찾고 눌러 맞는 칸에 넣는다, 비서 검색 결과도 대화에서 눌러 넣는다", async () => {
  const res = "[태그 검색 결과] (앱이 찾음)\n‘은발’: 앱 사전: 은발 → grey hair, white hair | 비슷한 태그: grey hair(312,000), silver trim(2,253)\n이 결과로 고른 태그를 블록으로 내 줘.";
  const { p, errs, data } = await open({ settings: { aiKey: "x" }, draft: { slots }, chat: [{ role: "user", text: "은발", at: 1 }, { role: "model", text: "```search\n은발\n```", at: 2 }, { role: "user", text: res, at: 3 }, { role: "model", text: "grey hair로.", at: 4 }] });
  await p.locator('button.tool[data-tool="dict"]').click(); await p.waitForTimeout(300);
  await p.fill("#dq", "smile"); await p.waitForTimeout(1500);
  await p.locator('#dres [data-dadd="smile"]').first().click(); await p.waitForTimeout(200);
  assert.match((await data()).draft.slots.traits, /smile/);
  await p.evaluate(() => { location.hash = "#/ai"; }); await p.waitForTimeout(500);
  const card = p.locator(".msg.srch"); assert.equal(await card.count(), 1);
  await card.locator("summary").click(); await card.locator('[data-tagadd="grey hair"]').click(); await p.waitForTimeout(200);
  assert.match((await data()).draft.slots.traits, /grey hair/);
  assert.deepEqual(errs, []); await p.close();
});
test("그 밖에 칸 ‘칸마다 나누기’: 아는 태그는 맞는 칸으로, 모르는 태그만 남고 되돌리기로 돌아온다", async () => {
  const { p, errs, data } = await open({ draft: { slots: { ...slots, rest: "red dress, sitting, night sky, zzqtag" } } });
  await p.click("#restSplit"); await p.waitForTimeout(200);
  let s = (await data()).draft.slots;
  assert.match(s.outfit, /red dress/); assert.match(s.pose, /sitting/); assert.match(s.bg, /night sky/); assert.equal(s.rest, "zzqtag");
  await p.getByRole("button", { name: "되돌리기" }).first().click(); await p.waitForTimeout(200);
  s = (await data()).draft.slots; assert.equal(s.rest, "red dress, sitting, night sky, zzqtag"); assert.equal(s.outfit, "business suit");
  assert.deepEqual(errs, []); await p.close();
});
test("설정의 ‘그림 zip 내보내기’가 오류 없이 돈다 (고른 것만 zip 기능을 넣으며 깨졌던 것)", async () => {
  const { p, errs } = await open({ log: [{ id: "a", scene: "1girl", seed: 1, verdict: "keep", at: 1 }] });
  await p.evaluate(() => { location.hash = "#/set"; }); await p.waitForTimeout(400);
  await p.evaluate(() => document.getElementById("exportImg").click()); await p.waitForTimeout(600);
  assert.deepEqual(errs, []);
  assert.match(await p.locator(".toast").innerText(), /그림|보관/);
  await p.close();
});
test("새 장면(new) 블록: 앞 그림의 장면 칸·인물별 칸이 남지 않고, 캐릭터와 이번 빼는 것은 그대로", async () => {
  const { p, errs, data, ask } = await open({ settings: { aiKey: "x", model: "nai-diffusion-4-5-full" }, draft: { slots: { ...slots, rest: "rain, umbrella" }, neg: "earrings", chars: [{ id: "c1", text: "girl, old char", neg: "", pos: null }] } },
    "아예 다른 그림.\n```scene\nnew\noutfit: swimsuit\npose: running\n```");
  await ask("해변에서 뛰는 그림으로 새로");
  assert.match(await p.locator('.qreply [data-kind="scene"]').innerText(), /새 장면/);
  await p.click('.qreply [data-kind="scene"]'); await p.waitForTimeout(200);
  const d = (await data()).draft;
  assert.equal(d.slots.outfit, "swimsuit"); assert.equal(d.slots.pose, "running"); assert.equal(d.slots.bg, ""); assert.equal(d.slots.rest, "");
  assert.equal(d.neg, "earrings"); assert.equal(d.chars.length, 0); assert.equal(d.slots.traits, "blonde hair, red eyes");
  assert.deepEqual(errs, []); await p.close();
});
test("인물 금지 태그: 켜 둔 인물의 neg가 ‘이번 빼는 것’이 비워져도(새 장면·빼는 것 블록) 뽑을 때 같이 간다", async () => {
  const kiana = "{tanned skin}, {silver hair}, white hair, medium hair, wavy hair, messy hair, {blunt bangs}, {golden eyes}, half-closed eyes, red lips, beautiful face, aloof, cold expression, {gold tiara}, teal gemstone, gold hair rings, gold crescent earrings, gold choker, teal gem, gold armlet, gold bracelets";
  let n = 0;
  const { p, errs, gens, ask } = await open({ settings: { token: "pst-x", aiKey: "x" }, draft: { slots: { ...slots, traits: kiana, rest: "long hair" }, neg: "" } },
    () => (++n === 1 ? "```scene\nnew\noutfit: swimsuit\n```" : "```negative\nblurry\n```"));
  await p.click("#go"); await p.waitForTimeout(700);
  await ask("새로"); await p.click('.qreply [data-kind="scene"]'); await p.waitForTimeout(200);
  await p.click("#go"); await p.waitForTimeout(700);
  await ask("흐림 빼"); await p.click('.qreply [data-kind="negative"]'); await p.waitForTimeout(200);
  await p.click("#go"); await p.waitForTimeout(700);
  assert.equal(gens.length, 3);
  for (const g of gens) assert.match(g.parameters.negative_prompt, /elf ears/);
  assert.match(gens[2].parameters.negative_prompt, /blurry/);
  // 그림에 든 태그(long hair)와 겹치는 금지 태그는 보내지 않는다
  assert.doesNotMatch(gens[0].parameters.negative_prompt, /(^|, )long hair(,|$)/);
  assert.deepEqual(errs, []); await p.close();
});

test("보관함 한 장: 그림 프롬프트를 칸마다 보이고 칸 복사가 된다 (칸 없는 옛 기록은 짐작)", async () => {
  const rec = { id: "k1", scene: "1girl, solo, blonde hair, maid, apron, sitting, garden", seed: 7, verdict: "keep", at: 1, w: 832, h: 1216, steps: 28, scale: 5, model: "nai-diffusion-5-full" };
  const { p, errs } = await open({ log: [rec, { ...rec, id: "k2", slots: { count: "1girl", traits: "red hair", outfit: "suit", pose: "", bg: "", rest: "" } }] });
  await p.evaluate(() => { location.hash = "#/keep/k1"; }); await p.waitForTimeout(400);
  const labels = await p.locator(".kslot .kfh span").allInnerTexts();
  assert.ok(labels.some((t) => /의상/.test(t)) && labels.some((t) => /짐작/.test(t)), labels.join("|"));
  await p.evaluate(() => { location.hash = "#/keep/k2"; }); await p.waitForTimeout(400);
  const l2 = await p.locator(".kslot .kfh span").allInnerTexts();
  assert.equal(l2.length, 3); assert.ok(!l2.some((t) => /짐작/.test(t)));
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await p.locator('[data-kcopy="slot:outfit"]').click(); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), "suit,");
  assert.deepEqual(errs, []); await p.close();
});

test("보관함 한 장: 인물별 프롬프트도 인물마다 칸으로 나눠 보이고 칸 복사가 된다", async () => {
  const rec = { id: "k3", scene: "2girls, sitting, garden", slots: { count: "2girls", traits: "", outfit: "", pose: "sitting", bg: "garden", rest: "" }, chars: [{ text: "girl, red hair, red eyes, maid, apron, waving", neg: "", pos: null }, { text: "girl, blue hair, school uniform", neg: "", pos: 2 }], seed: 7, verdict: "keep", at: 1, w: 832, h: 1216, steps: 28, scale: 5, model: "nai-diffusion-4-5-full" };
  const { p, errs } = await open({ log: [rec] });
  await p.evaluate(() => { location.hash = "#/keep/k3"; }); await p.waitForTimeout(400);
  const labels = await p.locator(".kchar .kslot .kfh span").allInnerTexts();
  assert.ok(labels.some((t) => /인물 1.*의상/.test(t)) && labels.some((t) => /인물 2.*캐릭터 특징/.test(t)), labels.join("|"));
  await p.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await p.locator('[data-kcopy="char:0:outfit"]').click(); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), "maid, apron,");
  await p.locator('[data-kcopy="char:1"]').click(); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => navigator.clipboard.readText()), "girl, blue hair, school uniform,");
  assert.deepEqual(errs, []); await p.close();
});

// 2026-11-27 사용자: 비서가 인물 네거티브 태그를 출력을 안 한다. person 블록에 neg 줄이 아예 없었다(지시문에도, 읽는 코드에도).
// person 블록의 `neg:` 줄을 읽어 한 명이면 ‘이번 빼는 것’에, 여러 명이면 그 인물의 뺄 것에 넣고, 프리셋으로 저장할 때 금지 태그로 남긴다. 지시문에 꼭 쓰라고 적는다.
test("인물 금지 태그: person 블록의 neg 줄이 빼는 것·인물별 뺄 것·프리셋 금지 태그로 간다, 지시문이 neg 줄을 시킨다", async () => {
  let n = 0;
  const ONE = "```person\nname: 분홍\n1girl, pink hair, twintails, maid, apron\nneg: short hair, black hair, glasses\n```";
  const TWO2 = "```person\nname: 은발\ngirl, silver hair, long hair\nneg: glasses, short hair\n```\n```person\nname: 금발\ngirl, blonde hair, short hair\nneg: long hair, hat\n```";
  const { p, errs, asks, gens, data, ask } = await open({ settings: { aiKey: "x", token: "pst-x", model: "nai-diffusion-4-5-full" } }, () => (++n === 1 ? ONE : TWO2));
  p.on("dialog", (d) => d.accept(d.defaultValue()));
  await ask("새 인물"); await p.click('.qreply [data-kind="person"]'); await p.waitForTimeout(200);
  assert.match(asks[0].systemInstruction.parts[0].text, /person 블록[^]*neg:/, "지시문에 person 블록의 neg 줄이 없음");
  let d = await data();
  assert.equal(d.draft.neg, "short hair, black hair, glasses");
  assert.doesNotMatch(d.draft.slots.traits + d.draft.slots.outfit, /neg|glasses|short hair/);
  await p.click("#go"); await p.waitForTimeout(800);
  assert.match(gens.at(-1).parameters.negative_prompt, /short hair, black hair, glasses/);
  await p.click(".qreply [data-pcsave]"); await p.click("dialog.appdlg[open] button:not(.ghost)"); await p.waitForTimeout(300); // 이름은 앱 모양 창(전문가 검토 19번)
  d = await data();
  assert.equal(d.presets[0].name, "분홍"); assert.equal(d.presets[0].neg, "short hair, black hair, glasses");
  await ask("둘"); await p.click(".qreply [data-pplall]"); await p.waitForTimeout(300);
  d = await data();
  assert.deepEqual(d.draft.chars.map((c) => c.neg), ["glasses, short hair", "long hair, hat"]);
  assert.doesNotMatch(d.draft.chars.map((c) => c.text).join(), /glasses|hat|neg/);
  assert.deepEqual(errs, []); await p.close();
});

test("뽑기 화면 비서: 답은 그림 바로 아래에 마지막 답 하나만, AI 도우미 칸을 열어도 그 자리", async () => {
  const chat = [{ role: "user", text: "옛 질문", at: 1 }, { role: "model", text: "옛 답", at: 2 }];
  const { p, errs, ask } = await open({ settings: { aiKey: "x" }, chat }, "새 답\n```scene\npose: sitting\n```");
  await ask("앉게");
  // 그림 바로 아래: 입력칸 → 답(프롬프트) → 그 밖의 버튼 (2026-11-28 사용자: 채팅창을 그림 바로 아래, 그다음 프롬프트, 그다음 버튼)
  const order = await p.evaluate(() => { const a = document.querySelector(".stage, figure.result"); const n1 = a?.nextElementSibling, n2 = n1?.nextElementSibling; return [n1?.className || "", n2?.className || ""]; });
  assert.match(order[0], /qask/); assert.match(order[1], /qreply/);
  assert.equal(await p.locator(".qreply .msg").count(), 1);
  assert.match(await p.locator(".qreply").innerText(), /새 답/);
  await p.locator('.tool[data-tool="ai"]').click(); await p.waitForTimeout(200);
  // AI 도우미 칸을 열어도 답은 그림 바로 아래 그대로, 아래 칸에는 메시지를 다시 그리지 않는다 (2026-11-28 사용자: 비서가 다시 맨 아래로 내려감)
  assert.equal(await p.locator('[data-toolbody="ai"] .msg').count(), 0);
  // 2026-12-01: innerText → textContent. AI 도우미 칸(사고 방식 칩이 더해짐)을 열면 답 칸이 화면 위로 밀려나고, 화면 밖 content-visibility:auto 칸은 innerText가 비어 나온다(크로미움). 자리를 보는 시험이라 글이 있는지만 본다.
  assert.match(await p.locator(".qreply").textContent(), /새 답/);
  assert.equal(await p.locator(".qreply").count(), 1); // AI 도우미를 열어도 답은 위에
  assert.deepEqual(errs, []); await p.close();
});

test("프롬프트 접기: 프롬프트 칸은 제목 한 줄만 남고, 그림 아래 비서 답의 블록도 접었다 펼 수 있고 다시 열어도 그대로", async () => {
  const { p, errs, ask, data } = await open({ settings: { aiKey: "x" } }, "바꿈\n```scene\npose: sitting, crossed legs\n```");
  await p.click('[data-pfold="1"]'); await p.waitForTimeout(200);
  assert.equal(await p.locator(".pfold").count(), 0); assert.equal(await p.locator("#slot-pose").count(), 0);
  assert.equal(await p.locator('.phead [data-pfold="0"]').count(), 1);
  await ask("앉게");
  assert.equal(await p.locator(".qreply pre").isVisible(), true);
  await p.click(".qreply [data-qfold]"); await p.waitForTimeout(200);
  assert.equal(await p.locator(".qreply pre").count(), 0);
  assert.equal(await p.locator('.qreply [data-kind="scene"]').count(), 1); // 넣기 버튼은 접어도 남음
  assert.equal((await data()).settings.foldReply, true);
  await p.reload(); await p.waitForTimeout(900);
  assert.equal(await p.locator(".pfold").count(), 0); assert.equal(await p.locator('.phead [data-pfold="0"]').count(), 1);
  await p.click(".qreply [data-qfold]").catch(() => {}); // 다시 열면 답은 닫혀 있을 수 있음
  assert.deepEqual(errs, []); await p.close();
});

test("이번 빼는 것 유지: 비서의 빼는 것 블록은 더하기만 하고, 장면에 새로 넣은 태그와 부딪치는 것만 빠진다", async () => {
  let n = 0;
  const { p, errs, data, ask } = await open({ settings: { aiKey: "x" }, draft: { slots, neg: "earrings, long hair, hat" } },
    () => (++n === 1 ? "```negative\nblurry\n```" : "```scene\noutfit: hat, sundress\n```"));
  await ask("흐림 빼"); await p.click('.qreply [data-kind="negative"]'); await p.waitForTimeout(200);
  assert.equal((await data()).draft.neg, "earrings, long hair, hat, blurry");
  await ask("모자"); await p.click('.qreply [data-kind="scene"]'); await p.waitForTimeout(200);
  assert.equal((await data()).draft.neg, "earrings, long hair, blurry"); // 장면에 넣은 hat만 빠짐
  assert.deepEqual(errs, []); await p.close();
});

test("비서 모델: 처음 값은 아르곤, 옛 처음 값(flash-latest)은 한 번만 아르곤으로, 그 뒤 고른 것은 그대로", async () => {
  const pick = async (p) => { await p.evaluate(() => { location.hash = "#/set"; }); await p.waitForTimeout(300); return p.locator("#aiModel").inputValue(); };
  const a = await open({});
  assert.equal(await pick(a.p), "gemini-4-argon"); await a.p.close();
  const b = await open({ settings: { aiModel: "gemini-flash-latest" } });
  assert.equal(await pick(b.p), "gemini-4-argon");
  await b.p.selectOption("#aiModel", "gemini-flash-latest"); await b.p.waitForTimeout(200); // 사용자가 다시 고름
  await b.p.reload(); await b.p.waitForTimeout(800);
  assert.equal(await pick(b.p), "gemini-flash-latest"); // 다시 고른 것은 안 바꿈
  const c = await open({ settings: { aiModel: "gemini-3.1-pro-preview" } });
  assert.equal(await pick(c.p), "gemini-3.1-pro-preview"); await c.p.close();
  assert.deepEqual([...a.errs, ...b.errs, ...c.errs], []); await b.p.close();
});

test("캐시 보기: 답 아래에 캐시 몇 토큰·몇 %인지, 안 걸렸으면 안 걸렸다고 보이고 최근 합계도 보인다", async () => {
  const { p, errs, ask } = await open({ settings: { aiKey: "x", thinkFw: "off" } }); // 2026-12-01: 이 시험의 가짜 답은 SSE가 아니라서 사고 조종을 끈다 (사고 조종 기본값이 켜짐으로 바뀜)
  let n = 0;
  await p.route(/generativelanguage/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ candidates: [{ content: { parts: [{ text: `답${++n}` }] } }], usageMetadata: { promptTokenCount: 5000, candidatesTokenCount: 20, cachedContentTokenCount: n === 1 ? 0 : 4000 } }) }));
  await ask("하나");
  assert.match(await p.locator(".qreply .tok").innerText(), /캐시 안 걸림/);
  await ask("둘");
  const t = await p.locator(".qreply .tok").innerText();
  assert.match(t, /캐시 4,000 \(80%\)/, t);
  assert.match(t, /최근 2번: 보낸 10,000 중 캐시 4,000 \(40%\)/, t);
  assert.deepEqual(errs, []); await p.close();
});

test("비서 요청은 덧붙이기만: 지시문은 그대로, 다음 요청은 지난 요청을 통째로 담고 뒤에만 더함 (Gemini 4 캐시)", async () => {
  let n = 0;
  const { p, errs, asks, ask } = await open({ settings: { aiKey: "x" } }, () => `답${++n}\n\`\`\`scene\npose: sitting\n\`\`\``);
  await ask("하나"); await p.click('.qreply [data-kind="scene"]'); await p.waitForTimeout(200); // 칸이 바뀌어도
  await ask("둘");
  const [a, b] = asks;
  assert.equal(a.systemInstruction.parts[0].text, b.systemInstruction.parts[0].text);
  assert.doesNotMatch(a.systemInstruction.parts[0].text, /## 지금 상태/); // 바뀌는 것은 지시문에 없음
  const txt = (c) => c.map((x) => x.role + ":" + x.parts.filter((q) => q.text != null).map((q) => q.text).join("|"));
  assert.deepEqual(txt(b.contents).slice(0, a.contents.length), txt(a.contents));
  assert.match(b.contents.at(-1).parts.at(-1).text, /\[앱 상태 — 이 말을 보낼 때\][^]*## 지금 상태[^]*pose: sitting[^]*\[사용자\]\n둘/);
  assert.deepEqual(errs, []); await p.close();
});

// 2026-12-01 비서 사고 조종: 비서가 SSE 조각에서 추론·답을 꺼내 띄우고, 멈춘 뒤 고친 추론으로 같은 질문에 다시 답한다.
// 조각은 JSON 중간(이스케이프·한글 한가운데)에서 끊는다. 진짜 제미니로는 2026-12-01 이 세션에서 따로 돌려 봄.
test("비서 사고 조종: 추론을 받는 대로 보이고, 멈춰서 고친 추론으로 다시 답하고, 답의 추론을 고쳐 또 다시 답한다", async () => {
  const sse = (obj) => { const t = JSON.stringify(obj); const cuts = [0, 7, 19, 23, 40, t.length]; return cuts.slice(1).map((c, i) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t.slice(cuts[i], c) }] } }] })}\r\n\r\n`).join(""); };
  const bodies = [];
  const { p, errs, data } = await open({ settings: { aiKey: "x" }, draft: { slots } });
  await p.unroute(/generativelanguage/);
  let hang = null;
  await p.route(/generativelanguage/, (r) => {
    const b = JSON.parse(r.request().postData()); bodies.push({ url: r.request().url(), b });
    if (bodies.length === 1) { hang = r; return; } // 첫 번째는 답을 안 줘서 받는 중에 멈춘다
    const out = bodies.length === 2 ? { reasoning: "이어 씀", answer: "```scene\n- pose: sitting\n```" } : { reasoning: "", answer: "다시 고친 답" };
    r.fulfill({ status: 200, contentType: "text/event-stream", body: sse(out) });
  });
  await p.goto(`${base}#/ai`); await p.waitForTimeout(500);
  await p.click('[data-tfw="safe"]');
  await p.fill("#ask", "앉게 해 줘"); await p.click("#send");
  await p.waitForSelector("[data-tpause]");
  const b1 = bodies[0];
  assert.match(b1.url, /:streamGenerateContent\?alt=sse/);
  assert.equal(b1.b.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(b1.b.generationConfig.responseSchema.propertyOrdering, ["reasoning", "answer", "checks"]); // 2026-12-01 요구사항 체크표로 checks 칸이 더해짐
  assert.match(b1.b.systemInstruction.parts[0].text, /사고 방식: 보수적/);
  assert.ok(b1.b.safetySettings.every((x) => x.threshold === "OFF"));
  // 멈춤 → 질문은 대화에 남고, 추론 고칠 칸이 뜬다
  await p.click("[data-tpause]"); await p.waitForSelector(".steer [data-steergo]"); // 2026-12-01 글로 고치는 칸은 접혀 있어 고치기 버튼으로 기다림
  hang?.abort().catch(() => {});
  assert.equal((await data()).chat.at(-1).text, "앉게 해 줘");
  await p.click("details.sedit summary"); // 2026-12-01 줄 누르기가 생기며 글로 고치는 칸은 접혀 있다
  await p.fill("[data-steer]", "사실: 사용자는 앉은 자세를 원한다");
  await p.click("[data-steergo]");
  await p.waitForSelector("details.rs");
  const b2 = bodies[1];
  assert.match(b2.b.contents.at(-1).parts.at(-1).text, /사실: 사용자는 앉은 자세를 원한다/);
  assert.deepEqual(b2.b.generationConfig.responseSchema.required, ["reasoning", "answer", "checks"]); // 2026-12-01 요구사항 체크표로 checks 칸이 더해짐
  let chat = (await data()).chat;
  assert.equal(chat.filter((m) => m.text === "앉게 해 줘").length, 1, "질문이 두 번 쌓이면 안 됨");
  assert.equal(chat.at(-1).text, "```scene\n- pose: sitting\n```");
  assert.equal(chat.at(-1).rs, "사실: 사용자는 앉은 자세를 원한다\n이어 씀");
  assert.equal(chat.at(-1).ed, 1);
  assert.ok(await p.locator('.msg.ai [data-kind="scene"]').count(), "답 블록의 넣기 버튼이 살아 있어야 함");
  // 받은 답의 추론을 고쳐 다시 답하기
  await p.click("details.rs summary"); await p.click("[data-resteer]");
  await p.click("details.sedit summary");
  await p.fill("[data-steer]", "사실: 서 있는 게 낫다"); await p.click("[data-steergo]");
  await p.waitForFunction(() => document.body.innerText.includes("다시 고친 답"));
  chat = (await data()).chat;
  assert.equal(chat.length, 2); assert.equal(chat[1].text, "다시 고친 답"); assert.equal(chat[1].rs, "사실: 서 있는 게 낫다");
  assert.match(bodies[2].b.contents.at(-1).parts.at(-1).text, /서 있는 게 낫다/);
  // 끔이면 예전처럼 generateContent
  await p.click('[data-tfw="off"]');
  assert.equal((await data()).settings.thinkFw, "off");
  assert.deepEqual(errs, []); await p.close();
});

// 2026-12-01 요구사항 체크표·추론 줄 누르기
test("비서 사고 조종: 요구 체크표의 빠진 요구를 눌러 다시 답하고, 추론 줄을 고정·지우기·여기부터 다시로 고친다", async () => {
  const bodies = [];
  const { p, errs, data } = await open({ settings: { aiKey: "x" }, draft: { slots } });
  await p.unroute(/generativelanguage/);
  const outs = [
    { reasoning: "요구: 앉기\n요구: 빨간 우산\n1단계: sitting", answer: "```scene\n- pose: sitting\n```", checks: [{ req: "앉기", ok: true, where: "sitting" }, { req: "빨간 우산", ok: false, where: "빠뜨림" }] },
    { reasoning: "red umbrella 더함", answer: "```scene\n- pose: sitting, red umbrella\n```", checks: [{ req: "앉기", ok: true }, { req: "빨간 우산", ok: true, where: "red umbrella" }] },
    { reasoning: "", answer: "줄 고친 답", checks: [] },
  ];
  await p.route(/generativelanguage/, (r) => { const b = JSON.parse(r.request().postData()); bodies.push(b); r.fulfill({ status: 200, contentType: "text/event-stream", body: `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(outs[bodies.length - 1]) }] } }] })}\n\n` }); });
  await p.goto(`${base}#/ai`); await p.waitForTimeout(500);
  await p.fill("#ask", "앉아서 빨간 우산"); await p.click("#send");
  await p.waitForSelector("details.ck");
  assert.deepEqual(bodies[0].generationConfig.responseSchema.propertyOrdering, ["reasoning", "answer", "checks"]);
  assert.match(await p.locator("details.ck summary").innerText(), /요구 2개 중 1개 담김.*1개 빠짐/);
  assert.deepEqual((await data()).chat.at(-1).ck, [["앉기", true, "sitting"], ["빨간 우산", false, "빠뜨림"]]);
  await p.click('[data-ckfix="1:1"]');
  await p.waitForFunction(() => document.body.innerText.includes("red umbrella"));
  assert.match(bodies[1].contents.at(-1).parts.at(-1).text, /고정: 요구 '빨간 우산'를 답 블록에 반드시 담는다/);
  let chat = (await data()).chat;
  assert.equal(chat.length, 2); assert.match(chat[1].text, /red umbrella/);
  assert.match(await p.locator("details.ck summary").innerText(), /2개 담김 ✓/);
  // 추론 줄 누르기
  await p.click("details.rs summary"); await p.click("[data-resteer]");
  const lines = () => p.$$eval(".slines .sl", (x) => x.map((y) => y.textContent));
  const before = await lines();
  assert.equal(before[0], "요구: 앉기");
  await p.click('.slines li:nth-child(1) [data-sl="lock"]');
  assert.equal((await lines())[0], "고정: 요구: 앉기");
  await p.click('.slines li:nth-child(2) [data-sl="del"]');
  assert.ok(!(await lines()).includes("요구: 빨간 우산"));
  const n0 = (await lines()).length;
  await p.click(`.slines li:nth-child(${n0}) [data-sl="cut"]`);
  assert.equal((await lines()).length, n0 - 1);
  await p.click("[data-steergo]");
  await p.waitForFunction(() => document.body.innerText.includes("줄 고친 답"));
  const sent = bodies[2].contents.at(-1).parts.at(-1).text;
  assert.match(sent, /고정: 요구: 앉기/); assert.doesNotMatch(sent, /요구: 빨간 우산/);
  assert.deepEqual(errs, []); await p.close();
});

// 2026-12-01 사용자: 비서가 장면에 방해되는 다른 태그가 있으면 빼게.
test("방해 태그 빼기: drop 블록은 장면 칸·이번 빼는 것에서 지우고, 그림체 같은 고정 칸은 글을 두고 이번 그림에서만 뺀다", async () => {
  const { p, errs, data, ask, gens } = await open({ settings: { aiKey: "x", token: "t", thinkFw: "off", bgOn: true }, taste: { style: "{painterly}, dappled sunlight, soft lighting", seeded: true }, draft: { slots: { ...slots, bg: "office, sunlight" }, neg: "umbrella, lowres" } },
    "```scene\nnew\n- bg: night, rain, alley\n```\n```drop\ndappled sunlight, sunlight, umbrella\n```");
  await ask("비 오는 밤 골목");
  await p.click(".qreply [data-blkall]"); await p.waitForTimeout(300);
  const d1 = await data();
  assert.equal(d1.taste.style, "{painterly}, dappled sunlight, soft lighting", "그림체 칸의 글은 그대로");
  assert.equal(d1.draft.drop, "dappled sunlight");
  assert.doesNotMatch(d1.draft.neg, /umbrella/);
  assert.match(d1.draft.slots.bg, /night/);
  await p.goto(`${base}#/gen`); await p.waitForTimeout(300);
  const full = await p.evaluate(() => document.getElementById("sprevtxt")?.textContent || "");
  assert.doesNotMatch(full, /dappled sunlight/); assert.match(full, /painterly/); assert.match(full, /night/);
  assert.match(await p.locator(".dropline").innerText(), /dappled sunlight/);
  await p.click("#go"); await p.waitForTimeout(800);
  assert.equal(gens.length, 1); assert.doesNotMatch(gens[0].input, /dappled sunlight/); assert.match(gens[0].input, /painterly/);
  await p.click("#undrop"); await p.waitForTimeout(200);
  assert.equal((await data()).draft.drop, "");
  assert.match(await p.evaluate(() => document.getElementById("sprevtxt")?.textContent || ""), /dappled sunlight/);
  assert.deepEqual(errs, []); await p.close();
});

// 2026-12-14 오타쿠 검토 고침
test("칸 안 자동완성: 한국어로 치면 후보 칩이 뜨고, 누르면 태그로 바뀌어 저장된다", async () => {
  const { p, errs, data } = await open({ draft: { slots: { ...slots, outfit: "" } } });
  await p.evaluate(() => { const el = document.getElementById("slot-outfit"); el.closest("details")?.setAttribute("open", ""); el.focus(); });
  await p.keyboard.type("교복"); await p.waitForSelector(".acbox [data-ac]", { timeout: 4000 });
  const first = (await p.locator(".acbox [data-ac]").first().textContent()).split(" ")[0];
  assert.equal(first, "school");
  await p.locator(".acbox [data-ac]").first().dispatchEvent("pointerdown"); await p.waitForTimeout(200);
  assert.equal((await data()).draft.slots.outfit, "school uniform, ");
  assert.equal(await p.locator(".acbox").count(), 0);
  assert.deepEqual(errs, []); await p.close();
});
test("비서 배경: 배경 깔기가 꺼져 있어도 배경 줄을 넣으면 같이 켜진다 (C1)", async () => {
  const { p, errs, data, ask } = await open({ settings: { aiKey: "x", bgOn: false }, draft: { slots } }, "```scene\nbg: night city\n```");
  await ask("a"); await p.click('.qreply [data-kind="scene"]'); await p.waitForTimeout(200);
  const d = await data();
  assert.equal(d.draft.slots.bg, "night city"); assert.equal(d.settings.bgOn, true);
  assert.deepEqual(errs, []); await p.close();
});
test("사전 칩: 들어갈 칸이 보이고, 이미 든 태그는 ✓, 영어로 찾으면 칩 한 줄 (D6·D7)", async () => {
  const { p, errs } = await open({ draft: { slots: { ...slots, traits: "blonde hair" } } });
  await p.evaluate(() => { location.hash = "#/ai"; }); await p.waitForTimeout(400);
  await p.evaluate(() => { document.getElementById("dq").closest("details")?.setAttribute("open", ""); });
  await p.fill("#dq", "blonde"); await p.waitForTimeout(500);
  assert.equal(await p.locator(".chips.eng").count(), 1);
  assert.equal(await p.locator(".drow").count(), 0);
  const on = p.locator('.chip.on[data-dadd="blonde hair"]').first();
  assert.ok((await on.textContent()).startsWith("✓"));
  assert.match(await on.textContent(), /→특징/);
  assert.deepEqual(errs, []); await p.close();
});
test("망가진 저장 데이터는 덮어쓰지 않고 다른 키에 원래 글을 남긴다 (전문가 검토 1번)", async () => {
  const { p, errs } = await openRaw("{이건 JSON이 아님");
  await p.waitForTimeout(500);
  const kept = await p.evaluate((k) => Object.keys(localStorage).filter((x) => x.startsWith(`${k}/깨짐-`)).map((x) => localStorage.getItem(x)), KEY);
  assert.deepEqual(kept, ["{이건 JSON이 아님"]);
  assert.match(await p.locator(".toast").textContent(), /못 읽어/);
  assert.deepEqual(errs, []); await p.close();
});
test("크기 버튼을 눌러 다시 그려도 포커스가 그 버튼에 남는다 (전문가 검토 4번)", async () => {
  const { p, errs } = await open({});
  await p.evaluate(() => document.querySelector("[data-size]").closest("details")?.setAttribute("open", ""));
  const b = p.locator("[data-size]").nth(1); const key = await b.getAttribute("data-size");
  await b.focus(); await p.keyboard.press("Enter"); await p.waitForTimeout(250);
  assert.equal(await p.evaluate(() => document.activeElement?.dataset?.size), key);
  assert.equal(await p.locator(`[data-size="${key}"]`).getAttribute("aria-pressed"), "true");
  assert.deepEqual(errs, []); await p.close();
});
test("두 번째 열 때는 망이 끊겨도 뜬다 (전문가 검토 16번)", async () => {
  const { p, errs } = await open({});
  const st = await p.evaluate(() => Promise.race([navigator.serviceWorker.ready.then(() => "ready"), new Promise((r) => setTimeout(() => r("timeout"), 8000))]));
  assert.equal(st, "ready", "서비스워커가 준비되지 않음");
  await p.reload(); await p.waitForSelector("#go");
  await p.waitForTimeout(500);
  await p.context().setOffline(true);
  await p.reload(); await p.waitForSelector("#go", { timeout: 8000 });
  await p.context().setOffline(false);
  assert.deepEqual(errs.filter((e) => !/net::|Failed to fetch|ERR_INTERNET/.test(e)), []); await p.close();
});
test("프리셋 이름은 앱 모양 창으로 받는다 (전문가 검토 19번)", async () => {
  const { p, errs, data } = await open({ draft: { slots: { ...slots, pose: "standing" } } });
  await p.evaluate(() => document.getElementById("saveScene").closest("details")?.setAttribute("open", ""));
  await p.click("#saveScene");
  await p.waitForSelector("dialog.appdlg[open] input");
  await p.fill("dialog.appdlg input", "서 있기"); await p.keyboard.press("Enter"); await p.waitForTimeout(250);
  assert.equal(await p.locator("dialog.appdlg").count(), 0);
  assert.ok((await data()).presets.some((x) => x.name === "서 있기"));
  assert.deepEqual(errs, []); await p.close();
});
