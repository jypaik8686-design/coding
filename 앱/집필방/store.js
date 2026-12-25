// 집필방 v3 — 저장. IndexedDB 'jipilbang'/'kv'의 'lib3' 칸에 둔다.
// 옛 집필방이 쓰던 'lib' 칸, localStorage 'jipilbang.lib.v2'·'jipilbang.v1'은 읽기만 하고 지우지 않는다(옛판.html이 그대로 읽을 수 있게).
import { libFromOld, fixBook, newBook, uid, cleanKey } from "./core.js";

const KEY = "lib3", LS_FALLBACK = "jipilbang.lib.v3", LS_PREFS = "jipilbang.prefs.v3";
let db = null;

function open() {
  return new Promise((res) => {
    if (!globalThis.indexedDB) return res(null);
    let rq;
    try { rq = indexedDB.open("jipilbang", 1); } catch { return res(null); }
    rq.onupgradeneeded = () => rq.result.createObjectStore("kv");
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => res(null);
    rq.onblocked = () => res(null);
  });
}
function get(k) {
  return new Promise((res) => {
    if (!db) return res(null);
    try { const rq = db.transaction("kv", "readonly").objectStore("kv").get(k); rq.onsuccess = () => res(rq.result || null); rq.onerror = () => res(null); }
    catch { res(null); }
  });
}
function put(k, v) {
  return new Promise((res, rej) => {
    if (!db) { try { localStorage.setItem(LS_FALLBACK, JSON.stringify(v)); res(); } catch (e) { rej(e); } return; }
    try {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(v, k);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error("abort"));
    } catch (e) { rej(e); }
  });
}
const lsJSON = (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };

export const DEFAULT_PREFS = {
  v: 3, key: "", credit: false, ckey: "", orKey: "", orModels: [], save: false, model: "gemini-4-carbon", helper: "gemini-3.8-flash",
  think: "auto", temp: 0.9, maxTok: 32768, sf: ["OFF", "OFF", "OFF", "OFF"],
  send: "all", keep: 3, tail: 60000, auto: true, takes: 1, thought: false, suggest: true,
  planModel: "", mind: "off", mindEdits: {}, myMinds: [], target: 0, font: 18, night: false, theme: "", lh: 1.8, gap: 0.9, face: "serif", newest: false,
};
/** 옛 설정(v2, 또는 v1 안에 들어 있던 prefs) → 새 설정 */
export function prefsFromOld(p) {
  const o = { ...DEFAULT_PREFS, mindEdits: {}, myMinds: [] };
  if (!p) return o;
  if (p.save && p.key) { o.key = p.key; o.save = true; }
  let m = p.model; if (m === "gemini-4-argon" && p.v !== 2) m = "gemini-4-carbon";
  if (m) o.model = m;
  if (p.sm) o.helper = p.sm;
  if (p.mt && !(p.v !== 2 && String(p.mt) === "8192")) o.maxTok = +p.mt || o.maxTok;
  if (p.tp) o.temp = +p.tp || o.temp;
  if (p.tgt) o.target = +p.tgt || 0;
  if (["all", "recap", "tail"].includes(p.send)) o.send = p.send;
  if (p.tail) o.tail = +p.tail || o.tail;
  if (p.keep) o.keep = +p.keep || o.keep;
  if (["auto", "low", "high"].includes(p.think)) o.think = p.think;
  if (p.auto !== undefined) o.auto = !!p.auto;
  if (p.bsug !== undefined) o.suggest = !!p.bsug;
  if (p.thought !== undefined) o.thought = !!p.thought;
  if (Array.isArray(p.sf) && p.sf.length === 4) o.sf = p.sf.slice();
  if (p.mindEdits && typeof p.mindEdits === "object") o.mindEdits = p.mindEdits;
  if (Array.isArray(p.myMinds)) o.myMinds = p.myMinds.filter((x) => x && x.id);
  if (p.mind) o.mind = p.mind;
  o.font = p.font || 18; o.night = !!p.night;
  return o;
}
export function loadPrefs() {
  const p3 = lsJSON(LS_PREFS);
  if (p3 && p3.v === 3) { const o = { ...DEFAULT_PREFS, ...p3 }; o.key = cleanKey(o.key); o.ckey = cleanKey(o.ckey); o.orKey = cleanKey(o.orKey); return o; }
  const p2 = lsJSON("jipilbang.prefs.v2") || ((lsJSON("jipilbang.v1") || {}).prefs);
  return prefsFromOld(p2);
}
export function savePrefs(p) {
  const out = { ...p }; if (!out.save) { out.key = ""; out.ckey = ""; out.orKey = ""; }
  try { localStorage.setItem(LS_PREFS, JSON.stringify(out)); } catch {}
}

/** 서재를 읽는다. 돌려주는 것: {lib, from:'v3'|'v2'|'v1'|'new', idb:bool} */
export async function loadLib() {
  db = await open();
  let saved = await get(KEY);
  if (!saved && !db) saved = lsJSON(LS_FALLBACK);
  if (saved && saved.v === 3 && Array.isArray(saved.books)) {
    saved.books.forEach(fixBook); saved.styles = Array.isArray(saved.styles) ? saved.styles : [];
    return { lib: saved, from: "v3", idb: !!db };
  }
  let old = await get("lib");
  if (!old && !db) old = lsJSON("jipilbang.lib.v2");
  if (old && Array.isArray(old.books) && old.books.length) return { lib: libFromOld(old), from: "v2", idb: !!db };
  const v1 = lsJSON("jipilbang.v1");
  if (v1 && v1.texts) return { lib: libFromOld(v1), from: "v1", idb: !!db };
  return { lib: { v: 3, books: [], cur: null, styles: [] }, from: "new", idb: !!db };
}

// 저장은 0.4초 모아서 한 번. 실패하면 onState(false, 까닭)
let timer = null, busy = false, again = false, current = null, onState = () => {};
export function onSaveState(fn) { onState = fn; }
export function saveLib(lib) {
  current = lib; onState("saving");
  clearTimeout(timer); timer = setTimeout(flush, 400);
}
export async function flush() {
  clearTimeout(timer); timer = null;
  if (!current) return;
  if (busy) { again = true; return; }
  busy = true;
  try { await put(KEY, JSON.parse(JSON.stringify(current))); onState("saved"); }
  catch (e) { onState("failed", (e && e.name) || String(e)); }
  busy = false;
  if (again) { again = false; flush(); }
}
export const pending = () => !!timer;

/** 백업 파일 읽기: v3 내보내기 / 옛 서재 내보내기(v2) / 옛 한 권 백업({texts}) */
export function readBackup(d, fileName = "가져온 책") {
  if (d && d.kind === "jipilbang-lib" && d.v === 3 && d.lib && Array.isArray(d.lib.books)) return { books: d.lib.books.map(fixBook), styles: d.lib.styles || [], prefs: d.prefs || null };
  if (d && d.kind === "jipilbang-lib" && d.lib && Array.isArray(d.lib.books)) { const l = libFromOld(d.lib); return { books: l.books, styles: l.styles, prefs: d.prefs ? prefsFromOld(d.prefs) : null }; }
  if (d && d.texts) { const l = libFromOld(d); if (!l.books[0].title || l.books[0].title === "내 책") l.books[0].title = fileName.replace(/\.json$/i, ""); return { books: l.books, styles: [], prefs: null }; }
  throw new Error("집필방 백업 파일이 아니에요");
}
/** 가져온 책을 서재에 더한다(같은 id면 새 id로) */
export function addBooks(lib, got) {
  const ids = new Set(lib.books.map((b) => b.id));
  got.books.forEach((b) => { if (ids.has(b.id)) { b.id = uid(); b.title += " (가져옴)"; } lib.books.push(b); });
  const sids = new Set(lib.styles.map((s) => s.id));
  (got.styles || []).forEach((s) => { if (!sids.has(s.id)) lib.styles.push(s); });
  return got.books.length;
}
export function exportLib(lib, prefs) {
  const p = { ...prefs }; if (!p.save) { p.key = ""; p.ckey = ""; p.orKey = ""; }
  return JSON.stringify({ kind: "jipilbang-lib", v: 3, at: new Date().toISOString(), lib, prefs: p });
}
/** 옛 집필방 자료를 다시 읽는다(앱 설정의 "다시 가져오기") */
export async function reloadOld() {
  if (!db) db = await open();
  let old = await get("lib");
  if (!old && !db) old = lsJSON("jipilbang.lib.v2");
  if (old && Array.isArray(old.books) && old.books.length) return libFromOld(old);
  const v1 = lsJSON("jipilbang.v1");
  return v1 && v1.texts ? libFromOld(v1) : null;
}
export { newBook };
