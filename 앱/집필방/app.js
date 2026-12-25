// 집필방 v3 — 화면. 서재 → (새 책 상담) → 화 목록 → 화 화면(본문 + AI 칸). 계산은 core.js·plan.js, AI는 ai.js(제미니·오픈라우터 갈림길), 저장은 store.js.
import * as C from "./core.js";
import * as G from "./ai.js";
import * as S from "./store.js";
import * as P from "./plan.js";
import { SKELETON, EDITOR_SKELETON, BUILTIN_STYLES, MINDS, CARD_KINDS } from "./presets.js";

const { esc, fmt } = C;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const view = $("#view");

let lib = null, prefs = null, B = null, route = { name: "lib" };
let running = null;          // {ctl, chId, kind}
let openBody = null;         // 화 화면을 열 때 본문(떠날 때 판 기록용)
const today = () => new Date().toISOString().slice(0, 10);
/** 언제: 방금·3분 전·오늘 14:20·어제·12/3 */
const ago = (t) => {
  const m = Math.floor((Date.now() - t) / 60000), d = new Date(t), hh = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
  if (m < 1) return "방금"; if (m < 60) return m + "분 전"; if (days < 1) return "오늘 " + hh; if (days === 1) return "어제 " + hh; if (days < 7) return days + "일 전";
  return (d.getFullYear() === new Date().getFullYear() ? "" : d.getFullYear() + "/") + `${d.getMonth() + 1}/${d.getDate()}`;
};
/* 읽던 곳·쓰던 곳. 책 자료와 따로 둔다(자리만 바뀌었는데 책을 고친 것으로 치지 않게) */
const LS_POS = "jipilbang.pos.v3";
let posAll = {}; try { posAll = JSON.parse(localStorage.getItem(LS_POS)) || {}; } catch {}
const posOf = (id) => posAll[id] || {};
function setPos(id, v) { posAll[id] = { ...posAll[id], ...v }; try { localStorage.setItem(LS_POS, JSON.stringify(posAll)); } catch {} }
const hm = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

// ── 작은 도구 ─────────────────────────────────────────────
let toastT = null;
/** act = {label, run}: 알림에 단추를 단다 */
function toast(msg, ms = 2600, act = null) { const t = $("#toast"); t.textContent = msg; if (act) { ms = Math.max(ms, 6000); const b = document.createElement("button"); b.textContent = act.label; b.onclick = () => { t.hidden = true; act.run(); }; t.append(b); } t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms); }
function save() { if (B) B.updated = Date.now(); S.saveLib(lib); }
/** 지운 것을 알림에서 바로 되살린다. back = 제자리에 다시 넣는 일 */
function undoToast(msg, back) {
  toast(msg, 10000, { label: "되돌리기", run: () => { back(); S.saveLib(lib); if (route.name === "lib" || route.name === "chs") render(); toast("되살렸어요"); } });
}
function dropChapter(bk, ch) {
  const at = bk.chapters.indexOf(ch), d = bk.drafts[ch.id], rc = bk.recaps[ch.id]; if (at < 0) return;
  bk.chapters = bk.chapters.filter((c) => c !== ch); delete bk.drafts[ch.id]; delete bk.recaps[ch.id]; save();
  undoToast(`「${ch.title || "제목 없음"}」를 지웠어요`, () => {
    if (bk.chapters.includes(ch)) return;
    bk.chapters.splice(Math.min(at, bk.chapters.length), 0, ch); if (d) bk.drafts[ch.id] = d; if (rc) bk.recaps[ch.id] = rc; bk.updated = Date.now();
  });
}
function savePrefs() { S.savePrefs(prefs); }
function download(name, data, type = "text/plain;charset=utf-8") {
  const blob = data instanceof Uint8Array ? new Blob([data], { type }) : new Blob([data], { type });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const findBook = (id) => lib.books.find((b) => b.id === id);
const findCh = (id) => B && B.chapters.find((c) => c.id === id);
const styles = () => [...BUILTIN_STYLES, ...lib.styles];
const styleOf = (id) => styles().find((s) => s.id === id) || null;
const mindList = () => [...Object.entries(MINDS).map(([id, m]) => ({ id, name: m.name, rules: prefs.mindEdits[id] ?? m.rules })), ...prefs.myMinds];
const mindOf = (id) => mindList().find((m) => m.id === id) || null;
const draftOf = (ch) => (B.drafts[ch.id] ||= { order: "", outline: "", takes: [], on: [], off: [] });
const bookChars = (b) => b.chapters.reduce((n, c) => n + c.body.length, 0);
const cfg = (over = {}) => ({ key: G.keyOf(prefs), credit: !!prefs.credit, orKey: prefs.orKey, temp: +prefs.temp, maxTok: +prefs.maxTok, think: prefs.think, thought: !!prefs.thought, sf: prefs.sf, ...over });
const needKey = (model = prefs.model) => { if (G.hasKey(model, prefs)) return false; toast(`앱 설정에서 ${G.provider(model)} 키를 먼저 넣어 주세요`, 6000, { label: "설정 열기", run: () => go("#/set") }); return true; };

// ── 시트(아래에서 올라오는 상자) ───────────────────────────
const sheet = $("#sheet");
function openSheet(html, bind) {
  // 시트마다 새 칸을 만든다(앞 시트의 단추 처리기가 남지 않게)
  const fresh = document.createElement("div"); fresh.className = "in"; fresh.id = "sheet-in";
  $("#sheet-in").replaceWith(fresh);
  fresh.innerHTML = html;
  sheet.classList.remove("peek");
  if (!sheet.open) sheet.showModal();
  bind && bind($("#sheet-in"));
  const f = $("#sheet-in [autofocus]"); f && f.focus();
}
function closeSheet() { if (sheet.open) sheet.close(); }
/** 닫힘 알림은 한 박자 늦게 온다. 메뉴에서 바로 다음 시트를 열면 앞 시트의 알림이 오므로, 열려 있으면 못 들은 척한다 */
function onSheetClosed(fn) { const h = () => { if (sheet.open) return; sheet.removeEventListener("close", h); fn(); }; sheet.addEventListener("close", h); }
sheet.addEventListener("click", (e) => { if (e.target === sheet) closeSheet(); });
function confirmSheet(title, text, okLabel, danger = false) {
  return new Promise((res) => {
    openSheet(`<h2 id="sheet-h">${esc(title)}</h2>${text ? `<p class="hint">${esc(text)}</p>` : ""}<div class="foot"><button class="btn" data-x="no">그만두기</button><button class="btn ${danger ? "danger" : "primary"}" data-x="ok">${esc(okLabel)}</button></div>`, (r) => {
      r.addEventListener("click", (e) => { const x = e.target.closest("[data-x]"); if (!x) return; closeSheet(); res(x.dataset.x === "ok"); });
    });
    onSheetClosed(() => res(false));
  });
}
function promptSheet(title, value = "", okLabel = "확인", multiline = false) {
  return new Promise((res) => {
    const field = multiline ? `<textarea id="ps" rows="8" autofocus>${esc(value)}</textarea>` : `<input type="text" id="ps" value="${esc(value)}" autofocus>`;
    openSheet(`<h2 id="sheet-h">${esc(title)}</h2><div style="margin-top:12px">${field}</div><div class="foot"><button class="btn" data-x="no">그만두기</button><button class="btn primary" data-x="ok">${esc(okLabel)}</button></div>`, (r) => {
      r.addEventListener("click", (e) => { const x = e.target.closest("[data-x]"); if (!x) return; const v = $("#ps", r).value; closeSheet(); res(x.dataset.x === "ok" ? v : null); });
    });
    onSheetClosed(() => res(null));
  });
}
function menuSheet(title, items) {
  openSheet(`<h2 id="sheet-h">${esc(title)}</h2><div class="menu" style="margin-top:8px">${items.map((it, i) => `<button class="btn ${it.danger ? "danger" : ""}" data-i="${i}">${esc(it.label)}</button>`).join("")}</div>`, (r) => {
    r.addEventListener("click", (e) => { const x = e.target.closest("[data-i]"); if (!x) return; closeSheet(); items[+x.dataset.i].run(); });
  });
}

// ── 저장 상태 ─────────────────────────────────────────────
S.onSaveState((st, why) => {
  const el = $("#save");
  el.classList.toggle("bad", st === "failed");
  el.textContent = st === "saving" ? "저장 중" : st === "saved" ? "저장됨" : "저장 못 함";
  if (st === "failed") toast("저장하지 못했어요. 앱 설정 → 서재 내보내기로 백업해 주세요 (" + why + ")", 6000);
});
addEventListener("pagehide", () => { leaveChapter(); S.flush(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") S.flush(); });

// ── 길(주소) ──────────────────────────────────────────────
function parse() {
  const p = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  if (p[0] === "set") return { name: "set" };
  if (p[0] === "new") return { name: "new" };
  if (p[0] === "b" && p[1]) {
    if (p[2] === "c" && p[3]) return { name: "ch", book: p[1], ch: p[3] };
    if (p[2] === "r" && p[3]) return { name: "read", book: p[1], ch: p[3] };
    if (p[2] === "cards") return { name: "cards", book: p[1] };
    if (p[2] === "book") return { name: "book", book: p[1] };
    if (p[2] === "check") return { name: "check", book: p[1] };
    return { name: "chs", book: p[1] };
  }
  return { name: "lib" };
}
const go = (h) => { location.hash = h; };
let lastY = 0;
addEventListener("scroll", () => { if (parse().name === "ch") lastY = scrollY; }, { passive: true });
function leaveChapter() {
  if (route.name !== "ch" || !B || openBody === null) return;
  const ch = findCh(route.ch);
  if (ch && ch.body !== openBody && openBody.trim()) {
    if (!ch.vers[0] || ch.vers[0].body !== openBody) { ch.vers.unshift({ at: Date.now(), label: "손으로 고치기 전", body: openBody }); ch.vers.length = Math.min(ch.vers.length, C.VER_MAX); }
    C.pruneVersions(B); save();
  }
  openBody = null;
}
function render() {
  if (route.name === "ch") setPos(route.ch, { y: lastY });
  leaveChapter();
  closeSheet();
  if (watcher) { const w = watcher; watcher = null; w.destroy(); }
  const from = route.name; route = parse();
  if (route.name === "set") { if (from !== "set") setBack = from === "new" ? "#/new" : ""; }
  if (route.book) {
    B = findBook(route.book);
    if (!B) { toast("그 책을 찾지 못했어요"); return go("#/"); }
    if (lib.cur !== B.id) { lib.cur = B.id; save(); }
  } else B = null;
  applyLook();
  document.body.classList.remove("bar-off", "ai-open", "typing");
  const paper = route.name === "ch" || route.name === "read";
  document.body.classList.toggle("in-ch", route.name === "ch");
  $("#chbar").hidden = route.name !== "ch"; $("#rprog").hidden = route.name !== "read"; $("#type").hidden = !paper; $("#gear").hidden = paper;
  const tabs = ["chs", "cards", "book", "check"].includes(route.name);
  $("#tabs").hidden = !tabs; document.body.classList.toggle("no-tabs", !tabs);
  if (tabs) $("#tabs").innerHTML = [["chs", "화", ""], ["cards", "설정 카드", "/cards"], ["book", "책 설정", "/book"]]
    .map(([n, l, s]) => `<a href="#/b/${B.id}${s}" ${route.name === n || (n === "chs" && route.name === "check") ? 'aria-current="page"' : ""}>${l}</a>`).join("");
  $("#more").hidden = true; $("#more").onclick = null;
  ({ lib: vLib, new: vNew, set: vSet, chs: vChapters, ch: vChapter, read: vRead, cards: vCards, book: vBook, check: vCheck })[route.name]();
  view.focus({ preventScroll: true });
  if (route.name !== "ch" && !(route.name === "new" && planPane === "talk" && lib.plan.msgs.length)) scrollTo(0, 0);
}
function bar(title, back) {
  $("#title").textContent = title;
  const b = $("#back"); b.hidden = !back; if (back) b.href = back;
}
function more(items) { const m = $("#more"); m.hidden = false; m.onclick = () => menuSheet("더 보기", items()); }
addEventListener("hashchange", render);
$("#type").onclick = () => typeSheet();

// ── 서재 ──────────────────────────────────────────────────
function vLib() {
  bar("집필방", null);
  const books = [...lib.books].sort((a, b) => b.updated - a.updated);
  view.innerHTML = `
    <div class="head"><h2 class="grow">서재</h2><a class="btn primary" href="#/new">+ 새 책</a></div>
    ${lib.plan && P.hasWork(P.fixPlan(lib.plan)) ? `<a class="btn pl-res" href="#/new"><small>만들던 새 책 이어서</small><span class="cut">${esc(lib.plan.title || "이름 아직 없음")}</span></a>` : ""}
    ${books.length ? `<ul class="list">${books.map((b) => `<li>
      <a class="item" href="#/b/${b.id}"><b>${esc(b.title)}</b><small>${b.chapters.length}화 · ${fmt(bookChars(b))}자 · ${ago(b.updated)}</small></a>
      <button class="icon" data-bk="${b.id}" aria-label="${esc(b.title)} 더 보기">⋯</button></li>`).join("")}</ul>`
      : `<p class="empty">아직 책이 없어요.<br>새 책을 만들거나, 앱 설정에서 백업을 가져오세요.</p>`}
    ${G.keyOf(prefs) || prefs.orKey ? "" : `<p class="hint" style="margin-top:20px">AI로 쓰려면 <a href="#/set">앱 설정</a>에 Gemini 키나 오픈라우터 키를 넣어 주세요.</p>`}`;
  $$("[data-bk]").forEach((x) => x.onclick = () => bookMenu(findBook(x.dataset.bk)));
}
function bookMenu(b) {
  menuSheet(b.title, [
    { label: "이름 바꾸기", run: async () => { const t = await promptSheet("책 이름", b.title, "바꾸기"); if (t && t.trim()) { b.title = t.trim(); save(); render(); } } },
    { label: "복사본 만들기", run: () => { const c = C.fixBook(JSON.parse(JSON.stringify(b))); c.id = C.uid(); c.title += " 복사본"; c.chapters.forEach((x) => (x.id = C.uid())); c.recaps = {}; c.drafts = {}; lib.books.push(c); save(); render(); toast("복사본을 만들었어요"); } },
    { label: "원고 .txt로 받기", run: () => download(C.safeName(b.title) + ".txt", C.bookText(b)) },
    { label: "이 책 지우기", danger: true, run: async () => {
      if (!(await confirmSheet(`「${b.title}」를 지울까요?`, `${b.chapters.length}화가 모두 사라져요. 지운 뒤 10초 동안만 알림에서 되돌릴 수 있어요. 먼저 서재를 내보내 두면 안전해요.`, "지우기", true))) return;
      const at = lib.books.indexOf(b);
      lib.books = lib.books.filter((x) => x !== b); if (lib.cur === b.id) lib.cur = null; save(); render();
      undoToast(`「${b.title}」를 지웠어요`, () => { if (!lib.books.includes(b)) lib.books.splice(Math.min(at, lib.books.length), 0, b); });
    } },
  ]);
}

// ── 새 책 (AI와 상담하며 설정 칸 채우기) ─────────────────────
// 만들던 책은 lib.plan에 둔다(화면을 떠나거나 앱을 닫아도 남는다). 계산은 plan.js
let planCtl = null, planErr = "", planPane = "";
const planModel = () => (prefs.planModel && G.modelList().some((m) => m.id === prefs.planModel) ? prefs.planModel : prefs.model);
const planOn = () => route.name === "new";
const AUTO_SAY = "알아서 정해 줘";
const FILL_SAY = "지금까지 정한 것에 맞게 빈칸을 네가 알아서 모두 채워 줘. 인물 카드도 만들어 줘.";
function vNew() {
  bar("새 책", "#/");
  const p = (lib.plan = P.fixPlan(lib.plan || P.newPlan(prefs.target)));
  if (!planPane) planPane = G.hasKey(planModel(), prefs) ? "talk" : "set";
  view.innerHTML = `
    <div class="pl-top"><input type="text" id="pl-t" value="${esc(p.title)}" placeholder="책 이름 (나중에 정해도 돼요)" aria-label="책 이름"><button class="btn primary" id="pl-ok">책 만들기</button></div>
    <div class="seg pl-seg" role="group" aria-label="보기"><button data-p="talk">AI와 상담</button><button data-p="set"></button></div>
    <div id="pl-pane"></div>
    <div class="pl-bar" id="pl-bar"><textarea id="pl-in" rows="1" placeholder="떠오른 것을 말하거나, 적어 둔 메모를 붙여 넣으세요" aria-label="AI에게 할 말">${esc(p.text)}</textarea><button class="btn primary" id="pl-go"></button></div>`;
  $("#pl-t").oninput = (e) => { P.userSet(p, "title", e.target.value); save(); planCount(); };
  $("#pl-ok").onclick = makePlanBook;
  $$("[data-p]").forEach((b) => b.onclick = () => { planPane = b.dataset.p; paintPlan(); if (planPane === "talk") planSee(); else scrollTo(0, 0); });
  const box = $("#pl-in");
  box.oninput = () => { p.text = box.value; save(); };
  box.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); $("#pl-go").click(); } };
  $("#pl-go").onclick = () => { if (planCtl) return planCtl.abort(); planSay(box.value, true); };
  more(() => [
    { label: `상담 모델 바꾸기 (지금 ${G.modelName(planModel())})`, run: () => menuSheet("상담 모델", G.modelList().map((m) => ({ label: m.name + (m.id === planModel() ? " ✓" : ""), run: () => { prefs.planModel = m.id; savePrefs(); toast(m.name + "(으)로 상담해요"); } }))) },
    { label: "처음부터 다시", danger: true, run: async () => {
      if (P.hasWork(lib.plan) && !(await confirmSheet("처음부터 다시 할까요?", "상담한 말과 적은 칸을 비워요. 10초 동안 알림에서 되돌릴 수 있어요.", "비우기", true))) return;
      if (planCtl) planCtl.abort();
      const old = lib.plan; lib.plan = null; planErr = ""; save(); render();
      toast("비웠어요", 10000, { label: "되돌리기", run: () => { lib.plan = old; save(); if (planOn()) render(); } });
    } },
  ]);
  paintPlan(); if (planPane === "talk" && p.msgs.length) planSee();
}
function planCount() { const n = P.filled(lib.plan), b = $('[data-p="set"]'); if (b) b.textContent = n ? `설정 칸 (${n}개 적음)` : "설정 칸"; }
function paintPlan() {
  if (!planOn()) return;
  const p = lib.plan, pane = $("#pl-pane"), talk = planPane === "talk";
  planCount();
  $$("[data-p]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.p === planPane));
  $("#pl-bar").hidden = !talk; $("#pl-go").textContent = planCtl ? "멈추기" : "보내기"; $("#pl-go").classList.toggle("primary", !planCtl);
  if (document.activeElement !== $("#pl-t")) $("#pl-t").value = p.title;
  // 칸에 글을 치는 중이면 다 치고 나올 때 다시 그린다
  const act = document.activeElement;
  if (act && pane.contains(act) && act.matches("textarea, input, select")) { act.addEventListener("blur", () => setTimeout(paintPlan, 200), { once: true }); return; }
  if (talk) paintTalk(p, pane); else paintPlanSet(p, pane);
}
/** 마지막에 온 말의 첫 줄이 보이게 굴린다 */
function planSee() { const l = $$(".msg").pop(); if (l) scrollTo(0, Math.max(0, l.getBoundingClientRect().top + scrollY - barH() - 12)); }

const planVal = (k, v) => (k === "style" ? (styleOf(v) || { name: "안 씀" }).name : k === "target" ? (v ? fmt(v) + "자" : "안 정함") : v || "(빈칸)");
const cardVal = (c) => (c ? c.text + (c.alias ? ` (다른 이름: ${c.alias})` : "") : "(없음)");
function changeHTML(ch, i, j) {
  const card = ch.k === "card", c = ch.to || ch.from;
  const name = card ? `${c.kind} · ${c.name}${ch.to ? (ch.from && ch.from.name !== ch.to.name ? ` (전 이름 ${ch.from.name})` : "") : " 카드 빼기"}` : P.FIELDS[ch.k];
  const val = (v) => (card ? cardVal(v) : planVal(ch.k, v));
  const body = ch.st === "ask"
    ? `<small>지금: ${esc(val(ch.from))}</small>${ch.to ? `<small class="to">바꿀 글: ${esc(val(ch.to))}</small>` : ""}`
    : ch.to ? `<small>${esc(val(ch.to))}</small>` : "";
  const label = ch.st === "done" ? "되돌리기" : ch.st === "ask" ? (ch.to ? "바꾸기" : "빼기") : "다시 적기";
  return `<li class="${ch.st}"><div class="grow"><b>${esc(name)}</b>${ch.st === "off" ? ' <span class="badge">되돌림</span>' : ""}${body}</div><button class="btn small" data-ch="${i}.${j}" aria-label="${esc(name)} ${label}">${label}</button></li>`;
}
function paintTalk(p, pane) {
  const key = G.hasKey(planModel(), prefs), lastI = p.msgs.length - 1, last = p.msgs[lastI];
  const starts = ["서로 다른 아이디어 세 개만 던져 줘", "장르부터 하나씩 물어봐 줘", ...(P.filled(p) > (p.target && p.by.target === "user" ? 1 : 0) ? [FILL_SAY] : [])];
  const chips = planCtl || !key ? [] : !last ? starts : last.role === "ai" ? (last.choices.length ? [...last.choices, AUTO_SAY] : P.filled(p) ? [FILL_SAY] : []) : [];
  pane.innerHTML = `
    ${key ? "" : `<div class="banner"><span class="grow">상담하려면 ${esc(G.provider(planModel()))} 키가 필요해요.</span><a class="btn small" href="#/set">키 넣기</a></div>`}
    ${p.msgs.length ? "" : `<p class="pl-hi">어떤 이야기를 쓰고 싶으세요?<br>한 줄만 말해도 되고, 적어 둔 메모를 통째로 붙여 넣어도 돼요. 정해진 것은 제가 설정 칸에 적을게요.</p>`}
    ${p.msgs.map((m, i) => `<div class="msg ${m.role === "user" ? "user" : "bot"}"><div class="say">${esc(m.text)}</div>${m.changes && m.changes.length ? `
      <ul class="chg" aria-label="설정 칸에 적은 것">${m.changes.map((ch, j) => changeHTML(ch, i, j)).join("")}</ul>` : ""}</div>`).join("")}
    ${planCtl ? `<p class="prog" role="status">생각하는 중… (${esc(G.modelName(planModel()))})</p>` : ""}
    ${!planCtl && last && last.role === "user" ? `<div class="banner"><span class="grow">${esc(planErr || "답을 못 받았어요.")}</span><button class="btn small" id="pl-re">다시 받기</button></div>` : ""}
    ${chips.length ? `<div class="chips pl-chips">${chips.map((c, i) => `<button class="chip" data-say="${i}">${esc(c === FILL_SAY ? "빈칸을 알아서 채워 줘" : c)}</button>`).join("")}</div>` : ""}`;
  $$("[data-say]", pane).forEach((b) => b.onclick = () => planSay(chips[+b.dataset.say]));
  if ($("#pl-re")) $("#pl-re").onclick = () => planAsk();
  $$("[data-ch]", pane).forEach((b) => b.onclick = () => {
    const [i, j] = b.dataset.ch.split(".").map(Number);
    if (!P.toggleChange(p, p.msgs[i].changes[j])) return toast("그 뒤에 고친 칸이라 그대로 뒀어요. 설정 칸에서 고쳐 주세요", 4000);
    save(); paintPlan();
  });
}
function paintPlanSet(p, pane) {
  const tag = (k) => (p[k] && p.by[k] === "ai" ? ' <span class="badge on">AI가 적음</span>' : "");
  pane.innerHTML = `
    <button class="btn pl-fill" id="pf-ai" ${planCtl ? "disabled" : ""}>${planCtl ? "AI가 생각하는 중…" : "빈칸을 AI가 채우기"}</button>
    <label class="f" for="pf-intro">작품 소개${tag("intro")} <span class="hint">(장르·분위기·큰 줄거리)</span></label><textarea id="pf-intro" rows="5">${esc(p.intro)}</textarea>
    <label class="f" for="pf-style">문체${tag("style")}</label><select id="pf-style"><option value="">안 씀</option>${styles().map((s) => `<option value="${esc(s.id)}" ${p.style === s.id ? "selected" : ""}>${esc(s.name)}${s.summary ? " — " + esc(s.summary) : ""}</option>`).join("")}</select>
    <label class="f" for="pf-target">한 화 분량${tag("target")} <span class="hint">(공백 빼고, 0이면 안 정함)</span></label><input type="number" id="pf-target" min="0" step="500" inputmode="numeric" value="${p.target || 0}">
    <div class="head pl-cards"><h3 class="grow">설정 카드 ${p.cards.length || ""}</h3><button class="btn small" id="pf-nc">+ 새 카드</button></div>
    ${p.cards.length ? `<ul class="list">${p.cards.map((c) => `<li><button class="item" data-c="${esc(c.id)}"><b>${esc(c.name)} <span class="hint">· ${esc(c.kind)}</span></b><small>${esc(c.text.replace(/\s+/g, " ").slice(0, 70)) || "내용 없음"}</small></button>${c.by === "ai" ? '<span class="badge on">AI가 적음</span>' : ""}</li>`).join("")}</ul>` : `<p class="hint">인물·장소·규칙을 한 장씩 적어요. 상담하면 AI가 만들어 줘요.</p>`}
    <label class="f" for="pf-order">1화에 바라는 것${tag("order")}</label><textarea id="pf-order" rows="4">${esc(p.order)}</textarea>
    <p class="hint">AI에게 주는 기본 지시는 기본 골격으로 들어가요. 만든 뒤 책 설정에서 바꿀 수 있어요.</p>`;
  const bind = (id, k, f = (v) => v) => { $("#" + id).oninput = (e) => { P.userSet(p, k, f(e.target.value)); save(); planCount(); const g = $(`label[for="${id}"] .badge`); if (g) g.remove(); }; };
  bind("pf-intro", "intro"); bind("pf-order", "order"); bind("pf-style", "style"); bind("pf-target", "target", (v) => Math.max(0, +v || 0));
  const host = { bk: p, done: paintPlan };
  $("#pf-nc").onclick = () => cardSheet(null, host);
  $$("[data-c]", pane).forEach((b) => b.onclick = () => cardSheet(p.cards.find((c) => c.id === b.dataset.c), host));
  $("#pf-ai").onclick = () => { if (needKey(planModel())) return; planPane = "talk"; planSay(FILL_SAY); };
}
/** 말을 대화에 넣고 AI를 부른다. typed = 입력칸에서 보낸 말(보내면 칸을 비운다) */
function planSay(text, typed = false) {
  text = String(text || "").trim(); if (!text || planCtl || needKey(planModel())) return;
  const p = lib.plan; p.msgs.push({ role: "user", at: Date.now(), text });
  if (typed) { p.text = ""; $("#pl-in").value = ""; }
  planAsk();
}
async function planAsk() {
  if (planCtl || needKey(planModel())) return;
  const p = lib.plan, model = planModel(), ctl = (planCtl = new AbortController());
  planErr = ""; save(); paintPlan(); planSee();
  try {
    const t0 = Date.now();
    const r = await G.callJSON(model, P.buildPlanChat(p, styles()), cfg(), P.PLAN_SCHEMA, ctl.signal);
    if (ctl.signal.aborted || lib.plan !== p) return;
    addLedger("새 책 상담", model, r.u, (Date.now() - t0) / 1000, p);
    P.takeAnswer(p, r.value, styles());
  } catch (e) { planErr = ctl.signal.aborted ? "멈췄어요." : friendlyErr(e); }
  finally {
    if (planCtl === ctl) planCtl = null;
    save();
    if (planOn()) { paintPlan(); if (planPane === "talk") planSee(); else toast(planErr || "AI 답이 왔어요", 4000, { label: "보기", run: () => { planPane = "talk"; if (planOn()) { paintPlan(); planSee(); } } }); }
    else if (lib.plan === p) toast(planErr || "새 책 상담에 답이 왔어요", 6000, { label: "보기", run: () => { planPane = "talk"; go("#/new"); } });
  }
}
async function makePlanBook() {
  const p = lib.plan, asks = p.msgs.flatMap((m) => m.changes || []).filter((c) => c.st === "ask").length;
  if (asks && !(await confirmSheet("이대로 책을 만들까요?", `AI가 바꾸자고 한 ${asks}곳은 아직 안 바꿨어요. 만들면 지금 적힌 글로 들어가요.`, "만들기"))) return;
  const b = P.bookFromPlan(p);
  lib.plan = null; if (planCtl) planCtl.abort(); planErr = ""; planPane = "";
  lib.books.push(b); save(); location.replace(`#/b/${b.id}`);
  toast(b.cards.length ? `책을 만들었어요. 설정 카드 ${b.cards.length}장이 들어 있어요` : "책을 만들었어요", 4000);
}

// ── 화 목록 ───────────────────────────────────────────────
let reorder = false;
function vChapters() {
  bar(B.title, "#/");
  const total = bookChars(B);
  const at = posOf(B.id), wr = findCh(at.write) || B.chapters[B.chapters.length - 1], rd = findCh(at.read);
  const list = B.chapters.map((c, i) => [c, i]); if (prefs.newest && !reorder) list.reverse();
  view.innerHTML = `
    ${wr && !reorder ? `<div class="resume"><a class="btn primary" href="#/b/${B.id}/c/${wr.id}"><small>이어서 쓰기</small><span class="cut">${esc(wr.title || "제목 없음")}</span></a>${rd ? `<a class="btn" href="#/b/${B.id}/r/${rd.id}"><small>이어서 읽기</small><span class="cut">${esc(rd.title || "제목 없음")}</span></a>` : ""}</div>` : ""}
    <div class="head"><span class="sum grow">${B.chapters.length}화 · ${fmt(total)}자</span>
      ${reorder ? `<button class="btn small" id="ro">다 됐어요</button>` : `<button class="btn small" id="ord" aria-label="목록 차례 바꾸기">${prefs.newest ? "최신 화부터" : "1화부터"} ⇅</button>`}
      <button class="btn small" id="nc">+ 새 화</button></div>
    <input type="search" id="q" placeholder="원고 전체에서 찾기" aria-label="원고 전체에서 찾기">
    <div id="hits"></div>
    <ul class="list" id="chl" style="margin-top:12px">${list.map(([c, i]) => `<li>
      <a class="item" href="#/b/${B.id}/c/${c.id}"><b>${esc(c.title || "제목 없음")}</b><small>${fmt(c.body.length)}자${c.body.trim() ? "" : " · 빈 화"} · ${ago(c.updated)}</small></a>
      ${reorder ? `<button class="icon" data-up="${i}" aria-label="${esc(c.title)} 위로" ${i ? "" : "disabled"}>▲</button><button class="icon" data-dn="${i}" aria-label="${esc(c.title)} 아래로" ${i < B.chapters.length - 1 ? "" : "disabled"}>▼</button><button class="icon" data-del="${i}" aria-label="${esc(c.title)} 지우기" style="color:var(--danger)">✕</button>`
        : `<a class="btn ghost small" href="#/b/${B.id}/r/${c.id}" aria-label="${esc(c.title)} 읽기">읽기</a>`}</li>`).join("")}</ul>
    ${B.chapters.length ? "" : `<p class="empty">첫 화를 만들어 시작하세요.<br>옛 원고가 있으면 ⋯ → 원고 붙여 넣어 화로 나누기.</p>`}`;
  $("#nc").onclick = () => { const c = C.newChapter(C.nextTitle(B), ""); B.chapters.push(c); save(); go(`#/b/${B.id}/c/${c.id}`); };
  if (reorder) $("#ro").onclick = () => { reorder = false; vChapters(); };
  else $("#ord").onclick = () => { prefs.newest = !prefs.newest; savePrefs(); vChapters(); };
  $$("[data-up]").forEach((x) => x.onclick = () => { const i = +x.dataset.up; [B.chapters[i - 1], B.chapters[i]] = [B.chapters[i], B.chapters[i - 1]]; save(); vChapters(); });
  $$("[data-dn]").forEach((x) => x.onclick = () => { const i = +x.dataset.dn; [B.chapters[i + 1], B.chapters[i]] = [B.chapters[i], B.chapters[i + 1]]; save(); vChapters(); });
  $$("[data-del]").forEach((x) => x.onclick = async () => {
    const c = B.chapters[+x.dataset.del];
    if (!(await confirmSheet(`「${c.title}」를 지울까요?`, c.body.trim() ? `${fmt(c.body.length)}자예요. 지운 뒤 10초 동안 알림에서 되돌릴 수 있어요.` : "", "지우기", true))) return;
    dropChapter(B, c); vChapters();
  });
  let qt = null;
  $("#q").oninput = (e) => { clearTimeout(qt); qt = setTimeout(() => showHits(e.target.value), 200); };
  more(() => [
    { label: "화 순서 바꾸기·지우기", run: () => { reorder = true; vChapters(); } },
    { label: "화 번호 다시 매기기 (1화부터)", run: () => { const n = C.renumber(B); save(); vChapters(); toast(n ? `${n}개 화 제목을 고쳤어요` : "고칠 번호가 없어요"); } },
    { label: "원고 붙여 넣어 화로 나누기", run: pasteImport },
    { label: "찾아 바꾸기 (모든 화)", run: replaceAll },
    { label: "개연성 검사", run: () => go(`#/b/${B.id}/check`) },
    { label: "앞 이야기 요약 다시 만들기", run: () => makeRecaps(true) },
    { label: "원고 .txt로 받기", run: () => download(C.safeName(B.title) + ".txt", C.bookText(B)) },
    { label: "전자책(EPUB)으로 받기", run: () => download(C.safeName(B.title) + ".epub", C.makeEpub(B), "application/epub+zip") },
  ]);
}
function showHits(q) {
  const box = $("#hits"); if (!box) return;
  const hits = C.searchBook(B, q);
  if (!q.trim()) { box.innerHTML = ""; return; }
  box.innerHTML = hits.length ? `<p class="hint">${hits.length >= 60 ? "60곳 넘게" : hits.length + "곳"} 찾았어요</p><ul class="list hits">${hits.map((h) =>
    `<li><a class="item" href="#/b/${B.id}/c/${h.ch.id}" data-at="${h.at}" data-len="${h.hit.length}"><small>${esc(h.ch.title)}</small><span>…${esc(h.before)}<mark>${esc(h.hit)}</mark>${esc(h.after)}…</span></a></li>`).join("")}</ul>`
    : `<p class="hint">「${esc(q)}」는 원고에 없어요.</p>`;
  $$("[data-at]", box).forEach((a) => a.onclick = () => { pendingSel = [+a.dataset.at, +a.dataset.at + +a.dataset.len]; });
}
let pendingSel = null;
async function pasteImport() {
  const t = await promptSheet("원고 붙여 넣기 — 줄 첫머리의 \"1화\", \"제2화\" 같은 제목으로 나눠요", "", "화로 나누기", true);
  if (!t || !t.trim()) return;
  const eps = C.splitManuscript(t);
  eps.forEach((e) => B.chapters.push(C.newChapter(e.title, e.body)));
  save(); vChapters(); toast(`${eps.length}개 화로 나눠 끝에 붙였어요`);
}
function replaceAll() {
  openSheet(`<h2 id="sheet-h">찾아 바꾸기 (모든 화)</h2>
    <label class="f" for="ra-a">찾을 말</label><input type="text" id="ra-a" autofocus>
    <label class="f" for="ra-b">바꿀 말</label><input type="text" id="ra-b">
    <p class="hint" id="ra-n"></p>
    <div class="foot"><button class="btn" data-x="no">그만두기</button><button class="btn primary" data-x="ok">모두 바꾸기</button></div>`, (r) => {
    const count = () => { const a = $("#ra-a", r).value; $("#ra-n", r).textContent = a ? `${B.chapters.reduce((n, c) => n + c.body.split(a).length - 1, 0)}곳` : ""; };
    $("#ra-a", r).oninput = count;
    r.addEventListener("click", (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      if (x.dataset.x === "no") return closeSheet();
      const a = $("#ra-a", r).value, b = $("#ra-b", r).value; if (!a) return;
      let n = 0;
      B.chapters.forEach((c) => { const k = c.body.split(a).length - 1; if (k) { C.snapshot(c, `바꾸기 전 (${a}→${b})`); c.body = c.body.split(a).join(b); c.updated = Date.now(); n += k; } });
      closeSheet(); save(); vChapters(); toast(n ? `${n}곳을 바꿨어요. 화마다 판 기록에 바꾸기 전이 남아 있어요` : "바꿀 곳이 없어요", 4000);
    });
  });
}

// ── 화 화면 ───────────────────────────────────────────────
function vChapter() {
  const ch = findCh(route.ch);
  if (!ch) { toast("그 화를 찾지 못했어요"); return go(`#/b/${B.id}`); }
  const i = B.chapters.indexOf(ch), d = draftOf(ch);
  openBody = ch.body;
  bar(B.title, `#/b/${B.id}`);
  const prev = B.chapters[i - 1], next = B.chapters[i + 1];
  view.innerHTML = `
    <input class="ch-title" id="ct" type="text" value="${esc(ch.title)}" aria-label="화 제목" placeholder="화 제목">
    <div class="meta"><span id="cnt" class="mono"></span><span class="goal" id="goal" hidden><i></i></span></div>
    <textarea class="body-ed" id="body" aria-label="본문" placeholder="여기에 쓰거나, 아래 「AI로 쓰기」를 누르세요.">${esc(ch.body)}</textarea>
    <button class="btn primary seltool" id="seltool" hidden>고른 부분 다시 쓰기</button>
    <div id="sugg"></div>
    <section class="ai" id="ai" aria-label="AI로 쓰기">
      <div class="ai-h"><h2 class="grow">AI로 쓰기</h2><button class="btn small" id="ai-top" hidden>↑ 지시 고치기</button><button class="icon" id="ai-x" aria-label="AI 칸 닫기">✕</button></div>
      <label class="f" for="order">이번 화에 바라는 것 <span class="hint">(비워도 돼요)</span></label>
      <textarea id="order" rows="3" placeholder="예: 이강이 청운각 시험에서 떨어진다. 마지막은 사형의 웃음.">${esc(d.order)}</textarea>
      <details class="fold"><summary><span class="cut" id="osum"></span></summary><div class="opts">
        <select id="o-style" aria-label="문체"><option value="">문체: 책 설정대로</option>${styles().map((s) => `<option value="${s.id}" ${d.styleId === s.id ? "selected" : ""}>문체: ${esc(s.name)}</option>`).join("")}<option value="-" ${d.styleId === "-" ? "selected" : ""}>문체: 안 씀</option></select>
        <select id="o-mind" aria-label="생각하는 법"><option value="off">생각하는 법: 안 씀</option>${mindList().map((m) => `<option value="${m.id}" ${prefs.mind === m.id ? "selected" : ""}>생각: ${esc(m.name)}</option>`).join("")}</select>
        <select id="o-takes" aria-label="한 번에 받을 판 수">${[1, 2, 3].map((n) => `<option value="${n}" ${+prefs.takes === n ? "selected" : ""}>${n}판 받기</option>`).join("")}</select>
        <select id="o-model" aria-label="모델">${G.modelList().map((m) => `<option value="${m.id}" ${prefs.model === m.id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select>
      </div></details>
      <div class="chips" id="cardchips" aria-label="이번에 보낼 설정 카드"></div>
      <div id="outbox"></div>
      <div class="go" id="go"></div>
      <p class="prog" id="prog" role="status" aria-live="polite"></p>
      <div id="takes"></div>
    </section>`;
  setPos(B.id, { write: ch.id });
  const body = $("#body"), ct = $("#ct");
  const cnt = () => {
    const r = B.target ? ch.body.length / B.target : 0;
    $("#cnt").textContent = `${fmt(ch.body.length)}자 (공백 빼고 ${fmt(C.noSpace(ch.body))})` + (B.target ? ` · 목표의 ${Math.round(r * 100)}%` : "");
    $("#goal").hidden = !B.target; $("#goal i").style.width = Math.min(100, r * 100) + "%";
  };
  let ct0 = null; const cards = () => { clearTimeout(ct0); ct0 = setTimeout(paintCards, 400); }; // 칠 때마다 원고를 훑지 않게 모아서
  fitBody(); cnt();
  body.oninput = () => { ch.body = body.value; ch.updated = Date.now(); cnt(); fitBody(); save(); cards(); };
  ct.oninput = () => { ch.title = ct.value; ch.updated = Date.now(); save(); };
  $("#order").oninput = (e) => { d.order = e.target.value; save(); cards(); };
  $("#o-style").onchange = (e) => { d.styleId = e.target.value; save(); osum(); };
  $("#o-mind").onchange = (e) => { prefs.mind = e.target.value; savePrefs(); osum(); };
  $("#o-takes").onchange = (e) => { prefs.takes = +e.target.value; savePrefs(); osum(); };
  $("#o-model").onchange = (e) => { prefs.model = e.target.value; savePrefs(); osum(); };
  const osum = () => { const s = d.styleId === "-" ? null : styleOf(d.styleId || B.styleId), m = prefs.mind === "off" ? null : mindOf(prefs.mind); $("#osum").textContent = [G.modelName(prefs.model), s ? s.name : "문체 안 씀", ...(m ? [m.name] : []), (prefs.takes || 1) + "판"].join(" · "); };
  osum();
  $("#ai-x").onclick = () => openAi(false);
  $("#ai").onscroll = () => { $("#ai-top").hidden = $("#ai").scrollTop < 90; };
  $("#ai-top").onclick = () => { $("#ai").scrollTop = 0; $("#order").focus({ preventScroll: true }); };
  // 제목이 화면 위로 지나가면 머리줄에 몇 화인지 보인다
  const io = new IntersectionObserver(([e]) => { if (!ct.isConnected) return io.disconnect(); $("#title").textContent = e.isIntersecting ? B.title : ct.value || "제목 없음"; }, { rootMargin: "-52px 0px 0px" });
  io.observe(ct);
  $("#order").onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); runWrite("write"); } };
  body.addEventListener("focus", () => { if (matchMedia("(pointer: coarse)").matches) { document.body.classList.add("typing"); paintBar(); } });
  body.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== $("#body")) { document.body.classList.remove("typing"); paintBar(); } }, 120));
  // 고른 부분 다시 쓰기 단추
  const selCheck = () => { const on = document.activeElement === body && body.selectionEnd - body.selectionStart >= 2; $("#seltool").hidden = !on; };
  ["select", "keyup", "pointerup", "touchend"].forEach((ev) => body.addEventListener(ev, () => setTimeout(selCheck, 0)));
  document.onselectionchange = () => route.name === "ch" && selCheck();
  body.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== $("#seltool")) $("#seltool").hidden = true; }, 150));
  $("#seltool").onpointerdown = (e) => e.preventDefault();
  $("#seltool").onclick = () => rewriteSheet(ch, body.selectionStart, body.selectionEnd);
  if (pendingSel) { const [a, b] = pendingSel; pendingSel = null; body.focus(); body.setSelectionRange(a, b); seeAt(a); lastY = scrollY; }
  else { lastY = posOf(ch.id).y || 0; scrollTo(0, lastY); }
  if (matchMedia(WIDE).matches && prefs.aiOpen !== false) openAi(true);
  more(() => [
    { label: `판 기록 (${ch.vers.length})`, run: () => versionsSheet(ch) },
    { label: "지금 판 남기기", run: () => { C.snapshot(ch, "직접 남김"); save(); toast("지금 본문을 판 기록에 남겼어요"); } },
    { label: "앱 설정", run: () => go("#/set") },
    { label: "다음 화 만들기", run: () => { const c = C.newChapter(C.nextTitle(B), ""); B.chapters.splice(i + 1, 0, c); save(); go(`#/b/${B.id}/c/${c.id}`); } },
    { label: "이 화 지우기", danger: true, run: async () => {
      if (!(await confirmSheet(`「${ch.title}」를 지울까요?`, "지운 뒤 10초 동안 알림에서 되돌릴 수 있어요.", "지우기", true))) return;
      openBody = null; dropChapter(B, ch); go(`#/b/${B.id}`);
    } },
  ]);
  paintCards(); paintOutline(); paintGo(); paintTakes(); paintSugg();
}
// ── 화 화면 아래 줄과 AI 칸 ─────────────────────────────────
const WIDE = "(min-width: 1080px)"; // 이보다 넓으면 AI 칸을 본문 옆에 세워 둔다
let watcher = null;
function fitBody() {
  const b = $("#body"); if (!b || CSS.supports("field-sizing", "content")) return;
  const y = scrollY; b.style.height = "auto"; b.style.height = b.scrollHeight + 4 + "px"; scrollTo(0, y);
}
function openAi(on) {
  const wide = matchMedia(WIDE).matches;
  document.body.classList.toggle("ai-open", on);
  if (wide) { prefs.aiOpen = on; savePrefs(); }
  const ch = curCh(); if (on && ch && draftOf(ch).takes.length) seeTakes();
  if (watcher) { const w = watcher; watcher = null; w.destroy(); }
  if (on && !wide && "CloseWatcher" in window) { try { watcher = new CloseWatcher(); watcher.onclose = () => { watcher = null; openAi(false); }; } catch {} } // 폰 뒤로 가기로 닫힌다
  paintBar();
}
addEventListener("keydown", (e) => { if (e.key === "Escape" && route.name === "ch" && !sheet.open && document.body.classList.contains("ai-open")) openAi(false); });
// 키보드가 화면을 줄이지 않고 덮는 기기(아이폰)에서 아래 줄을 키보드 위로 올린다
if (window.visualViewport) { const vv = visualViewport, f = () => document.documentElement.style.setProperty("--kb", (vv.scale > 1.01 ? 0 : Math.max(0, innerHeight - vv.height - vv.offsetTop)) + "px"); vv.addEventListener("resize", f); vv.addEventListener("scroll", f); }
/** AI 칸을 받은 글이 맨 위에 오게 굴린다(지시·옵션은 위로 올라간다) */
function seeTakes() { const a = $("#ai"), p = $("#prog"); if (a && p) a.scrollTop += p.getBoundingClientRect().top - a.getBoundingClientRect().top - 56; }
const gotChars = (d) => d.takes.reduce((n, t) => n + (t.state === "run" ? t.text.length : 0), 0);
function paintBar() {
  const ch = curCh(), box = $("#chbar"), body = $("#body"); if (!ch || !box || !body) return;
  if (document.body.classList.contains("typing")) {
    if (box.dataset.m === "sym") return;
    box.dataset.m = "sym"; box.className = "chbar sym";
    box.innerHTML = [["“”", "큰따옴표"], ["‘’", "작은따옴표"], ["…", "말줄임표"], ["―", "줄표"]].map(([s, n]) => `<button data-s="${s}" aria-label="${n}">${s}</button>`).join("") + `<button data-u aria-label="방금 친 것 되돌리기">↶</button><button data-done>완료</button>`;
    box.onpointerdown = (e) => e.preventDefault(); // 키보드가 안 내려가게
    box.onmousedown = (e) => e.preventDefault();
    box.onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if ("done" in b.dataset) return $("#body").blur();
      if ("u" in b.dataset) return document.execCommand("undo");
      const ed = $("#body"), s = b.dataset.s, a = ed.selectionStart, sel = ed.value.slice(a, ed.selectionEnd);
      document.execCommand("insertText", false, s.length === 2 ? s[0] + sel + s[1] : s);
      if (s.length === 2 && !sel) ed.setSelectionRange(a + 1, a + 1);
    };
    return;
  }
  const i = B.chapters.indexOf(ch), prev = B.chapters[i - 1], next = B.chapters[i + 1], d = draftOf(ch), mine = running && running.chId === ch.id;
  const label = mine ? (gotChars(d) ? `쓰는 중 ${fmt(gotChars(d))}자` : "쓰는 중…") : document.body.classList.contains("ai-open") ? (matchMedia(WIDE).matches ? "AI 칸 닫기" : "본문 보기") : d.takes.length ? `받은 글 보기${d.takes.length > 1 ? ` (${d.takes.length})` : ""}` : "AI로 쓰기";
  box.dataset.m = "nav"; box.className = "chbar"; box.onpointerdown = box.onmousedown = box.onclick = null;
  box.innerHTML = `${prev ? `<a href="#/b/${B.id}/c/${prev.id}" aria-label="이전 화: ${esc(prev.title)}">‹ 이전</a>` : `<span></span>`}
    <a href="#/b/${B.id}/r/${ch.id}">읽기</a><button class="btn ${document.body.classList.contains("ai-open") && !mine ? "" : "primary"}" id="ai-o" aria-expanded="${document.body.classList.contains("ai-open")}">${label}</button>
    ${next ? `<a href="#/b/${B.id}/c/${next.id}" aria-label="다음 화: ${esc(next.title)}">다음 ›</a>` : `<button id="nx">+ 새 화</button>`}`;
  $("#ai-o").onclick = () => openAi(!document.body.classList.contains("ai-open"));
  if (!next) $("#nx").onclick = () => { const c = C.newChapter(C.nextTitle(B), ""); B.chapters.push(c); save(); go(`#/b/${B.id}/c/${c.id}`); };
}
/** 본문을 바꾼 뒤 화면에 옮기고, 한 번에 되돌릴 단추를 띄운다 */
function bodyChanged(ch, before, msg, at, undo) {
  const bk = B, show = () => { const b = $("#body"); if (b && route.ch === ch.id) { b.value = ch.body; b.dispatchEvent(new Event("input")); } };
  show();
  if (at !== undefined) seeAt(at);
  toast(msg, 7000, { label: "되돌리기", run: () => { if (!bk.chapters.includes(ch)) return; C.snapshot(ch, "되돌리기 전"); ch.body = before; ch.updated = Date.now(); if (route.ch === ch.id) openBody = before; undo && undo(); save(); show(); toast("되돌렸어요"); } });
}
/** 본문의 at번째 글자가 보이게 굴린다(같은 폭의 거울에 재서) */
function seeAt(at) {
  const b = $("#body"); if (!b) return;
  const m = document.createElement("div"), s = document.createElement("span"), cs = getComputedStyle(b);
  m.style.cssText = `position:absolute;visibility:hidden;white-space:pre-wrap;box-sizing:border-box;width:${b.offsetWidth}px;font:${cs.font};line-height:${cs.lineHeight};padding:${cs.padding};word-break:${cs.wordBreak};overflow-wrap:${cs.overflowWrap}`;
  m.textContent = b.value.slice(0, at); s.textContent = "|"; m.append(s); document.body.append(m);
  const y = s.offsetTop; m.remove(); scrollTo(0, Math.max(0, b.offsetTop + y - barH() - 60));
}
function curCh() { return route.name === "ch" ? findCh(route.ch) : null; }
function scanText(ch) {
  const d = draftOf(ch), i = B.chapters.indexOf(ch);
  return [ch.title, d.order, d.outline, ch.body.slice(-3000), B.chapters.slice(0, i).map((c) => c.body).join("\n").slice(-3000)].join("\n");
}
function paintCards() {
  const ch = curCh(), box = $("#cardchips"); if (!ch || !box) return;
  const d = draftOf(ch);
  if (!B.cards.length) { box.innerHTML = `<span class="hint">설정 카드가 없어요. <a href="#/b/${B.id}/cards">설정 카드</a>에 인물·장소를 적으면 이름이 나올 때 같이 보내요.</span>`; return; }
  const picked = C.pickCards(B.cards, scanText(ch), { on: d.on, off: d.off });
  const pids = new Set(picked.map((p) => p.card.id));
  const offs = B.cards.filter((c) => d.off.includes(c.id));
  box.innerHTML = `<span class="hint" style="width:100%">이번에 보낼 설정 카드 ${picked.length}장 — 눌러서 빼거나 넣어요</span>` +
    picked.map((p) => `<button class="chip" aria-pressed="true" data-card="${p.card.id}">${esc(p.card.name)} <small>${p.why}</small></button>`).join("") +
    offs.map((c) => `<button class="chip off" aria-pressed="false" data-card="${c.id}">${esc(c.name)}</button>`).join("") +
    `<button class="chip" data-addcard>+ 카드 넣기</button>`;
  $$("[data-card]", box).forEach((b) => b.onclick = () => {
    const id = b.dataset.card;
    if (pids.has(id)) { d.off = [...new Set([...d.off, id])]; d.on = d.on.filter((x) => x !== id); }
    else { d.off = d.off.filter((x) => x !== id); }
    save(); paintCards();
  });
  $("[data-addcard]", box).onclick = () => {
    const rest = B.cards.filter((c) => !pids.has(c.id));
    if (!rest.length) return toast("넣을 카드가 더 없어요");
    menuSheet("이번 화에 넣을 카드", rest.map((c) => ({ label: `[${c.kind}] ${c.name}`, run: () => { d.on = [...new Set([...d.on, c.id])]; d.off = d.off.filter((x) => x !== c.id); save(); paintCards(); } })));
  };
}
function paintOutline() {
  const ch = curCh(), box = $("#outbox"); if (!ch || !box) return;
  const d = draftOf(ch);
  if (!d.outline && !(running && running.kind === "outline" && running.chId === ch.id)) { box.innerHTML = ""; return; }
  box.innerHTML = `<label class="f" for="outline">이번 화 개요 <span class="hint">(고쳐도 돼요. "이 화 쓰기"가 이 순서대로 써요)</span></label>
    <textarea id="outline" rows="7">${esc(d.outline)}</textarea>
    <div class="row-btns end" style="margin-top:6px"><button class="btn ghost small" id="ol-x">개요 버리기</button></div>`;
  $("#outline").oninput = (e) => { d.outline = e.target.value; save(); };
  $("#ol-x").onclick = () => { d.outline = ""; save(); paintOutline(); };
}
function paintGo() {
  paintBar();
  const ch = curCh(), box = $("#go"); if (!ch || !box) return;
  if (running && running.chId !== ch.id) {
    const other = findCh(running.chId);
    box.style.gridTemplateColumns = "1fr";
    box.innerHTML = `<a class="btn" href="#/b/${B.id}/c/${running.chId}">${esc(other ? other.title : "다른 화")}에서 쓰는 중이에요 — 가 보기</a>`;
    return;
  }
  if (running) {
    box.style.gridTemplateColumns = "1fr";
    box.innerHTML = `<button class="btn danger" id="stop">멈추기</button>`;
    $("#stop").onclick = () => { running && running.ctl.abort(); };
    return;
  }
  box.style.gridTemplateColumns = "";
  const hasBody = !!ch.body.trim();
  box.innerHTML = `<button class="btn primary" data-run="write">${hasBody ? "이 화 새로 쓰기" : "이 화 쓰기"}</button>
    <button class="btn" data-run="continue" ${hasBody ? "" : "disabled"}>이어 쓰기</button>
    <button class="btn" data-run="outline">개요 먼저</button>`;
  $$("[data-run]", box).forEach((b) => b.onclick = () => runWrite(b.dataset.run));
}
function paintSugg() {
  const ch = curCh(), box = $("#sugg"); if (!ch || !box) return;
  const d = draftOf(ch);
  if (!d.sugg || !d.sugg.length) { box.innerHTML = ""; return; }
  box.innerHTML = `<div class="banner"><span class="grow">설정 카드에 더할 것 ${d.sugg.length}개를 찾았어요</span><button class="btn small" id="sg-o">보기</button><button class="btn ghost small" id="sg-x">닫기</button></div>`;
  $("#sg-o").onclick = () => suggSheet(ch);
  $("#sg-x").onclick = () => { d.sugg = null; save(); paintSugg(); };
}

// ── 판(AI가 쓴 글) 받기 ────────────────────────────────────
function paintTakes() {
  const ch = curCh(), box = $("#takes"); if (!ch || !box) return;
  const d = draftOf(ch);
  box.innerHTML = d.takes.map((t, k) => `
    <article class="take" data-take="${t.id}" aria-label="${k + 1}번째 판">
      <header><b>${t.mode === "continue" ? "이어 쓴 글" : "새로 쓴 글"} ${d.takes.length > 1 ? k + 1 : ""}</b><span>${esc(G.modelName(t.model))}</span><span class="grow"></span><span class="mono">${fmt(t.text.length)}자</span></header>
      <div class="txt"></div>
      ${t.note ? `<div class="note ${t.bad ? "bad" : ""}">${esc(t.note)}</div>` : ""}
      ${t.thought ? `<details><summary>생각 요약 보기</summary><pre></pre></details>` : ""}
      ${t.state === "run" ? "" : `<footer>
        ${t.text ? (t.mode === "continue" || ch.body.trim() ? `<button class="btn small primary" data-a="append">끝에 붙이기</button>` : `<button class="btn small primary" data-a="replace">본문에 넣기</button>`) : ""}
        ${t.text && t.mode !== "continue" && ch.body.trim() ? `<button class="btn small" data-a="replace">본문과 바꾸기</button>` : ""}
        ${t.text ? `<button class="btn small" data-a="more">더 받기</button>` : ""}
        <button class="btn small ghost" data-a="drop">버리기</button></footer>`}
    </article>`).join("");
  d.takes.forEach((t) => { const el = $(`[data-take="${t.id}"]`, box); $(".txt", el).textContent = t.text; const pre = $("pre", el); if (pre) pre.textContent = t.thought; });
  $$("[data-a]", box).forEach((b) => b.onclick = () => takeAct(ch, d.takes.find((t) => t.id === b.closest("[data-take]").dataset.take), b.dataset.a));
}
function paintTake(t) {
  const el = $(`[data-take="${t.id}"]`); if (!el) return;
  const txt = $(".txt", el); txt.textContent = t.text;
  const o = $("#ai-o"), ch = curCh(); if (o && ch && t.state === "run") o.textContent = `쓰는 중 ${fmt(gotChars(draftOf(ch)))}자`;
  $("header .mono", el).textContent = fmt(t.text.length) + "자";
}
const joinText = (a, b) => (a.trim() ? a.replace(/\s+$/, "") + "\n\n" + b.replace(/^\s+/, "") : b.trim());
function takeAct(ch, t, a) {
  if (!t) return;
  const d = draftOf(ch);
  if (a === "drop") { const k = d.takes.indexOf(t); d.takes = d.takes.filter((x) => x !== t); save(); paintTakes(); paintBar(); return toast("버렸어요", 5000, { label: "되돌리기", run: () => { d.takes.splice(k, 0, t); save(); paintTakes(); paintBar(); } }); }
  if (a === "more") return runMore(ch, t);
  const before = ch.body, kept = d.takes, at = a !== "replace" && before.trim() ? before.replace(/\s+$/, "").length + 2 : 0;
  C.snapshot(ch, a === "replace" ? "AI 글로 바꾸기 전" : "AI 글 붙이기 전");
  ch.body = a === "replace" ? t.text.trim() : joinText(ch.body, t.text);
  ch.updated = Date.now(); openBody = ch.body;
  const added = t.text;
  d.takes = []; C.pruneVersions(B); save();
  if (!matchMedia(WIDE).matches) openAi(false);
  paintTakes(); paintGo();
  bodyChanged(ch, before, a === "replace" ? "본문을 바꿨어요" : "본문 끝에 붙였어요", at, () => { d.takes = kept; paintTakes(); paintGo(); });
  if (prefs.suggest && G.hasKey(prefs.helper, prefs) && added.length > 300) suggestCards(ch, added);
}
async function suggestCards(ch, text) {
  const d = draftOf(ch);
  try {
    const r = await G.callJSON(prefs.helper, C.buildCardSuggest(B, text), cfg({ think: "auto" }), C.CARD_SCHEMA);
    addLedger("카드 제안", prefs.helper, r.u, 0);
    const items = (Array.isArray(r.value) ? r.value : []).filter((x) => x && x.name && x.text);
    if (items.length) { d.sugg = items; save(); paintSugg(); }
  } catch (e) { /* 제안은 덤이라 조용히 넘긴다 */ console.warn("카드 제안 실패", e); }
}
function suggSheet(ch) {
  const d = draftOf(ch), items = d.sugg || [];
  openSheet(`<h2 id="sheet-h">설정 카드에 더할 것</h2><p class="hint">넣을 것만 고르세요. 같은 이름 카드가 있으면 그 카드 끝에 덧붙여요.</p>
    <div style="margin-top:8px">${items.map((it, k) => { const hit = B.cards.find((c) => C.cardNames(c).includes(it.name)); return `<label class="pick"><input type="checkbox" data-k="${k}" checked><span><b>[${esc(it.kind || "설정")}] ${esc(it.name)}</b> ${hit ? '<span class="badge">덧붙임</span>' : '<span class="badge on">새 카드</span>'}<small>${esc(it.text)}</small></span></label>`; }).join("")}</div>
    <div class="foot"><button class="btn" data-x="no">나중에</button><button class="btn primary" data-x="ok">고른 것 넣기</button></div>`, (r) => {
    r.addEventListener("click", (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      if (x.dataset.x === "ok") {
        const pick = $$("input[data-k]", r).filter((c) => c.checked).map((c) => items[+c.dataset.k]);
        const res = C.mergeSuggestions(B, pick, ch.title);
        d.sugg = null; save(); toast(`새 카드 ${res.added}장, 덧붙임 ${res.appended}곳`);
      }
      closeSheet(); paintSugg(); paintCards();
    });
  });
}

// ── 쓰기 실행 ─────────────────────────────────────────────
function writeArgs(ch, d, mode, bk = B) {
  const sid = d.styleId === "-" ? "" : d.styleId || bk.styleId;
  return { book: bk, chapter: ch, mode, order: d.order, outline: mode === "write" ? d.outline : "", style: styleOf(sid), mind: prefs.mind === "off" ? null : mindOf(prefs.mind), manual: { on: d.on, off: d.off } };
}
const sendOpt = (tail) => (tail ? { send: "tail", tail: Math.min(+prefs.tail || 60000, 30000) } : { send: prefs.send, keep: +prefs.keep || 3, tail: +prefs.tail || 60000 });
function setProg(msg) { const p = $("#prog"); if (p) p.textContent = msg; }

async function runWrite(mode) {
  const ch = curCh(); if (!ch || running || needKey()) return;
  const d = draftOf(ch);
  running = { ctl: new AbortController(), chId: ch.id, kind: mode, book: B };
  paintGo();
  try {
    if (prefs.send === "recap") await makeRecaps(false, ch);
    if (running.ctl.signal.aborted) return;
    if (mode === "outline") {
      d.outline = ""; paintOutline();
      const p = C.buildWrite({ ...writeArgs(ch, d, "outline"), send: sendOpt(false) });
      setProg(`개요 쓰는 중 · ${p.note} · 카드 ${p.cards.length}장`);
      const t0 = Date.now();
      const out = await G.call(prefs.model, p, cfg(), (tx) => { d.outline = tx; const o = $("#outline"); if (o && route.ch === ch.id) o.value = tx; }, running.ctl.signal);
      addLedger("개요", prefs.model, out.u, (Date.now() - t0) / 1000);
      d.outline = out.text.trim(); save(); if (route.ch === ch.id) paintOutline();
      setProg(out.text ? "개요를 받았어요. 고친 뒤 \"이 화 쓰기\"를 누르면 이대로 써요." : C.whyStopped(out));
      return;
    }
    const n = Math.max(1, Math.min(3, +prefs.takes || 1));
    const ts = Array.from({ length: n }, () => ({ id: C.uid(), mode, model: prefs.model, text: "", thought: "", note: "", state: "run", at: Date.now() }));
    d.takes = [...ts, ...d.takes.filter((t) => t.state !== "run")].slice(0, 6);
    paintTakes(); seeTakes();
    const p0 = C.buildWrite({ ...writeArgs(ch, d, mode), send: sendOpt(false) });
    setProg(`${n > 1 ? n + "판 " : ""}쓰는 중 · ${p0.note} · 카드 ${p0.cards.length}장`);
    await Promise.all(ts.map((t) => runOne(ch, d, t, mode, {}, running.ctl)));
    setProg(ts.some((t) => t.text) ? "다 받았어요. 마음에 드는 판을 고르세요." : "받은 글이 없어요.");
  } catch (e) {
    setProg("멈췄어요: " + friendlyErr(e));
  } finally {
    running = null; save();
    if (route.name === "ch" && route.ch === ch.id) { paintGo(); paintTakes(); if (!document.body.classList.contains("ai-open")) toast($("#prog").textContent, 6000, { label: "보기", run: () => openAi(true) }); }
  }
}
function friendlyErr(e) {
  const m = String((e && e.message) || e);
  if (/오픈라우터 HTTP 401/.test(m)) return "오픈라우터 키가 맞지 않아요. 앱 설정에서 키를 확인해 주세요.";
  if (/오픈라우터 HTTP 402/.test(m)) return "오픈라우터 크레딧이 모자라요. 오픈라우터에서 충전하거나 다른 모델을 골라 주세요.";
  if (/오픈라우터 HTTP 403/.test(m)) return "오픈라우터 쪽 검열에 걸렸어요. 다른 모델로 해 보세요. (" + m.slice(0, 160) + ")";
  if (/오픈라우터 HTTP 404/.test(m)) return "오픈라우터에서 그 모델을 찾지 못했어요. 앱 설정에서 모델을 다시 골라 주세요. (" + m.slice(0, 120) + ")";
  if (/오픈라우터 HTTP 429/.test(m)) return "오픈라우터 요청 한도에 걸렸어요. 잠시 뒤 다시 해 주세요.";
  if (/HTTP 400.*API key|API_KEY_INVALID|HTTP 40[13]/i.test(m)) return "키가 맞지 않아요. 앱 설정에서 키를 확인해 주세요. (" + m.slice(0, 120) + ")";
  if (/HTTP 429/.test(m)) return "요청 한도에 걸렸어요. 잠시 뒤 다시 해 주세요. (" + m.slice(0, 120) + ")";
  if (/HTTP 404/.test(m)) return "이 키로는 그 모델을 못 써요. 앱 설정에서 모델 목록을 새로 불러와 보세요. (" + m.slice(0, 120) + ")";
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "인터넷이 끊겼거나 서버에 닿지 못했어요.";
  return m.slice(0, 240);
}
async function runOne(ch, d, t, mode, opt, ctl) {
  const model = opt.model || prefs.model, sf = opt.sf || prefs.sf;
  t.model = model; t.state = "run"; t.text = ""; t.thought = ""; t.bad = false;
  const bk = (running && running.book) || B;
  const args = writeArgs(ch, d, mode, bk);
  if (opt.base) { args.chapter = { ...ch, body: opt.base }; args.index = bk.chapters.indexOf(ch); args.mode = "continue"; }
  const p = C.buildWrite({ ...args, send: sendOpt(opt.tail) });
  const t0 = Date.now();
  let out;
  try {
    out = await G.call(model, p, cfg({ sf }), (tx, th) => { t.text = tx; t.thought = th; paintTake(t); }, ctl.signal);
  } catch (e) {
    const kind = C.errorKind(String(e.message || e));
    const next = prefs.auto && kind ? C.autoNext({ ...opt, model }, model, kind, { sf, rescue: rescue() }) : null;
    if (next && !ctl.signal.aborted) { t.note = next.note; if (next.sf) { prefs.sf = next.sf; savePrefs(); } paintTakes(); return runOne(ch, d, t, mode, { ...next.opt, sf: next.sf || sf, base: opt.base }, ctl); }
    t.state = "done"; t.bad = true; t.note = friendlyErr(e); paintTakes(); return;
  }
  addLedger(mode === "continue" ? "이어 쓰기" : "쓰기", model, out.u, (Date.now() - t0) / 1000, bk);
  const trouble = C.troubleOf(out);
  if (trouble && prefs.auto && !ctl.signal.aborted) {
    const next = C.autoNext({ ...opt, model }, model, trouble, { sf, rescue: rescue() });
    if (next) { t.note = C.whyStopped(out) + " → " + next.note; if (next.sf) { prefs.sf = next.sf; savePrefs(); } paintTakes(); return runOne(ch, d, t, mode, { ...next.opt, sf: next.sf || sf, base: opt.base }, ctl); }
  }
  t.text = out.text.trim(); t.thought = out.thought; t.fin = out.fin; t.state = "done";
  const why = C.whyStopped(out);
  t.note = (opt.tries ? `${opt.tries}번 다시 쓴 끝에 ` + (why ? "" : "받았어요. ") : "") + why;
  t.bad = !!trouble;
  if (!trouble && bk.target && mode === "write" && C.noSpace(t.text) < bk.target * 0.6) t.note = (t.note ? t.note + " " : "") + `목표 ${fmt(bk.target)}자보다 짧아요. "이어서 더 받기"로 채울 수 있어요.`;
  paintTakes();
}
const rescue = () => G.rescueList(prefs);
async function runMore(ch, t) {
  if (running || needKey()) return;
  const d = draftOf(ch);
  running = { ctl: new AbortController(), chId: ch.id, kind: "more", book: B };
  paintGo();
  const keep = t.text;
  const base = t.mode === "continue" ? joinText(ch.body, keep) : keep;
  const tmp = { id: C.uid(), mode: "continue", model: prefs.model, text: "", note: "", state: "run" };
  d.takes.splice(d.takes.indexOf(t) + 1, 0, tmp); paintTakes();
  setProg("앞 판 뒤를 이어 쓰는 중");
  try { await runOne(ch, d, tmp, "continue", { base }, running.ctl); }
  finally {
    running = null;
    if (tmp.text) { t.text = joinText(keep, tmp.text); t.note = tmp.note; }
    else if (tmp.note) t.note = tmp.note;
    d.takes = d.takes.filter((x) => x !== tmp); save();
    if (route.ch === ch.id) { paintGo(); paintTakes(); setProg(tmp.text ? "이어 받은 글을 그 판 끝에 붙였어요." : ""); }
  }
}

// ── 앞 이야기 요약(보내는 법이 "요약"일 때) ─────────────────
async function makeRecaps(all, ch) {
  if (needKey(prefs.helper)) return;
  const upto = ch ? B.chapters.slice(0, B.chapters.indexOf(ch)) : B.chapters;
  if (all) { upto.forEach((c) => delete B.recaps[c.id]); }
  const keep = all ? 0 : +prefs.keep || 3;
  const list = C.staleRecaps(upto, B.recaps, keep);
  if (!list.length) { if (all) toast("요약할 화가 없어요"); return; }
  const batches = C.recapBatches(list);
  let k = 0;
  for (const batch of batches) {
    k++;
    const msg = `앞 이야기 요약 만드는 중 (${k}/${batches.length})`; setProg(msg); if (all) toast(msg);
    const r = await G.callJSON(prefs.helper, C.buildRecapPrompt(batch), cfg({ think: "auto" }), { type: "ARRAY", items: { type: "STRING" } }, running && running.ctl.signal);
    addLedger("요약", prefs.helper, r.u, 0);
    if (!Array.isArray(r.value) || r.value.length !== batch.length) throw new Error("요약 칸 수가 화 수와 달라요. 다시 해 주세요.");
    batch.forEach((c, i) => (B.recaps[c.id] = { h: C.hash32(c.body.trim()), text: String(r.value[i]) }));
    save();
  }
  if (all) toast(`${list.length}개 화를 요약했어요`);
}

// ── 고른 부분 다시 쓰기 ────────────────────────────────────
function rewriteSheet(ch, start, end) {
  if (needKey()) return;
  const sel = ch.body.slice(start, end);
  let ctl = null, result = "";
  openSheet(`<h2 id="sheet-h">고른 부분 다시 쓰기</h2><p class="hint">${fmt(sel.length)}자를 골랐어요.</p>
    <div class="diff" id="rw-show">${esc(sel.length > 400 ? sel.slice(0, 200) + " … " + sel.slice(-150) : sel)}</div>
    <label class="f" for="rw-how">어떻게 바꿀까요 <span class="hint">(비우면 뜻은 두고 문장만 다듬어요)</span></label>
    <input type="text" id="rw-how" placeholder="예: 더 긴박하게, 대사를 줄여서" autofocus>
    <p class="prog" id="rw-p" role="status" aria-live="polite"></p>
    <div class="foot" id="rw-f"><button class="btn" data-x="no">그만두기</button><button class="btn primary" data-x="go">다시 쓰기</button></div>`, (r) => {
    r.addEventListener("click", async (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      const act = x.dataset.x;
      if (act === "no") { ctl && ctl.abort(); return closeSheet(); }
      if (act === "stop") { ctl && ctl.abort(); return; }
      if (act === "ok") {
        if (ch.body.slice(start, end) !== sel) { toast("그사이 본문이 바뀌어서 넣지 못했어요"); return closeSheet(); }
        const before = ch.body; C.snapshot(ch, "부분 다시 쓰기 전");
        ch.body = ch.body.slice(0, start) + C.keepEdges(sel, result) + ch.body.slice(end); ch.updated = Date.now(); openBody = ch.body; save(); closeSheet();
        return bodyChanged(ch, before, "바꿨어요");
      }
      if (act === "go") {
        const q = C.buildRewrite({ book: B, chapter: ch, start, end, how: $("#rw-how", r).value, style: styleOf(B.styleId) });
        ctl = new AbortController();
        $("#rw-f", r).innerHTML = `<button class="btn danger" data-x="stop">멈추기</button>`;
        $("#rw-p", r).textContent = "다시 쓰는 중…";
        const show = $("#rw-show", r); show.textContent = "";
        try {
          const t0 = Date.now();
          const out = await G.call(prefs.model, q.prompt, cfg(), (tx) => { show.textContent = tx; }, ctl.signal);
          addLedger("부분 다시 쓰기", prefs.model, out.u, (Date.now() - t0) / 1000);
          result = out.text.trim();
          const trouble = C.troubleOf(out);
          $("#rw-p", r).textContent = result && !trouble ? "바뀐 곳: 초록은 새로 들어간 말, 빨강은 빠진 말이에요." : C.whyStopped(out);
          show.innerHTML = result ? C.diffWords(sel.trim(), result) : esc(sel);
          $("#rw-f", r).innerHTML = `<button class="btn" data-x="no">버리기</button><button class="btn" data-x="go">한 번 더</button>${result ? `<button class="btn primary" data-x="ok">이걸로 바꾸기</button>` : ""}`;
        } catch (err) {
          $("#rw-p", r).textContent = friendlyErr(err);
          $("#rw-f", r).innerHTML = `<button class="btn" data-x="no">닫기</button><button class="btn primary" data-x="go">다시 해 보기</button>`;
        }
      }
    });
  });
}

// ── 판 기록 ───────────────────────────────────────────────
function versionsSheet(ch) {
  if (!ch.vers.length) return toast("아직 판 기록이 없어요. AI 글을 받거나 손으로 고치고 나가면 남아요.");
  openSheet(`<h2 id="sheet-h">판 기록 — ${esc(ch.title)}</h2><p class="hint">되돌리면 지금 본문도 판 기록에 남아요. 화마다 ${C.VER_MAX}개까지.</p>
    <ul class="list" style="margin-top:8px">${ch.vers.map((v, k) => `<li><button class="item" data-v="${k}"><b>${esc(v.label)}</b><small>${hm(v.at)} · ${fmt(v.body.length)}자</small></button></li>`).join("")}</ul>
    <div class="foot"><button class="btn" data-x="no">닫기</button></div>`, (r) => {
    r.addEventListener("click", (e) => {
      if (e.target.closest("[data-x]")) return closeSheet();
      const b = e.target.closest("[data-v]"); if (!b) return;
      const v = ch.vers[+b.dataset.v];
      $("#sheet-in").innerHTML = `<h2 id="sheet-h">${esc(v.label)} · ${hm(v.at)}</h2><p class="hint">지금 본문과 비교: 초록은 이 판에만 있는 말, 빨강은 지금만 있는 말.</p>
        <div class="diff">${C.diffWords(ch.body, v.body)}</div>
        <div class="foot"><button class="btn" data-y="back">뒤로</button><button class="btn primary" data-y="ok">이 판으로 되돌리기</button></div>`;
      $("#sheet-in").onclick = (ev) => {
        const y = ev.target.closest("[data-y]"); if (!y) return;
        $("#sheet-in").onclick = null;
        if (y.dataset.y === "back") return versionsSheet(ch);
        const body = v.body; C.snapshot(ch, "되돌리기 전"); ch.body = body; ch.updated = Date.now(); openBody = ch.body; save(); closeSheet();
        const ed = $("#body"); if (ed) { ed.value = ch.body; ed.dispatchEvent(new Event("input")); }
        toast("그 판으로 되돌렸어요");
      };
    });
  });
}

// ── 읽기 ──────────────────────────────────────────────────
function vRead() {
  const ch = findCh(route.ch); if (!ch) return go(`#/b/${B.id}`);
  const i = B.chapters.indexOf(ch), prev = B.chapters[i - 1], next = B.chapters[i + 1];
  bar(ch.title || B.title, `#/b/${B.id}`);
  view.innerHTML = `<article class="reader"><h2>${esc(ch.title)}</h2><p class="rmeta">${fmt(ch.body.length)}자 · 약 ${Math.max(1, Math.round(C.noSpace(ch.body) / 500))}분</p><div id="rt">${readHtml(ch.body) || "<p>(빈 화)</p>"}</div></article>
    <div class="pager">${prev ? `<a class="btn" href="#/b/${B.id}/r/${prev.id}">‹ 이전 화</a>` : `<a class="btn" href="#/b/${B.id}">목록</a>`}${next ? `<a class="btn primary" href="#/b/${B.id}/r/${next.id}"><span class="cut">${esc(next.title)}</span> ›</a>` : `<a class="btn" href="#/b/${B.id}">목록으로</a>`}</div>
    <div class="row-btns" style="justify-content:center;margin-top:12px"><a class="btn ghost" href="#/b/${B.id}/c/${ch.id}">이 화 고치기</a></div>`;
  setPos(B.id, { read: ch.id });
  const ps = $$("#rt p"), at = posOf(ch.id).p;
  const old = at === undefined && B.readPos && B.readPos.ch === ch.id ? B.readPos.y : 0;
  requestAnimationFrame(() => { if (at && ps[at]) toPara(ps[at]); else scrollTo(0, old); });
  let st = null, last = 0;
  const onS = () => {
    if (route.name !== "read" || route.ch !== ch.id) return removeEventListener("scroll", onS);
    const y = Math.max(0, scrollY), max = document.documentElement.scrollHeight - innerHeight;
    $("#rprog").style.transform = `scaleX(${max > 0 ? Math.min(1, y / max) : 1})`;
    if (Math.abs(y - last) > 8) { document.body.classList.toggle("bar-off", y > last && y > 120); last = y; }
    clearTimeout(st); st = setTimeout(() => { if (route.name === "read" && route.ch === ch.id) setPos(ch.id, { p: topPara() }); }, 300);
  };
  $("#rprog").style.transform = "scaleX(0)";
  addEventListener("scroll", onS, { passive: true });
  more(() => [
    { label: "이 화 고치기", run: () => go(`#/b/${B.id}/c/${ch.id}`) },
    { label: "글자와 화면", run: typeSheet },
    { label: "앱 설정", run: () => go("#/set") },
  ]);
}
/** 원고 → 문단. 빈 줄은 문단 사이로, 빈 줄 둘 이상은 장면 사이로 보인다(원고는 안 바꾼다) */
function readHtml(t) {
  let blank = 0, out = "";
  for (const l of t.trim().split(/\r?\n/)) {
    if (!l.trim()) { blank++; continue; }
    const star = /^\s*([*＊#─―—-]\s*){3,}$/.test(l);
    out += `<p${star ? ' class="scene"' : blank > 1 ? ' class="far"' : ""}>${esc(l.trim())}</p>`; blank = 0;
  }
  return out;
}
const barH = () => $(".bar").offsetHeight;
const topPara = () => Math.max(0, $$("#rt p").findIndex((p) => p.getBoundingClientRect().bottom > barH() + 8));
const toPara = (p) => scrollTo(0, p.getBoundingClientRect().top + scrollY - barH() - 12);

// ── 글자와 화면 ───────────────────────────────────────────
const THEMES = [["auto", "기기대로"], ["white", "흰색"], ["paper", "종이"], ["night", "밤"]];
function applyLook() {
  const h = document.documentElement, t = prefs.theme || "auto";
  if (t === "auto") h.removeAttribute("data-theme"); else h.dataset.theme = t;
  h.style.setProperty("--fs", prefs.font + "px"); h.style.setProperty("--lh", prefs.lh); h.style.setProperty("--gap", prefs.gap + "em");
  h.dataset.face = prefs.face;
  // 갤럭시 등에는 한글 명조가 없어 받아 온다. 못 받으면 기기 글꼴로 보인다
  if (prefs.face === "serif" && !$("#wf")) { const l = document.createElement("link"); l.id = "wf"; l.rel = "stylesheet"; l.href = "https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@400&display=swap"; document.head.append(l); }
  const c = getComputedStyle(h).getPropertyValue("--bg").trim(); $$("meta[name=theme-color]").forEach((m) => (m.content = c));
}
function typeSheet() {
  const F = {
    font: ["글자 크기", () => prefs.font, (d) => (prefs.font = Math.max(14, Math.min(30, prefs.font + d)))],
    lh: ["줄 간격", () => Math.round(prefs.lh * 100) + "%", (d) => (prefs.lh = Math.max(1.4, Math.min(2.4, +(prefs.lh + d * 0.1).toFixed(1))))],
    gap: ["문단 간격", () => Math.round(prefs.gap * 100) + "%", (d) => (prefs.gap = Math.max(0, Math.min(2.1, +(prefs.gap + d * 0.3).toFixed(1))))],
  };
  const step = ([id, [name, get]]) => `<div class="step"><span>${name}</span><button class="btn" data-s="${id}" data-d="-1" aria-label="${name} 줄이기">−</button><output id="v-${id}">${get()}</output><button class="btn" data-s="${id}" data-d="1" aria-label="${name} 늘리기">+</button></div>`;
  const seg = (k, list, v) => `<div class="seg" role="group">${list.map(([a, b]) => `<button data-k="${k}" data-v="${a}" aria-pressed="${v === a}">${b}</button>`).join("")}</div>`;
  openSheet(`<h2 id="sheet-h">글자와 화면</h2>${Object.entries(F).filter(([k]) => k !== "gap" || route.name === "read").map(step).join("")}
    <h3>글꼴</h3>${seg("face", [["serif", "명조"], ["sans", "고딕"]], prefs.face)}
    <h3>바탕</h3>${seg("theme", THEMES, prefs.theme || "auto")}
    <div class="foot"><button class="btn" data-x="no">다 됐어요</button></div>`, (r) => {
    r.addEventListener("click", (e) => {
      if (e.target.closest("[data-x]")) return closeSheet();
      const s = e.target.closest("[data-s]"), k = e.target.closest("[data-k]"); if (!s && !k) return;
      const p = route.name === "read" ? $$("#rt p")[topPara()] : null; // 보던 문단을 붙잡아 둔다
      if (s) { F[s.dataset.s][2](+s.dataset.d); $("#v-" + s.dataset.s, r).textContent = F[s.dataset.s][1](); }
      else { prefs[k.dataset.k] = k.dataset.v; $$(`[data-k="${k.dataset.k}"]`, r).forEach((b) => b.setAttribute("aria-pressed", b === k)); }
      applyLook(); savePrefs(); fitBody(); if (p) toPara(p);
    });
  });
  sheet.classList.add("peek");
}

// ── 설정 카드 ─────────────────────────────────────────────
const MODE_NAME = { auto: "이름 나오면", always: "늘 보냄", never: "안 보냄" };
function vCards() {
  bar(B.title, "#/");
  const byKind = CARD_KINDS.map((k) => [k, B.cards.filter((c) => c.kind === k)]).concat([["기타", B.cards.filter((c) => !CARD_KINDS.includes(c.kind))]]).filter(([, l]) => l.length);
  view.innerHTML = `<div class="head"><span class="sum grow">카드 ${B.cards.length}장 · AI에는 "늘 보냄"과 이번 화에 이름이 나온 카드만 가요</span><button class="btn primary" id="nc">+ 새 카드</button></div>
    ${byKind.map(([k, l]) => `<h3>${esc(k)} ${l.length}</h3><ul class="list">${l.map((c) => `<li><button class="item" data-c="${c.id}"><b>${esc(c.name || "이름 없음")}${c.alias ? ` <span class="hint">· ${esc(c.alias)}</span>` : ""}</b><small>${esc(c.text.replace(/\s+/g, " ").slice(0, 70)) || "내용 없음"}</small></button><span class="badge ${c.mode === "auto" ? "" : "on"}">${MODE_NAME[c.mode]}</span></li>`).join("")}</ul>`).join("")}
    ${B.cards.length ? "" : `<p class="empty">인물·장소·물건·떡밥을 카드로 적어 두면,<br>그 이름이 나오는 화를 쓸 때만 AI에 같이 보내요.<br>화를 받아 넣으면 새로 나온 것도 카드로 제안해요.</p>`}`;
  $("#nc").onclick = () => cardSheet(null);
  $$("[data-c]").forEach((b) => b.onclick = () => cardSheet(B.cards.find((c) => c.id === b.dataset.c)));
}
/** host = 카드가 든 곳(책 또는 만들던 새 책)과 끝난 뒤 다시 그릴 화면 */
function cardSheet(card, { bk = B, done = vCards } = {}) {
  const isNew = !card;
  const c = card || { id: C.uid(), kind: "인물", name: "", alias: "", text: "", mode: "auto" };
  openSheet(`<h2 id="sheet-h">${isNew ? "새 카드" : "카드 고치기"}</h2>
    <div class="two"><div><label class="f" for="k-kind">종류</label><select id="k-kind">${[...CARD_KINDS, ...(CARD_KINDS.includes(c.kind) ? [] : [c.kind])].map((k) => `<option ${k === c.kind ? "selected" : ""}>${esc(k)}</option>`).join("")}</select></div>
      <div><label class="f" for="k-mode">AI에 보내기</label><select id="k-mode">${Object.entries(MODE_NAME).map(([v, n]) => `<option value="${v}" ${v === c.mode ? "selected" : ""}>${n}</option>`).join("")}</select></div></div>
    <label class="f" for="k-name">이름</label><input type="text" id="k-name" value="${esc(c.name)}" ${isNew ? "autofocus" : ""}>
    <label class="f" for="k-alias">다른 이름·호칭 <span class="hint">(쉼표로. 이것도 나오면 보내요)</span></label><input type="text" id="k-alias" value="${esc(c.alias)}">
    <label class="f" for="k-text">내용</label><textarea id="k-text" rows="8">${esc(c.text)}</textarea>
    <p class="hint">${fmt(c.text.length)}자</p>
    <div class="foot">${isNew ? "" : `<button class="btn danger" data-x="del">지우기</button>${c.text.length > 600 && bk === B ? `<button class="btn" data-x="split">AI로 여러 장으로 나누기</button>` : ""}`}<span class="grow"></span><button class="btn" data-x="no">그만두기</button><button class="btn primary" data-x="ok">${isNew ? "만들기" : "저장"}</button></div>`, (r) => {
    r.addEventListener("click", async (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      const a = x.dataset.x;
      if (a === "no") return closeSheet();
      if (a === "del") { if (!(await confirmSheet(`「${c.name}」 카드를 지울까요?`, "", "지우기", true))) return cardSheet(card, { bk, done }); bk.cards = bk.cards.filter((y) => y !== card); save(); return done(); }
      if (a === "split") return splitCard(card);
      c.kind = $("#k-kind", r).value; c.mode = $("#k-mode", r).value; c.name = $("#k-name", r).value.trim(); c.alias = $("#k-alias", r).value.trim(); c.text = $("#k-text", r).value;
      if (!c.name) return toast("이름을 적어 주세요");
      if (bk !== B) c.by = "user"; // 새 책 상담에서 AI가 말없이 바꾸지 않게
      if (isNew) bk.cards.push(c);
      save(); closeSheet(); done();
    });
  });
}
async function splitCard(card) {
  if (needKey(prefs.helper)) return;
  openSheet(`<h2 id="sheet-h">카드 나누는 중…</h2><p class="hint">${esc(G.modelName(prefs.helper))}로 「${esc(card.name)}」를 인물·장소·물건별로 나눠요.</p>`);
  try {
    const r = await G.callJSON(prefs.helper, C.buildCardSplit(card.text), cfg({ think: "auto" }), C.CARD_SCHEMA);
    addLedger("카드 나누기", prefs.helper, r.u, 0);
    const items = (Array.isArray(r.value) ? r.value : []).filter((x) => x && x.name && x.text);
    if (!items.length) { closeSheet(); return toast("나눌 것을 찾지 못했어요"); }
    openSheet(`<h2 id="sheet-h">${items.length}장으로 나눴어요</h2><p class="hint">넣을 것만 고르세요. 원래 카드는 지우지 않고 "안 보냄"으로 돌려 둬요.</p>
      <div style="margin-top:8px">${items.map((it, k) => `<label class="pick"><input type="checkbox" data-k="${k}" checked><span><b>[${esc(it.kind)}] ${esc(it.name)}</b>${it.alias ? ` <span class="hint">· ${esc(it.alias)}</span>` : ""}<small>${esc(it.text.slice(0, 200))}</small></span></label>`).join("")}</div>
      <div class="foot"><button class="btn" data-x="no">그만두기</button><button class="btn primary" data-x="ok">고른 것 넣기</button></div>`, (el) => {
      el.addEventListener("click", (e) => {
        const x = e.target.closest("[data-x]"); if (!x) return;
        if (x.dataset.x === "ok") {
          const pick = $$("input[data-k]", el).filter((c) => c.checked).map((c) => items[+c.dataset.k]);
          pick.forEach((it) => B.cards.push({ id: C.uid(), kind: CARD_KINDS.includes(it.kind) ? it.kind : "설정", name: it.name.trim(), alias: (it.alias || "").trim(), text: it.text.trim(), mode: "auto" }));
          if (pick.length) { card.mode = "never"; if (!/나누기 전/.test(card.name)) card.name += " (나누기 전)"; }
          save(); toast(`${pick.length}장을 넣었어요`);
        }
        closeSheet(); vCards();
      });
    });
  } catch (e) { closeSheet(); toast(friendlyErr(e), 5000); }
}

// ── 책 설정 ───────────────────────────────────────────────
function vBook() {
  bar(B.title, "#/");
  const st = styleOf(B.styleId);
  view.innerHTML = `
    <label class="f" for="bt">책 이름</label><input type="text" id="bt" value="${esc(B.title)}">
    <label class="f" for="sys">AI에게 주는 기본 지시 (시스템 프롬프트)</label>
    <textarea id="sys" rows="10">${esc(B.sys)}</textarea>
    <div class="row-btns" style="margin-top:8px"><button class="btn small" id="sk1">기본 골격 넣기</button><button class="btn small" id="sk2">편집자 공동집필 골격 넣기</button><span class="hint grow" style="text-align:right">${fmt(B.sys.length)}자</span></div>
    <label class="f" for="tg">한 화 분량 목표 (공백 빼고, 0이면 안 정함)</label><input type="number" id="tg" min="0" step="500" inputmode="numeric" value="${B.target || 0}">
    <h3>문체</h3>
    <div class="chips" id="stl"><button class="chip" aria-pressed="${!B.styleId}" data-s="">안 씀</button>${styles().map((s) => `<button class="chip" aria-pressed="${B.styleId === s.id}" data-s="${s.id}">${esc(s.name)}</button>`).join("")}<button class="chip" id="ns">+ 내 문체</button></div>
    ${st ? `<p class="hint">${esc(st.summary || "")}</p><details style="margin-top:6px"><summary class="hint">규칙 보기</summary><pre class="hint" style="white-space:pre-wrap;font:inherit">${esc(st.rules)}</pre></details>
      <div class="row-btns" style="margin-top:8px"><button class="btn small" id="es">${st.id.startsWith("b_") ? "고쳐서 내 문체로" : "고치기"}</button>${st.id.startsWith("b_") ? "" : `<button class="btn small danger" id="ds">이 문체 지우기</button>`}</div>` : ""}
    <h3>사용 기록 (이 책)</h3>${ledgerHTML(B)}`;
  $("#bt").oninput = (e) => { B.title = e.target.value || "이름 없는 책"; $("#title").textContent = B.title; save(); };
  $("#sys").oninput = (e) => { B.sys = e.target.value; save(); };
  $("#tg").oninput = (e) => { B.target = Math.max(0, +e.target.value || 0); save(); };
  const putSk = async (txt, name) => { if (B.sys.trim() && B.sys !== txt && !(await confirmSheet(`지금 지시를 ${name}으로 덮어쓸까요?`, "지금 글은 사라져요.", "덮어쓰기"))) return; B.sys = txt; save(); vBook(); toast(name + "을 넣었어요"); };
  $("#sk1").onclick = () => putSk(SKELETON, "기본 골격");
  $("#sk2").onclick = () => putSk(EDITOR_SKELETON, "편집자 공동집필 골격");
  $$("[data-s]").forEach((b) => b.onclick = () => { B.styleId = b.dataset.s; save(); vBook(); });
  $("#ns").onclick = () => styleSheet(null);
  if ($("#es")) $("#es").onclick = () => styleSheet(st);
  if ($("#ds")) $("#ds").onclick = async () => { if (!(await confirmSheet(`「${st.name}」 문체를 지울까요?`, "", "지우기", true))) return; lib.styles = lib.styles.filter((s) => s !== st); lib.books.forEach((b) => { if (b.styleId === st.id) b.styleId = ""; }); save(); vBook(); };
  bindLedger(B);
}
function styleSheet(st) {
  const copy = st && st.id.startsWith("b_");
  const s = st && !copy ? st : { id: "s_" + C.uid(), name: st ? st.name + " 고침" : "", summary: st ? st.summary : "", rules: st ? st.rules : "" };
  openSheet(`<h2 id="sheet-h">${st && !copy ? "문체 고치기" : "내 문체"}</h2>
    <label class="f" for="s-n">이름</label><input type="text" id="s-n" value="${esc(s.name)}" autofocus>
    <label class="f" for="s-s">한 줄 설명</label><input type="text" id="s-s" value="${esc(s.summary || "")}">
    <label class="f" for="s-r">규칙</label><textarea id="s-r" rows="10" placeholder="- 단문 중심&#10;- 감정은 행동으로">${esc(s.rules)}</textarea>
    <div class="foot"><button class="btn" data-x="no">그만두기</button><button class="btn primary" data-x="ok">저장</button></div>`, (r) => {
    r.addEventListener("click", (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      if (x.dataset.x === "ok") {
        s.name = $("#s-n", r).value.trim() || "내 문체"; s.summary = $("#s-s", r).value.trim(); s.rules = $("#s-r", r).value;
        if (!lib.styles.includes(s)) lib.styles.push(s);
        B.styleId = s.id; save();
      }
      closeSheet(); vBook();
    });
  });
}
function addLedger(mode, model, u, secs, bk = B) {
  const B = bk; if (!B) return;
  const cost = G.costOf(u || {}, model);
  const row = { t: Date.now(), m: mode, md: model, inTok: u.promptTokenCount || 0, ca: u.cachedContentTokenCount || 0, out: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0), cost, s: Math.round(secs) };
  B.ledger.unshift(row); if (B.ledger.length > 60) B.ledger.length = 60;
  B.totals.in += row.inTok; B.totals.cached += row.ca; B.totals.out += row.out; if (cost !== null) B.totals.cost = (B.totals.cost || 0) + cost;
}
function ledgerHTML(b) {
  if (!b.ledger.length) return `<p class="hint">아직 AI를 부른 적이 없어요.</p>`;
  return `<p class="hint">모두 입력 ${fmt(b.totals.in)} (캐시 ${fmt(b.totals.cached)}) · 출력 ${fmt(b.totals.out)} 토큰${b.totals.cost ? ` · 어림 비용 $${b.totals.cost.toFixed(3)}` : ""}</p>
    <table class="ledger"><thead><tr><th>때</th><th>일</th><th>입력</th><th>출력</th></tr></thead><tbody>${b.ledger.slice(0, 20).map((r) => `<tr><td>${typeof r.t === "number" ? hm(r.t) : esc(r.t)}</td><td>${esc(r.m)} · ${esc(G.modelName(r.md))}</td><td>${fmt(r.inTok)}</td><td>${fmt(r.out)}</td></tr>`).join("")}</tbody></table>
    <div class="row-btns end" style="margin-top:8px"><button class="btn small ghost" id="lc">기록 비우기</button></div>`;
}
function bindLedger(b) { const x = $("#lc"); if (x) x.onclick = () => { b.ledger = []; b.totals = { in: 0, cached: 0, out: 0 }; save(); render(); }; }

// ── 개연성 검사 ────────────────────────────────────────────
function vCheck() {
  bar(B.title, `#/b/${B.id}`);
  const ck = B.check;
  view.innerHTML = `<h2>개연성 검사</h2><p class="hint">원고 전체와 설정 카드를 ${esc(G.modelName(prefs.model))}에 보내 인물 동기·설정 모순·복선 회수만 봐요. 원고는 고치지 않아요.</p>
    <div class="row-btns" style="margin:12px 0"><button class="btn primary" id="run">${ck ? "다시 검사" : "검사하기"}</button><span class="hint" id="cp" role="status" aria-live="polite"></span></div>
    <div id="cr">${ck ? checkHTML(ck) : ""}</div>`;
  $("#run").onclick = async () => {
    if (needKey()) return;
    const q = C.buildCheck(B);
    if (!B.chapters.some((c) => c.body.trim())) return toast("원고가 비었어요");
    $("#run").disabled = true; $("#cp").textContent = "검사 중… 긴 원고는 몇 분 걸려요." + (q.cut ? " (너무 길어 끝부분만 보내요)" : "");
    try {
      const t0 = Date.now();
      const r = await G.callJSON(prefs.model, q.prompt, cfg(), q.schema);
      addLedger("개연성 검사", prefs.model, r.u, (Date.now() - t0) / 1000);
      B.check = { at: Date.now(), cut: q.cut, items: Array.isArray(r.value) ? r.value : [] }; save();
      if (route.name === "check") vCheck();
    } catch (e) { $("#cp").textContent = friendlyErr(e); $("#run").disabled = false; }
  };
  $$("[data-go]").forEach((a) => a.onclick = () => {
    const loc = a.dataset.go, n = C.chapterNo(loc);
    const ch = B.chapters.find((c) => (n && C.chapterNo(c.title) === n) || (loc && c.title && loc.includes(c.title)));
    if (!ch) return toast("그 화를 찾지 못했어요");
    const q = a.dataset.q; if (q) { const at = ch.body.indexOf(q); if (at > -1) pendingSel = [at, at + q.length]; }
    go(`#/b/${B.id}/c/${ch.id}`);
  });
}
function checkHTML(ck) {
  if (!ck.items.length) return `<p class="empty">${hm(ck.at)} 검사: 걸리는 곳이 없었어요.</p>`;
  const items = [...ck.items].sort((a, b) => (a["심각도"] === "치명" ? 0 : 1) - (b["심각도"] === "치명" ? 0 : 1));
  return `<p class="hint">${hm(ck.at)} 검사 · ${items.length}곳${ck.cut ? " · 끝부분만 봄" : ""}</p>` + items.map((it) => `<div class="check-item">
    <div class="row-btns"><span class="sev ${it["심각도"] === "치명" ? "big" : ""}">${esc(it["심각도"] || "")}</span><span class="badge">${esc(it["기준"] || "")}</span><button class="btn ghost small" data-go="${esc(it["위치"] || "")}" data-q="${esc(it["인용"] || "")}">${esc(it["위치"] || "위치 모름")} ›</button></div>
    ${it["인용"] ? `<p><q>${esc(it["인용"])}</q></p>` : ""}<p>${esc(it["문제"] || "")}</p>${it["고칠방법"] ? `<p class="hint">고칠 방법: ${esc(it["고칠방법"])}</p>` : ""}</div>`).join("");
}

// ── 앱 설정 ───────────────────────────────────────────────
const SF_OPTS = [["OFF", "끔"], ["BLOCK_NONE", "막지 않음"], ["BLOCK_ONLY_HIGH", "높음만 막기"], ["BLOCK_MEDIUM_AND_ABOVE", "중간부터 막기"], ["BLOCK_LOW_AND_ABOVE", "낮음부터 막기"]];
let setBack = ""; // 새 책을 만들다 왔으면 그리로 돌아간다
function vSet() {
  bar("앱 설정", setBack ? setBack : lib.cur && findBook(lib.cur) ? `#/b/${lib.cur}` : "#/");
  const opt = (list, v) => list.map(([a, b]) => `<option value="${a}" ${String(v) === String(a) ? "selected" : ""}>${b}</option>`).join("");
  const mopts = (v) => G.modelList().map((m) => `<option value="${m.id}" ${v === m.id ? "selected" : ""}>${esc(m.name)} (${esc(m.id)})</option>`).join("");
  view.innerHTML = `
    <div class="row-btns"><button class="btn" id="look">글자와 화면 바꾸기</button></div>
    <h3>Gemini 키</h3>
    <label class="f" for="gway">어느 돈으로 쓸까요</label><select id="gway">${opt([["", "AI Studio 키"], ["1", "구글 크레딧 (Vertex)"]], prefs.credit ? "1" : "")}</select>
    ${prefs.credit ? `<input type="password" id="ckey" value="${esc(prefs.ckey)}" placeholder="크레딧 키 붙여 넣기" autocomplete="off" aria-label="구글 크레딧 키" style="margin-top:8px">
    <p class="hint">구글 클라우드 크레딧에서 빠져요. ${G.CREDIT_END}부터는 카드로 청구되지 않게 앱이 멈춰요. AI Studio 키는 지우지 않고 남겨 둬요.</p>` : `
    <input type="password" id="key" value="${esc(prefs.key)}" placeholder="AIza…" autocomplete="off" aria-label="Gemini API 키" style="margin-top:8px">
    <p class="hint">키는 <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>에서 받아요. Google로만 보내요.</p>`}
    <h3>오픈라우터 키</h3>
    <input type="password" id="okey" value="${esc(prefs.orKey)}" placeholder="sk-or-…" autocomplete="off" aria-label="오픈라우터 API 키">
    <p class="hint">Claude·GPT·DeepSeek 같은 다른 회사 모델을 이 키 하나로 써요. 오픈라우터로만 보내요. 키는 <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">오픈라우터</a>에서 받아요.</p>
    <label class="check"><input type="checkbox" id="ksave" ${prefs.save ? "checked" : ""}> 이 기기에 키 저장하기 (모든 키)</label>
    <p class="hint">키는 이 폰에만 둬요. 저장을 끄면 앱을 닫을 때 잊어요.</p>
    <h3>오픈라우터 모델</h3>
    <ul class="list" id="orpick"></ul>
    <div class="row-btns" style="margin-top:8px"><button class="btn small" id="orl">모델 찾아 더하기</button><span class="hint" id="orls"></span></div>
    <div id="orfind" hidden><input type="search" id="orq" placeholder="이름으로 찾기 (예: claude, deepseek)" aria-label="오픈라우터 모델 찾기" style="margin-top:8px"><ul class="list" id="orres" style="margin-top:8px"></ul></div>
    <h3>모델</h3>
    <label class="f" for="mdl">쓰기 모델</label><select id="mdl">${mopts(prefs.model)}</select>
    <label class="f" for="hlp">요약·카드 제안 모델 (싸고 빠른 것)</label><select id="hlp">${mopts(prefs.helper)}</select>
    <div class="row-btns" style="margin-top:8px"><button class="btn small" id="ml">키로 모델 목록 새로 불러오기</button><span class="hint" id="mls"></span></div>
    <div class="two"><div><label class="f" for="thk">생각 깊이</label><select id="thk">${opt([["auto", "모델에 맡김"], ["low", "얕게"], ["high", "깊게"]], prefs.think)}</select></div>
      <div><label class="f" for="tmp">온도 (0~2)</label><input type="number" id="tmp" min="0" max="2" step="0.05" value="${prefs.temp}"></div></div>
    <label class="f" for="mt">한 번에 받을 최대 토큰</label><input type="number" id="mt" min="1024" step="1024" value="${prefs.maxTok}">
    <label class="check"><input type="checkbox" id="th" ${prefs.thought ? "checked" : ""}> 생각 요약도 받아 보기</label>
    <details class="grp"><summary>앞 화 보내기·막혔을 때·생각하는 법</summary>
    <h3>앞 화를 보내는 법</h3>
    <select id="snd" aria-label="앞 화를 보내는 법">${opt([["all", "전부 보내기 (같은 앞부분은 캐시로 싸져요)"], ["recap", "옛 화는 요약, 최근 몇 화만 원문"], ["tail", "끝부분만 보내기"]], prefs.send)}</select>
    <div class="two"><div><label class="f" for="kp">원문으로 보낼 최근 화 수</label><input type="number" id="kp" min="1" max="20" value="${prefs.keep}"></div>
      <div><label class="f" for="tl">끝부분 글자 수</label><input type="number" id="tl" min="5000" step="5000" value="${prefs.tail}"></div></div>
    <h3>막혔을 때</h3>
    <label class="check"><input type="checkbox" id="au" ${prefs.auto ? "checked" : ""}> 거절·막힘이면 알아서 다시 쓰기 (필터 풀기 → 다른 모델 → 끝부분만, 최대 ${C.AUTO_MAX}번)</label>
    <label class="check"><input type="checkbox" id="sg" ${prefs.suggest ? "checked" : ""}> 화를 넣으면 설정 카드에 더할 것 찾아 주기</label>
    <details style="margin-top:6px"><summary class="hint" style="min-height:44px;display:flex;align-items:center">안전 필터 (4칸)</summary>
      ${G.CATS.map((c, i) => `<label class="f" for="sf${i}">${C.SF_NAME[c]}</label><select id="sf${i}" data-sf="${i}">${opt(SF_OPTS, prefs.sf[i])}</select>`).join("")}</details>
    <h3>생각하는 법</h3>
    <p class="hint">본문을 쓰기 전에 AI가 어떤 순서로 생각할지 정해요. 화 화면에서 골라 써요.</p>
    <ul class="list" style="margin-top:8px">${mindList().map((m) => `<li><button class="item" data-m="${m.id}"><b>${esc(m.name)}</b><small>${esc(m.rules.replace(/\s+/g, " ").slice(0, 60))}</small></button></li>`).join("")}</ul>
    <div class="row-btns" style="margin-top:8px"><button class="btn small" id="nm">+ 내 방식</button></div>
    </details>
    <h3>서재 백업</h3>
    <div class="row-btns"><button class="btn" id="ex">서재 내보내기</button><button class="btn" id="im">백업 가져오기</button><input type="file" id="imf" accept=".json,application/json" hidden></div>
    <p class="hint">옛 집필방 백업(서재 내보내기, 한 권 백업)도 가져올 수 있어요.</p>
    <div class="row-btns" style="margin-top:8px"><button class="btn small" id="old">옛 집필방 서재 다시 가져오기</button><a class="btn small ghost" href="옛판.html">옛 집필방 열기</a></div>
    <p class="hint">처음 열 때 옛 집필방의 책을 옮겨 왔어요. 옛 자료는 지우지 않았어요. 옛 화면에서 더 쓴 게 있으면 "다시 가져오기"로 책을 더해요.</p>
    <p class="hint" style="margin-top:24px">집필방 v3.5 · 저장: ${storeInfo}</p>`;
  const bind = (id, k, f = (v) => v) => { $("#" + id).onchange = (e) => { prefs[k] = f(e.target.type === "checkbox" ? e.target.checked : e.target.value); savePrefs(); }; };
  $("#look").onclick = typeSheet;
  $("#gway").onchange = (e) => { prefs.credit = !!e.target.value; savePrefs(); vSet(); $("#gway").focus(); };
  if (prefs.credit) $("#ckey").oninput = (e) => { prefs.ckey = C.cleanKey(e.target.value); savePrefs(); };
  else $("#key").oninput = (e) => { prefs.key = C.cleanKey(e.target.value); savePrefs(); };
  $("#okey").oninput = (e) => { prefs.orKey = C.cleanKey(e.target.value); savePrefs(); };
  paintOR();
  $("#orl").onclick = async () => {
    $("#orls").textContent = "불러오는 중…";
    try { orAll = await G.loadORModels(prefs.orKey); $("#orls").textContent = `${orAll.length}개`; $("#orfind").hidden = false; paintOR(); $("#orq").focus(); }
    catch (e) { $("#orls").textContent = friendlyErr(e); }
  };
  $("#orq").oninput = (e) => { orQuery = e.target.value; paintOR(); };
  bind("ksave", "save"); bind("mdl", "model"); bind("hlp", "helper"); bind("thk", "think"); bind("tmp", "temp", Number); bind("mt", "maxTok", Number);
  bind("th", "thought"); bind("snd", "send"); bind("kp", "keep", Number); bind("tl", "tail", Number); bind("au", "auto"); bind("sg", "suggest");
  $$("[data-sf]").forEach((s) => s.onchange = () => { prefs.sf[+s.dataset.sf] = s.value; savePrefs(); });
  $("#ml").onclick = async () => {
    if (prefs.credit) return toast("크레딧 길에서는 목록을 못 불러와요. 카본·네온·아르곤·플래시를 써 주세요", 4000);
    if (!prefs.key) return toast("앱 설정에서 Gemini 키를 먼저 넣어 주세요");
    $("#mls").textContent = "불러오는 중…";
    try { const l = await G.loadModels(prefs.key); prefs.models = l; savePrefs(); vSet(); toast(`모델 ${l.length}개를 불러왔어요`); }
    catch (e) { $("#mls").textContent = friendlyErr(e); }
  };
  $$("[data-m]").forEach((b) => b.onclick = () => mindSheet(mindOf(b.dataset.m)));
  $("#nm").onclick = () => mindSheet(null);
  $("#ex").onclick = async () => { await S.flush(); download(`jipilbang-seojae-${today()}.json`, S.exportLib(lib, prefs), "application/json"); };
  $("#im").onclick = () => $("#imf").click();
  $("#imf").onchange = (e) => {
    const f = e.target.files[0]; if (!f) return; e.target.value = "";
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const got = S.readBackup(JSON.parse(rd.result), f.name);
        const n = S.addBooks(lib, got);
        if (got.prefs && got.prefs.key && !prefs.key) { prefs.key = got.prefs.key; prefs.save = !!got.prefs.save; savePrefs(); }
        if (got.prefs && got.prefs.ckey && !prefs.ckey) { prefs.ckey = got.prefs.ckey; prefs.credit = !!got.prefs.credit; prefs.save = !!got.prefs.save; savePrefs(); }
        if (got.prefs && got.prefs.orKey && !prefs.orKey) { prefs.orKey = got.prefs.orKey; prefs.save = !!got.prefs.save; savePrefs(); }
        save(); toast(`${n}권을 서재에 더했어요`); go("#/");
      } catch (err) { toast("백업 파일을 읽지 못했어요: " + err.message, 5000); }
    };
    rd.readAsText(f);
  };
  $("#old").onclick = async () => {
    const got = await S.reloadOld();
    if (!got) return toast("옛 집필방 자료를 찾지 못했어요");
    if (!(await confirmSheet(`옛 집필방의 책 ${got.books.length}권을 서재에 더할까요?`, "지금 서재의 책은 그대로 두고, 같은 책이면 \"(가져옴)\"을 붙여 따로 더해요.", "더하기"))) return;
    const n = S.addBooks(lib, got); save(); toast(`${n}권을 더했어요`); go("#/");
  };
}
function mindSheet(m) {
  const builtin = m && MINDS[m.id];
  openSheet(`<h2 id="sheet-h">${m ? esc(m.name) : "내 생각하는 법"}</h2>
    ${builtin ? "" : `<label class="f" for="m-n">이름</label><input type="text" id="m-n" value="${esc(m ? m.name : "")}" autofocus>`}
    <label class="f" for="m-r">지침</label><textarea id="m-r" rows="10">${esc(m ? m.rules : "")}</textarea>
    <div class="foot">${builtin && prefs.mindEdits[m.id] !== undefined ? `<button class="btn" data-x="reset">처음 글로</button>` : ""}${m && !builtin ? `<button class="btn danger" data-x="del">지우기</button>` : ""}<span class="grow"></span><button class="btn" data-x="no">그만두기</button><button class="btn primary" data-x="ok">저장</button></div>`, (r) => {
    r.addEventListener("click", (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      const a = x.dataset.x;
      if (a === "reset") delete prefs.mindEdits[m.id];
      if (a === "del") { prefs.myMinds = prefs.myMinds.filter((y) => y.id !== m.id); if (prefs.mind === m.id) prefs.mind = "off"; }
      if (a === "ok") {
        const rules = $("#m-r", r).value;
        if (builtin) prefs.mindEdits[m.id] = rules;
        else if (m) { const y = prefs.myMinds.find((z) => z.id === m.id); y.name = $("#m-n", r).value.trim() || y.name; y.rules = rules; }
        else prefs.myMinds.push({ id: "my_" + C.uid(), name: $("#m-n", r).value.trim() || "내 방식", rules });
      }
      if (a !== "no") savePrefs();
      closeSheet(); vSet();
    });
  });
}

// 오픈라우터 모델 고르기: 고른 목록, 찾은 목록, 모델 고르는 칸 두 개를 다시 그린다
let orAll = null, orQuery = "";
const usd = (v) => (v == null ? "?" : v === 0 ? "무료" : "$" + (v < 1 ? v.toFixed(3) : v.toFixed(2)));
const orLine = (m) => `${m.out ? "출력 " + fmt(m.out) + " · " : ""}입력 ${usd(m.pi)} / 출력 ${usd(m.po)} (100만 토큰)`;
function paintOR() {
  const pick = $("#orpick"); if (!pick) return;
  const have = new Set((prefs.orModels || []).map((m) => m.id));
  pick.innerHTML = have.size
    ? prefs.orModels.map((m) => `<li><button class="item" data-ordel="${esc(m.id)}"><b>${esc(m.name)}</b><small>${esc(m.id)} · ${esc(orLine(m))} · 누르면 빼요</small></button></li>`).join("")
    : `<li class="hint">아직 고른 모델이 없어요. 키를 넣고 "모델 찾아 더하기"를 눌러 주세요.</li>`;
  const res = $("#orres");
  if (res && orAll) {
    const q = orQuery.trim().toLowerCase();
    const hit = orAll.filter((m) => !have.has(m.id) && (!q || (m.id + " " + m.name).toLowerCase().includes(q))).slice(0, 30);
    res.innerHTML = hit.length ? hit.map((m) => `<li><button class="item" data-oradd="${esc(m.id)}"><b>${esc(m.name)}</b><small>${esc(m.id)} · ${esc(orLine(m))} · 누르면 더해요</small></button></li>`).join("") : `<li class="hint">맞는 모델이 없어요.</li>`;
  }
  $$("[data-ordel]").forEach((b) => b.onclick = () => { prefs.orModels = prefs.orModels.filter((m) => m.id !== b.dataset.ordel); orChanged(); });
  $$("[data-oradd]").forEach((b) => b.onclick = () => { const m = orAll.find((x) => x.id === b.dataset.oradd); if (m) { prefs.orModels = [...(prefs.orModels || []), m]; orChanged(); toast(`${m.name}을(를) 더했어요. 위 "쓰기 모델"에서 고르면 써요`); } });
}
function orChanged() {
  G.setORModels(prefs.orModels); savePrefs(); paintOR();
  const mopts = (v) => G.modelList().map((m) => `<option value="${esc(m.id)}" ${v === m.id ? "selected" : ""}>${esc(m.name)} (${esc(m.id)})</option>`).join("");
  if ($("#mdl")) $("#mdl").innerHTML = mopts(prefs.model);
  if ($("#hlp")) $("#hlp").innerHTML = mopts(prefs.helper);
}

// ── 시작 ──────────────────────────────────────────────────
let storeInfo = "";
async function boot() {
  prefs = S.loadPrefs(); if (!prefs.theme) prefs.theme = prefs.night ? "night" : "auto";
  if (Array.isArray(prefs.models) && prefs.models.length) G.setModels(prefs.models);
  G.setORModels(prefs.orModels);
  const got = await S.loadLib();
  lib = got.lib;
  storeInfo = got.idb ? "이 기기(IndexedDB)" : "이 기기(localStorage, 용량 작음)";
  if (got.from === "v2" || got.from === "v1") {
    lib.books.forEach((b) => { if (!b.target && prefs.target) b.target = prefs.target; });
    S.saveLib(lib); await S.flush();
    setTimeout(() => toast(`옛 집필방의 책 ${lib.books.length}권을 화별로 나눠 옮겼어요. 옛 자료는 그대로 있어요.`, 6000), 300);
  }
  if (!location.hash && lib.cur && findBook(lib.cur)) history.replaceState(null, "", `#/b/${lib.cur}`);
  render();
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
}
boot();
