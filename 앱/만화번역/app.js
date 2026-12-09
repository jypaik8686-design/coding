// 만화번역 — 만화 이미지의 대사를 제미니로 읽고 한국어로 덮어 쓴다.
// 흐름: 앨범/ZIP에서 고르기 → 페이지 목록 → 한 장씩 제미니에 보내 말풍선 위치·원문·번역 받기
//       → 말풍선 자리를 배경색으로 덮고 한국어를 맞춰 쓰기 → PNG 한 장씩 또는 ZIP으로 받기.
// 설정만 localStorage에 남는다. 페이지와 결과는 메모리에만 있다(새로고침하면 사라짐).

const KEY = "만화번역/v1";
const API = "https://generativelanguage.googleapis.com/v1beta";
// 이름은 이 저장소에서 models API로 확인한 것 (coding/앱/제미니채팅, main/연결목록.md, 2026-11-22).
const PRESETS = ["gemini-flash-latest", "gemini-3.8-flash", "gemini-pro-latest", "gemini-4-argon"];
const SIZES = [1600, 1200, 900];      // 형식 오류가 나면 이 순서로 줄여 다시 보낸다
const WAITS = [5000, 15000, 30000];   // 한도·서버 오류·망 끊김이면 이만큼 기다렸다 다시
const IMG_EXT = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

const SHAPE = () => ({
  apiKey: "", lang: "ja", model: PRESETS[0], modelCustom: "", models: [],
  extra: "", vertical: true, sfx: false, keepAlive: true,
});
const S = load();
function load() {
  try { const raw = localStorage.getItem(KEY); return raw ? { ...SHAPE(), ...JSON.parse(raw) } : SHAPE(); }
  catch { return SHAPE(); }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch { toast("설정을 저장하지 못함 (브라우저 저장 공간 문제)"); }
  setSummary();
}

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let toastT;
function toast(msg, ms = 3500) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms);
}

// ── 페이지 ─────────────────────────────────────────────────
// { id, name, zip, blob, srcUrl, status: wait|run|done|skip, reason, bubbles: [{box,src,ko,vertical,hide}], out, outUrl, showOrig }
const pages = [];
let nextId = 1;
function addPage(name, blob, zip = "") {
  pages.push({ id: nextId++, name, zip, blob, srcUrl: URL.createObjectURL(blob), status: "wait", reason: "", bubbles: [], out: null, outUrl: "", showOrig: false });
}

// ── ZIP 읽기 (라이브러리 없이. 큰 파일도 필요한 조각만 읽는다) ──────
async function readZip(file) {
  const u8 = async (a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer());
  const tailStart = Math.max(0, file.size - 65557);
  const tail = await u8(tailStart, file.size);
  const tv = new DataView(tail.buffer);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("ZIP 파일이 아니거나 깨짐");
  const count = tv.getUint16(e + 10, true), cdSize = tv.getUint32(e + 12, true), cdOff = tv.getUint32(e + 16, true);
  if (cdOff === 0xffffffff || count === 0xffff) throw new Error("4GB 넘는 ZIP(ZIP64)은 못 읽음");
  const cd = await u8(cdOff, cdOff + cdSize);
  const v = new DataView(cd.buffer);
  const out = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.length; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("ZIP 목록이 깨짐");
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true), nlen = v.getUint16(p + 28, true);
    const xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), lo = v.getUint32(p + 42, true);
    const name = zipName(cd.subarray(p + 46, p + 46 + nlen), flags);
    p += 46 + nlen + xlen + clen;
    const base = name.split("/").pop();
    if (name.endsWith("/") || name.includes("__MACOSX") || base.startsWith(".") || !IMG_EXT.test(base)) continue;
    if (flags & 1) { out.push({ name, err: "암호 걸린 파일" }); continue; }
    if (method !== 0 && method !== 8) { out.push({ name, err: `압축 방식 ${method}은 못 풂` }); continue; }
    out.push({ name, lo, csize, method });
  }
  const res = [];
  for (const f of out) {
    if (f.err) { res.push(f); continue; }
    try {
      const h = await u8(f.lo, f.lo + 30);
      const hv = new DataView(h.buffer);
      const start = f.lo + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
      const raw = file.slice(start, start + f.csize);
      const type = mime(f.name);
      const blob = f.method === 0 ? new Blob([raw], { type })
        : new Blob([await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()], { type });
      res.push({ name: f.name, blob });
    } catch (err) { res.push({ name: f.name, err: "풀다가 깨짐: " + err.message }); }
  }
  return res.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
function zipName(bytes, flags) {
  if (flags & 0x800) return new TextDecoder().decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch {
    // 일본 ZIP은 Shift_JIS, 중국 ZIP은 GBK로 이름을 적는 일이 많다
    try { return new TextDecoder(S.lang === "zh" ? "gbk" : "shift_jis").decode(bytes); }
    catch { return new TextDecoder().decode(bytes); }
  }
}
function mime(name) {
  const e = name.split(".").pop().toLowerCase();
  return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", bmp: "image/bmp", avif: "image/avif" }[e] || "";
}

// ── ZIP 쓰기 (압축 없이 담기. PNG는 이미 압축돼 있어 크기 차이가 작다) ──
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u) { let c = 0xffffffff; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function makeZip(files) {
  const enc = new TextEncoder(), parts = [], cent = [];
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x800, 2], [8, 0, 2], [10, time, 2], [12, date, 2], [14, crc, 4], [18, size, 4], [22, size, 4], [26, name.length, 2], [28, 0, 2]]
      .forEach(([o, val, n]) => (n === 4 ? h.setUint32(o, val, true) : h.setUint16(o, val, true)));
    parts.push(h, name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x800, 2], [10, 0, 2], [12, time, 2], [14, date, 2], [16, crc, 4], [20, size, 4], [24, size, 4], [28, name.length, 2], [42, off, 4]]
      .forEach(([o, val, n]) => (n === 4 ? c.setUint32(o, val, true) : c.setUint16(o, val, true)));
    cent.push(c, name);
    off += 30 + name.length + size;
  }
  const cdSize = cent.reduce((s, x) => s + x.byteLength, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cent, e], { type: "application/zip" });
}

// ── 제미니 ─────────────────────────────────────────────────
class Fail extends Error { constructor(kind, msg) { super(msg); this.kind = kind; } } // kind: fatal | wait | shrink | skip
const BLOCK = { SAFETY: "안전 필터에 막힘", PROHIBITED_CONTENT: "Google이 막는 내용", BLOCKLIST: "금지어에 걸림", SPII: "개인정보로 보여 막힘", IMAGE_SAFETY: "이미지 안전 문제로 막힘", RECITATION: "저작물 그대로 옮기기로 보여 멈춤", OTHER: "Google이 이유 없이 막음" };
const model = () => (S.modelCustom.trim() || S.model).replace(/^models\//, "");
let noSafety = false;     // 서버가 안전 설정 값을 거부하면 빼고 보낸다
let ctrl = null;          // 멈추기 누르면 보내던 요청도 끊는다

function prompt() {
  const lang = S.lang === "zh" ? "중국어" : "일본어";
  return `이 만화 페이지에서 읽어야 할 글(말풍선 대사, 생각 풍선, 나레이션 상자, 그림 밖 설명 글)을 모두 찾아라. 원문은 ${lang}다.
각 글마다:
- box_2d: [ymin, xmin, ymax, xmax], 0~1000으로 정규화. 글자가 차지하는 영역을 빠짐없이 감싸되 말풍선 테두리는 넘지 않게.
- text: 원문 그대로.
- ko: 만화 대사답게 자연스러운 한국어 번역. 말투·감탄사·말줄임을 살린다. 앞뒤 대사의 흐름을 보고 번역한다.
- vertical: 원문이 세로쓰기면 true.
- sfx: 그림 속 효과음(의성어·의태어)이면 true.
${S.sfx ? "효과음도 포함한다." : "효과음은 빼도 된다."}
한 말풍선 안의 글은 한 항목으로 묶는다. 글이 없으면 빈 배열을 돌려준다.${S.extra.trim() ? "\n추가 지시: " + S.extra.trim() : ""}`;
}
const SCHEMA = {
  type: "OBJECT", required: ["items"],
  properties: { items: { type: "ARRAY", items: { type: "OBJECT", required: ["box_2d", "text", "ko"],
    properties: { box_2d: { type: "ARRAY", items: { type: "INTEGER" } }, text: { type: "STRING" }, ko: { type: "STRING" }, vertical: { type: "BOOLEAN" }, sfx: { type: "BOOLEAN" } } } } },
};

async function ask(b64) {
  const body = {
    contents: [{ parts: [{ text: prompt() }, { inlineData: { mimeType: "image/jpeg", data: b64 } }] }],
    generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA, temperature: 0.3 },
  };
  if (!noSafety) body.safetySettings = ["HARASSMENT", "HATE_SPEECH", "SEXUALLY_EXPLICIT", "DANGEROUS_CONTENT"].map((c) => ({ category: "HARM_CATEGORY_" + c, threshold: "OFF" }));
  let res;
  try {
    res = await fetch(`${API}/models/${encodeURIComponent(model())}:generateContent`, {
      method: "POST", signal: ctrl?.signal,
      headers: { "content-type": "application/json", "x-goog-api-key": S.apiKey.trim() },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (e.name === "AbortError") throw new Fail("stop", "멈춤");
    throw new Fail("wait", navigator.onLine ? "망 연결이 끊김" : "인터넷이 꺼져 있음");
  }
  if (!res.ok) {
    let msg = ""; try { msg = (await res.json()).error?.message || ""; } catch {}
    const s = res.status, m = msg.toLowerCase();
    if (s === 400 && /api key|api_key/.test(m)) throw new Fail("fatal", "API 키가 틀림. 설정에서 키를 확인해 주세요.");
    if (s === 400 && /safety|threshold|harm/.test(m) && !noSafety) { noSafety = true; return ask(b64); }
    if (s === 401 || s === 403) throw new Fail("fatal", `키에 권한이 없음 (${s}) ${msg}`.trim());
    if (s === 404) throw new Fail("fatal", `모델 '${model()}'을 찾을 수 없음. 설정에서 모델을 바꿔 주세요.`);
    if (s === 429) throw new Fail("wait", "요청 한도 초과 (429)");
    if (s >= 500) throw new Fail("wait", `제미니 서버 오류 (${s})`);
    throw new Fail("shrink", `요청 거부 (${s}) ${msg.slice(0, 120)}`.trim());
  }
  let data; try { data = await res.json(); } catch { throw new Fail("shrink", "응답을 읽지 못함"); }
  const br = data.promptFeedback?.blockReason;
  if (br) throw new Fail("skip", BLOCK[br] || br);
  const c = data.candidates?.[0];
  if (!c) throw new Fail("shrink", "빈 응답");
  if (BLOCK[c.finishReason]) throw new Fail("skip", BLOCK[c.finishReason]);
  const txt = (c.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
  if (!txt.trim()) throw new Fail("shrink", c.finishReason === "MAX_TOKENS" ? "응답이 너무 길어 잘림" : "빈 응답");
  try {
    const j = JSON.parse(txt.replace(/^```(?:json)?\s*|\s*```$/g, ""));
    const items = Array.isArray(j) ? j : j.items;
    if (!Array.isArray(items)) throw 0;
    return items;
  } catch { throw new Fail("shrink", "응답 형식이 깨짐"); }
}

// 한 조각(세로로 긴 웹툰은 여러 조각)을 보내고, 오류 종류별로 다시 하거나 줄이거나 넘긴다.
async function detect(bmp, y0, y1, onTry) {
  let last = "";
  for (const max of SIZES) {
    const w = bmp.width, h = y1 - y0, k = Math.min(1, max / Math.max(w, h));
    const cv = new OffscreenCanvas(Math.round(w * k), Math.round(h * k));
    cv.getContext("2d").drawImage(bmp, 0, y0, w, h, 0, 0, cv.width, cv.height);
    const b64 = await blobB64(await cv.convertToBlob({ type: "image/jpeg", quality: 0.9 }));
    for (let t = 0; ; t++) {
      try {
        const items = await ask(b64);
        return items.map((it) => toBox(it, w, h, y0)).filter(Boolean);
      } catch (e) {
        if (!(e instanceof Fail)) throw e;
        if (e.kind === "wait" && t < WAITS.length) { onTry(`${e.message} — ${WAITS[t] / 1000}초 뒤 다시 (${t + 1}/3)`); await nap(WAITS[t]); continue; }
        if (e.kind === "wait") throw new Fail("skip", e.message + ", 세 번 다시 해도 안 됨");
        if (e.kind === "shrink") { last = e.message; onTry(`${e.message} — 그림을 ${SIZES[SIZES.indexOf(max) + 1] || "-"}px로 줄여 다시`); break; }
        throw e;
      }
    }
  }
  throw new Fail("skip", last + " (줄여서 다시 해도 안 됨)");
}
function toBox(it, w, h, y0) {
  const b = it.box_2d;
  if (!Array.isArray(b) || b.length !== 4 || !String(it.ko || "").trim()) return null;
  if (it.sfx && !S.sfx) return null;
  let [ya, xa, yb, xb] = b.map((n) => Math.max(0, Math.min(1000, Number(n) || 0)));
  if (ya > yb) [ya, yb] = [yb, ya];
  if (xa > xb) [xa, xb] = [xb, xa];
  if (yb - ya < 3 || xb - xa < 3) return null;
  return { box: [xa / 1000 * w, y0 + ya / 1000 * h, xb / 1000 * w, y0 + yb / 1000 * h], src: String(it.text || ""), ko: String(it.ko).trim(), vertical: !!it.vertical, hide: false };
}
async function blobB64(blob) {
  const u = new Uint8Array(await blob.arrayBuffer());
  let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
async function nap(ms) { const end = Date.now() + ms; while (Date.now() < end && !stopReq) await sleep(200); if (stopReq) throw new Fail("stop", "멈춤"); }

// 세로가 가로의 2.2배를 넘으면(웹툰) 가로×1.6 높이로 15%씩 겹쳐 자른다. 그대로 보내면 글자가 너무 작아진다.
function segments(w, h) {
  if (h / w <= 2.2) return [[0, h, 0, h]];
  const seg = Math.round(w * 1.6), ov = Math.round(seg * 0.15), out = [];
  for (let y = 0; ; y += seg - ov) {
    const y1 = Math.min(h, y + seg);
    out.push([y, y1]);
    if (y1 >= h) break;
  }
  // 겹친 곳은 가운데 선을 기준으로 한 조각만 맡는다 (같은 말풍선이 두 번 나오지 않게)
  return out.map(([a, b], i) => [a, b, i ? Math.round((a + out[i - 1][1]) / 2) : 0, i < out.length - 1 ? Math.round((out[i + 1][0] + b) / 2) : h]);
}

// ── 그리기 ─────────────────────────────────────────────────
async function render(p) {
  const bmp = await createImageBitmap(p.blob);
  const cv = document.createElement("canvas");
  cv.width = bmp.width; cv.height = bmp.height;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const shapes = p.bubbles.filter((b) => !b.hide).map((b) => [b, cover(ctx, b, cv.width, cv.height)]);
  for (const [b, r] of shapes) { ctx.fillStyle = r.bg; roundRect(ctx, r.x, r.y, r.w, r.h, Math.min(r.w, r.h) * 0.18); }
  for (const [b, r] of shapes) write(ctx, b.ko, r);
  bmp.close?.();
  const out = await new Promise((ok, no) => cv.toBlob((x) => (x ? ok(x) : no(new Error("그림을 만들지 못함 (그림이 너무 큼)"))), "image/png"));
  cv.width = cv.height = 0;
  if (p.outUrl) URL.revokeObjectURL(p.outUrl);
  p.out = out; p.outUrl = URL.createObjectURL(out);
}
// 말풍선 자리의 배경색을 테두리에서 읽고, 세로쓰기면 같은 색이 이어지는 만큼 옆으로 넓힌다.
function cover(ctx, b, W, H) {
  const [x0, y0, x1, y1] = b.box, padX = (x1 - x0) * 0.04 + 2, padY = (y1 - y0) * 0.04 + 2;
  let x = Math.max(0, Math.floor(x0 - padX)), y = Math.max(0, Math.floor(y0 - padY));
  let w = Math.min(W, Math.ceil(x1 + padX)) - x, h = Math.min(H, Math.ceil(y1 + padY)) - y;
  // 색은 상자 안쪽 8% 띠에서 읽는다: 상자가 말풍선보다 조금 커도 바깥 그림 색을 잡지 않게
  const ix = (x1 - x0) * 0.08, iy = (y1 - y0) * 0.08;
  const rgb = ringColor(ctx, Math.floor(x0 + ix), Math.floor(y0 + iy), Math.max(2, Math.round(x1 - x0 - 2 * ix)), Math.max(2, Math.round(y1 - y0 - 2 * iy)));
  if (S.vertical && (b.vertical || h > w * 1.5)) {
    const want = Math.min(h * 0.9, w * 3), col = (cx) => {
      if (cx < 0 || cx >= W) return false;
      const d = ctx.getImageData(cx, y + Math.floor(h * 0.25), 1, Math.max(1, Math.floor(h * 0.5))).data;
      let okN = 0; for (let i = 0; i < d.length; i += 4) if (near(d, i, rgb)) okN++;
      return okN >= (d.length / 4) * 0.9;
    };
    while (w < want) {
      const l = col(x - 2), r = col(x + w + 1);
      if (!l && !r) break;
      if (l) { x -= 2; w += 2; }
      if (r) w += 2;
    }
  }
  const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  return { x, y, w, h, bg: `rgb(${rgb.join(",")})`, ink: lum > 0.5 ? "#111" : "#fff" };
}
function ringColor(ctx, x, y, w, h) {
  const d = ctx.getImageData(x, y, Math.max(1, w), Math.max(1, h)).data, R = [], G = [], B = [];
  const at = (i, j) => { const k = (j * w + i) * 4; R.push(d[k]); G.push(d[k + 1]); B.push(d[k + 2]); };
  const st = Math.max(1, Math.floor((w + h) / 80));
  for (let i = 0; i < w; i += st) { at(i, 0); at(i, h - 1); }
  for (let j = 0; j < h; j += st) { at(0, j); at(w - 1, j); }
  const med = (a) => a.sort((m, n) => m - n)[a.length >> 1] ?? 255;
  return [med(R), med(G), med(B)];
}
const near = (d, i, c) => Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]) < 60;
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.fill();
}
// 들어가는 가장 큰 글자 크기를 찾아 가운데에 쓴다. 띄어쓰기에서 먼저 끊고, 한 낱말이 넘치면 글자 단위로 끊는다.
function write(ctx, text, r) {
  const iw = r.w * 0.9, ih = r.h * 0.9;
  let lo = 6, hi = Math.max(8, Math.min(96, ih)), best = { size: lo, lines: wrap(ctx, text, iw, lo) };
  while (hi - lo > 0.5) {
    const mid = (lo + hi) / 2, lines = wrap(ctx, text, iw, mid);
    if (lines.length * mid * 1.18 <= ih) { best = { size: mid, lines }; lo = mid; } else hi = mid;
  }
  ctx.font = font(best.size); ctx.fillStyle = r.ink; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const lh = best.size * 1.18, top = r.y + r.h / 2 - (best.lines.length - 1) * lh / 2;
  best.lines.forEach((ln, i) => ctx.fillText(ln, r.x + r.w / 2, top + i * lh));
}
const font = (n) => `700 ${n}px "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif`;
function wrap(ctx, text, maxW, size) {
  ctx.font = font(size);
  const lines = [];
  for (const para of text.split(/\n/)) {
    let line = "";
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      if (ctx.measureText(line + word).width <= maxW) { line += word; continue; }
      if (line.trim()) lines.push(line.trim());
      line = "";
      for (const ch of word.trim()) {
        if (ctx.measureText(line + ch).width > maxW && line) { lines.push(line); line = ""; }
        line += ch;
      }
    }
    if (line.trim()) lines.push(line.trim());
  }
  return lines.length ? lines : [""];
}

// ── 돌리기 ─────────────────────────────────────────────────
let running = false, stopReq = false;
async function run() {
  if (running) return;
  if (!S.apiKey.trim()) { $("setBox").open = true; $("apiKey").focus(); toast("먼저 제미니 API 키를 넣어 주세요."); return; }
  const todo = pages.filter((p) => p.status === "wait");
  if (!todo.length) { toast("번역할 페이지가 없음"); return; }
  running = true; stopReq = false; ctrl = new AbortController();
  keepAwake(true); paintRun();
  let waitSkips = 0, stopMsg = "";
  for (const p of todo) {
    if (stopReq) break;
    p.status = "run"; p.reason = ""; updateCard(p); progress();
    try {
      let bmp;
      try { bmp = await createImageBitmap(p.blob); } catch { throw new Fail("skip", "이미지를 열 수 없음 (깨졌거나 폰이 못 읽는 형식)"); }
      const all = [];
      const segs = segments(bmp.width, bmp.height);
      for (const [i, [a, b, ownA, ownB]] of segs.entries()) {
        const found = await detect(bmp, a, b, (m) => { p.reason = (segs.length > 1 ? `조각 ${i + 1}/${segs.length}: ` : "") + m; updateCard(p); });
        all.push(...found.filter((x) => { const cy = (x.box[1] + x.box[3]) / 2; return cy >= ownA && cy < ownB; }));
      }
      bmp.close?.();
      p.bubbles = all; p.reason = all.length ? "" : "읽을 글을 못 찾음";
      await render(p);
      p.status = "done"; waitSkips = 0;
    } catch (e) {
      if (e instanceof Fail && e.kind === "stop") { p.status = "wait"; p.reason = ""; updateCard(p); break; }
      if (e instanceof Fail && e.kind === "fatal") { p.status = "wait"; p.reason = ""; updateCard(p); stopMsg = e.message; break; }
      p.status = "skip"; p.reason = e.message || String(e);
      if (/한도 초과/.test(p.reason)) waitSkips++; else waitSkips = 0;
      if (waitSkips >= 3) { updateCard(p); stopMsg = "요청 한도에 연달아 걸려 멈춤. 잠시 뒤 '번역 시작'을 누르면 남은 것부터 이어서 함."; break; }
    }
    updateCard(p); progress();
  }
  running = false; ctrl = null; keepAwake(false); paintRun(); progress();
  if (stopMsg) { $("progText").textContent = stopMsg; toast(stopMsg, 6000); }
  else if (!stopReq) {
    const done = pages.filter((p) => p.status === "done").length, sk = pages.filter((p) => p.status === "skip").length;
    toast(`끝: ${done}장 완료${sk ? `, ${sk}장 건너뜀` : ""}`);
  }
}

// 번역 중 다른 화면을 봐도 크롬이 탭을 덜 멈추게: 들리지 않는 소리를 틀고, 화면 꺼짐을 막는다.
let audio = null, lock = null;
function keepAwake(on) {
  if (!on) { audio?.pause(); lock?.release().catch(() => {}); lock = null; document.title = "만화번역"; return; }
  if (!S.keepAlive) return;
  if (!audio) { audio = new Audio(URL.createObjectURL(silentWav())); audio.loop = true; }
  audio.play().catch(() => {});
  navigator.wakeLock?.request("screen").then((l) => (lock = l)).catch(() => {});
}
document.addEventListener("visibilitychange", () => {
  if (running && S.keepAlive && document.visibilityState === "visible" && !lock) navigator.wakeLock?.request("screen").then((l) => (lock = l)).catch(() => {});
});
function silentWav() {
  const n = 8000, buf = new DataView(new ArrayBuffer(44 + n * 2));
  const str = (o, s) => [...s].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); buf.setUint32(4, 36 + n * 2, true); str(8, "WAVEfmt "); buf.setUint32(16, 16, true);
  buf.setUint16(20, 1, true); buf.setUint16(22, 1, true); buf.setUint32(24, 8000, true); buf.setUint32(28, 16000, true);
  buf.setUint16(32, 2, true); buf.setUint16(34, 16, true); str(36, "data"); buf.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) buf.setInt16(44 + i * 2, i % 2 ? 1 : -1, true); // 0이 아닌 아주 작은 값: 완전 무음은 '소리 나는 탭'으로 안 칠 수 있다
  return new Blob([buf], { type: "audio/wav" });
}

// ── 화면 ───────────────────────────────────────────────────
const TAG = { wait: ["대기", ""], run: ["번역 중", "run"], done: ["완료", "done"], skip: ["건너뜀", "skip"] };
function cardHTML(p) {
  const [t, c] = TAG[p.status];
  const src = p.status === "done" && !p.showOrig ? p.outUrl : p.srcUrl;
  return `<article class="page" id="pg${p.id}">
    <header><span class="name">${esc(p.name)}</span><span class="tag ${c}">${t}</span></header>
    ${p.blob.size ? `<div class="view"><img src="${src}" alt="${esc(p.name)}" loading="lazy" decoding="async"></div>` : ""}
    ${p.reason ? `<p class="reason">${esc(p.reason)}</p>` : ""}
    ${p.status === "done" ? `<div class="tools">
      <button type="button" class="ghost" data-act="flip" data-id="${p.id}">${p.showOrig ? "번역 보기" : "원본 보기"}</button>
      <button type="button" data-act="png" data-id="${p.id}">PNG 저장</button>
      <button type="button" class="ghost" data-act="redo" data-id="${p.id}">다시 번역</button></div>
      ${p.bubbles.length ? `<details><summary>말풍선 ${p.bubbles.length}개 고치기</summary>${p.bubbles.map((b, i) => `<div class="bub">
        <div class="src">${esc(b.src)}</div>
        <textarea rows="2" data-id="${p.id}" data-i="${i}" aria-label="번역 ${i + 1}">${esc(b.ko)}</textarea>
        <label class="check"><input type="checkbox" data-hide="${i}" data-id="${p.id}" ${b.hide ? "checked" : ""}>숨김</label></div>`).join("")}</details>` : ""}` : ""}
  </article>`;
}
function paintPages() {
  $("pages").innerHTML = pages.map(cardHTML).join("");
  $("empty").hidden = pages.length > 0;
  $("runBox").hidden = pages.length === 0;
  progress();
}
function updateCard(p) {
  const el = $("pg" + p.id);
  if (el) el.outerHTML = cardHTML(p);
  paintSkips();
}
function progress() {
  const n = pages.length, done = pages.filter((p) => p.status === "done").length, skip = pages.filter((p) => p.status === "skip").length;
  const fin = done + skip;
  $("progBar").style.width = n ? (fin / n) * 100 + "%" : "0";
  $("count").textContent = n ? `${done}/${n}장` : "";
  if (running) {
    const cur = pages.findIndex((p) => p.status === "run") + 1;
    $("progText").textContent = `${cur}번째 페이지 번역 중 · 완료 ${done} · 건너뜀 ${skip} · 전체 ${n}`;
    document.title = `(${fin}/${n}) 번역 중`;
  } else {
    $("progText").textContent = n ? `완료 ${done} · 건너뜀 ${skip} · 남음 ${n - fin} · 전체 ${n}` : "";
    if (n && fin === n && done) document.title = "✅ 번역 완료";
  }
  $("saveZip").hidden = !done;
  $("saveZip").textContent = `번역된 ${done}장 ZIP으로 저장`;
  paintSkips();
}
function paintSkips() {
  const sk = pages.filter((p) => p.status === "skip");
  $("skipBox").hidden = !sk.length;
  $("skipList").innerHTML = sk.map((p) => `<li><b>${esc(p.name)}</b> — ${esc(p.reason)}</li>`).join("");
  $("retrySkip").textContent = `건너뛴 ${sk.length}개만 다시 하기`;
  $("retrySkip").disabled = running;
}
function paintRun() {
  $("start").hidden = running; $("stop").hidden = !running;
  $("clear").disabled = running;
  const left = pages.filter((p) => p.status === "wait").length;
  $("start").textContent = pages.some((p) => p.status !== "wait") && left ? `남은 ${left}장 이어서 번역` : "번역 시작";
}
function setSummary() { $("setSum").textContent = `· ${S.lang === "zh" ? "중국어" : "일본어"}→한국어 · ${model()}${S.apiKey.trim() ? "" : " · 키 없음"}`; }

function paintModels() {
  const list = [...new Set([...PRESETS, ...S.models, S.model])];
  $("model").innerHTML = list.map((m) => `<option ${m === S.model ? "selected" : ""}>${esc(m)}</option>`).join("");
}

// ── 묶기 ───────────────────────────────────────────────────
{
  $("apiKey").value = S.apiKey; $("modelCustom").value = S.modelCustom; $("extra").value = S.extra;
  for (const k of ["vertical", "sfx", "keepAlive"]) { $(k).checked = S[k]; $(k).addEventListener("change", (e) => { S[k] = e.target.checked; save(); }); }
  for (const k of ["apiKey", "modelCustom", "extra"]) $(k).addEventListener("input", (e) => { S[k] = e.target.value; save(); });
  $("model").addEventListener("change", (e) => { S.model = e.target.value; save(); });
  const paintLang = () => $("lang").querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.v === S.lang));
  $("lang").addEventListener("click", (e) => { const v = e.target.closest("button")?.dataset.v; if (v) { S.lang = v; save(); paintLang(); } });
  paintLang(); paintModels(); setSummary();
  if (!S.apiKey) $("setBox").open = true;

  $("loadModels").addEventListener("click", async (e) => {
    if (!S.apiKey.trim()) { toast("키를 먼저 넣어 주세요."); return; }
    e.target.disabled = true; e.target.textContent = "불러오는 중…";
    try {
      const res = await fetch(`${API}/models?pageSize=200`, { headers: { "x-goog-api-key": S.apiKey.trim() } });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error?.message || "HTTP " + res.status);
      S.models = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent") && /gemini/.test(m.name) && !/tts|embedding|image|audio|live/.test(m.name)).map((m) => m.name.replace(/^models\//, ""));
      save(); paintModels(); toast(`쓸 수 있는 모델 ${S.models.length}개를 넣음`);
    } catch (err) { toast("목록을 못 불러옴: " + err.message, 6000); }
    e.target.disabled = false; e.target.textContent = "목록 불러오기";
  });

  $("pickImg").addEventListener("change", (e) => {
    const fs = [...e.target.files].filter((f) => f.type.startsWith("image/") || IMG_EXT.test(f.name));
    fs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).forEach((f) => addPage(f.name, f));
    e.target.value = "";
    $("pickMsg").textContent = `${fs.length}장 넣음.`;
    paintPages(); paintRun();
  });
  $("pickZip").addEventListener("change", async (e) => {
    const files = [...e.target.files]; e.target.value = "";
    let got = 0; const bad = [];
    for (const f of files) {
      $("pickMsg").textContent = `${f.name} 푸는 중…`;
      const zip = f.name.replace(/\.(zip|cbz)$/i, "");
      try {
        for (const it of await readZip(f)) {
          const nm = (files.length > 1 ? zip + "/" : "") + it.name;
          if (it.err) { addPage(nm, new Blob()); const p = pages[pages.length - 1]; p.status = "skip"; p.reason = it.err; }
          else { addPage(nm, it.blob, zip); got++; }
        }
      } catch (err) { bad.push(`${f.name}: ${err.message}`); }
    }
    $("pickMsg").textContent = `이미지 ${got}장 넣음.` + (bad.length ? ` 못 연 ZIP — ${bad.join(" / ")}` : "");
    paintPages(); paintRun();
  });

  $("start").addEventListener("click", run);
  $("stop").addEventListener("click", () => { stopReq = true; ctrl?.abort(); toast("멈추는 중…"); });
  $("retrySkip").addEventListener("click", () => { pages.filter((p) => p.status === "skip" && p.blob.size).forEach((p) => { p.status = "wait"; p.reason = ""; }); paintPages(); run(); });
  $("clear").addEventListener("click", (e) => {
    if (e.target.dataset.sure !== "1") { e.target.dataset.sure = "1"; e.target.textContent = "한 번 더 누르면 비움"; setTimeout(() => { e.target.dataset.sure = ""; e.target.textContent = "목록 비우기"; }, 3000); return; }
    pages.forEach((p) => { URL.revokeObjectURL(p.srcUrl); if (p.outUrl) URL.revokeObjectURL(p.outUrl); });
    pages.length = 0; e.target.dataset.sure = ""; e.target.textContent = "목록 비우기"; document.title = "만화번역";
    paintPages(); paintRun();
  });
  $("saveZip").addEventListener("click", async (e) => {
    const done = pages.filter((p) => p.status === "done");
    e.target.disabled = true; e.target.textContent = "ZIP 만드는 중…";
    try {
      const used = new Set(), files = [];
      for (const p of done) {
        let nm = p.name.replace(/\.[^./]+$/, "") + "_ko.png";
        for (let i = 2; used.has(nm); i++) nm = p.name.replace(/\.[^./]+$/, "") + `_ko(${i}).png`;
        used.add(nm); files.push({ name: nm, data: new Uint8Array(await p.out.arrayBuffer()) });
      }
      const zips = [...new Set(done.map((p) => p.zip))];
      const fb = `manga_ko_${new Date().toLocaleDateString("sv")}.zip`;
      const name = zips.length === 1 && zips[0] ? safeName(zips[0] + "_ko.zip", fb) : fb;
      download(makeZip(files), name);
    } catch (err) { toast("ZIP을 만들지 못함: " + err.message, 6000); }
    e.target.disabled = false; progress();
  });

  $("pages").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-act]"); if (!b) return;
    const p = pages.find((x) => x.id === +b.dataset.id); if (!p) return;
    if (b.dataset.act === "flip") { p.showOrig = !p.showOrig; updateCard(p); }
    if (b.dataset.act === "png") download(p.out, safeName(p.name.split("/").pop().replace(/\.[^.]+$/, "") + "_ko.png", `page${pages.indexOf(p) + 1}_ko.png`));
    if (b.dataset.act === "redo") { if (running) { toast("지금 도는 번역이 끝난 뒤에 눌러 주세요."); return; } p.status = "wait"; p.reason = ""; updateCard(p); paintRun(); run(); }
  });
  const timers = {};
  const rerender = (p) => { clearTimeout(timers[p.id]); timers[p.id] = setTimeout(async () => {
    try { await render(p); const img = $("pg" + p.id)?.querySelector("img"); if (img && !p.showOrig) img.src = p.outUrl; }
    catch (err) { toast(err.message); }
  }, 500); };
  $("pages").addEventListener("input", (e) => {
    const t = e.target, p = pages.find((x) => x.id === +t.dataset.id); if (!p) return;
    if (t.tagName === "TEXTAREA") { p.bubbles[+t.dataset.i].ko = t.value; rerender(p); }
  });
  $("pages").addEventListener("change", (e) => {
    const t = e.target, p = pages.find((x) => x.id === +t.dataset.id); if (!p || t.dataset.hide == null) return;
    p.bubbles[+t.dataset.hide].hide = t.checked; rerender(p);
  });
  addEventListener("beforeunload", (e) => { if (running || pages.some((p) => p.status === "done")) e.preventDefault(); });
  paintPages(); paintRun();
}
// 시험한 크로미움은 영문이 아닌 파일 이름을 받으면 이름을 'download'로 바꿔 버렸다(확장자도 사라짐).
// 그래서 받는 파일 이름은 영문·숫자로만 짓는다. ZIP 안의 파일 이름은 원래 이름 그대로 둔다.
function safeName(name, fallback) { return /^[\x20-\x7e]+$/.test(name) ? name : fallback; }
function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
// 시험용: 화면 검사 도구가 그리기만 따로 돌려 볼 수 있게
window.__mt = { pages, render, readZip, makeZip, segments, updateCard, paintPages };
