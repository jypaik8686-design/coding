// 집필방 v3 — 화면과 상관없는 계산만 모은 곳. node로도 시험한다(core.test.mjs).
import { SKELETON, STYLE_GUARD } from "./presets.js";

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const now = () => Date.now();
export const fmt = (n) => Number(n || 0).toLocaleString("ko-KR");
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function hash32(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
/** 공백 뺀 글자 수(공미포) */
export const noSpace = (s) => String(s || "").replace(/\s+/g, "").length;

// ── 책 모양 ────────────────────────────────────────────────
export function newChapter(title = "", body = "") {
  return { id: uid(), title, body, updated: now(), vers: [] };
}
export function newBook(title = "새 책", from = null) {
  return {
    id: uid(), title, created: now(), updated: now(),
    sys: from ? from.sys : SKELETON, styleId: from ? from.styleId || "" : "",
    target: from ? from.target || 0 : 0,
    chapters: [], cards: [], recaps: {}, drafts: {},
    ledger: [], totals: { in: 0, cached: 0, out: 0 }, check: null, readPos: null,
  };
}
export function fixBook(b) {
  b.id = b.id || uid();
  b.title = b.title || "이름 없는 책";
  b.created = b.created || now(); b.updated = b.updated || now();
  if (typeof b.sys !== "string") b.sys = SKELETON;
  b.styleId = b.styleId || "";
  b.target = +b.target || 0;
  b.chapters = Array.isArray(b.chapters) ? b.chapters.filter(Boolean) : [];
  b.chapters.forEach((c) => { c.id = c.id || uid(); c.title = c.title || ""; c.body = c.body || ""; c.vers = Array.isArray(c.vers) ? c.vers : []; c.updated = c.updated || now(); });
  b.cards = Array.isArray(b.cards) ? b.cards.filter(Boolean) : [];
  b.cards.forEach((c) => { c.id = c.id || uid(); c.kind = c.kind || "설정"; c.name = c.name || ""; c.alias = c.alias || ""; c.text = c.text || ""; c.mode = ["auto", "always", "never"].includes(c.mode) ? c.mode : "auto"; });
  b.recaps = b.recaps && typeof b.recaps === "object" ? b.recaps : {};
  b.drafts = b.drafts && typeof b.drafts === "object" ? b.drafts : {};
  b.ledger = Array.isArray(b.ledger) ? b.ledger : [];
  b.totals = b.totals || { in: 0, cached: 0, out: 0 };
  b.check = b.check && Array.isArray(b.check.items) ? b.check : null;
  return b;
}

// ── 옛 원고(한 덩어리)를 화로 나누기 ─────────────────────────
// 줄 첫머리가 "1화", "제3화", "## 12화" 꼴이면 화 제목 (옛 집필방과 같은 규칙)
const EP_RE = /^[ \t]*[#*]*[ \t]*(?:제[ \t]*)?\d{1,4}[ \t]*화(?=[ \t.:：,)\]-]|$).*$/gm;
export function splitManuscript(ms) {
  ms = String(ms || "").replace(/\r\n?/g, "\n");
  const heads = [];
  let m;
  EP_RE.lastIndex = 0;
  while ((m = EP_RE.exec(ms))) { heads.push({ at: m.index, line: m[0] }); if (m[0] === "") EP_RE.lastIndex++; }
  const out = [];
  if (!heads.length) { if (ms.trim()) out.push({ title: "원고 전체", body: ms.trim() }); return out; }
  const pre = ms.slice(0, heads[0].at).trim();
  if (pre) out.push({ title: "앞부분", body: pre });
  heads.forEach((h, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].at : ms.length;
    const body = ms.slice(h.at + h.line.length, end).trim();
    out.push({ title: h.line.replace(/[#*]/g, "").trim().slice(0, 60), body });
  });
  return out;
}

// ── 옛 집필방 데이터 옮기기 ──────────────────────────────────
// 옛 책: {id,title,texts:{sys,bible,ms,order,outline,...},styleId,ledger,totals,recaps,checkLast,history,versions}
export function bookFromV2(old) {
  const t = old.texts || {};
  const b = newBook(old.title || guessTitle(t.bible) || "내 책");
  b.id = old.id || b.id;
  b.created = old.created || now(); b.updated = old.updated || now();
  b.sys = typeof t.sys === "string" && t.sys.trim() ? t.sys : SKELETON;
  b.styleId = old.styleId || "";
  b.chapters = splitManuscript(t.ms).map((e) => newChapter(e.title, e.body));
  if ((t.bible || "").trim()) {
    b.cards.push({ id: uid(), kind: "설정", name: "옛 설정집", alias: "", text: t.bible.trim(), mode: "always" });
  }
  b.ledger = Array.isArray(old.ledger) ? old.ledger.slice(0, 40) : [];
  if (old.totals) b.totals = { in: old.totals.in || 0, cached: old.totals.cached || 0, out: old.totals.out || 0 };
  // 남은 지시·개요는 마지막 화 작업대로
  const last = b.chapters[b.chapters.length - 1];
  if (last && ((t.order || "").trim() || (t.outline || "").trim())) {
    b.drafts[last.id] = { order: (t.order || "").trim(), outline: (t.outline || "").trim(), takes: [] };
  }
  if (old.checkLast && Array.isArray(old.checkLast.items)) b.check = old.checkLast;
  // 옛 원고 판 기록(통째 원고)은 버리지 않고 맨 처음 화에 남길 수 없어서, 책 단위 보관으로 둔다
  if (Array.isArray(old.versions) && old.versions.length) b.oldVersions = old.versions.slice(0, 5);
  return fixBook(b);
}
export function guessTitle(bible) {
  const m = String(bible || "").match(/^\s*(?:제목|작품명)\s*[:：]\s*(.+)$/m);
  return m ? m[1].trim().slice(0, 30) : "";
}
/** 옛 서재 {books,cur,styles} 또는 옛 한 권짜리 {texts} → 새 서재 */
export function libFromOld(old) {
  const lib = { v: 3, books: [], cur: null, styles: [] };
  if (old && Array.isArray(old.books)) {
    lib.books = old.books.map(bookFromV2);
    lib.styles = Array.isArray(old.styles) ? old.styles : [];
    lib.cur = old.cur && lib.books.some((b) => b.id === old.cur) ? old.cur : null;
  } else if (old && old.texts) {
    lib.books = [bookFromV2({ ...old, title: guessTitle(old.texts.bible) || "내 책" })];
  }
  return lib;
}

// ── 화 번호 ────────────────────────────────────────────────
const NUM_RE = /^([ \t]*(?:제[ \t]*)?)(\d{1,4})([ \t]*화)/;
export function chapterNo(title) { const m = String(title).match(NUM_RE); return m ? +m[2] : 0; }
export function nextTitle(book) {
  const nums = book.chapters.map((c) => chapterNo(c.title)).filter(Boolean);
  return (nums.length ? Math.max(...nums) + 1 : book.chapters.length + 1) + "화";
}
/** 번호가 있는 화만 1화부터 다시 매긴다. 바뀐 개수를 돌려준다 */
export function renumber(book) {
  let n = 0, changed = 0;
  book.chapters.forEach((c) => {
    if (!NUM_RE.test(c.title)) return;
    n++;
    const t = c.title.replace(NUM_RE, (_, a, __, z) => a + n + z);
    if (t !== c.title) { c.title = t; changed++; }
  });
  return changed;
}

// ── 판 기록 (화마다) ───────────────────────────────────────
export const VER_MAX = 15;
export function snapshot(ch, label) {
  if (!ch.body.trim()) return;
  if (ch.vers[0] && ch.vers[0].body === ch.body) return;
  ch.vers.unshift({ at: now(), label, body: ch.body });
  if (ch.vers.length > VER_MAX) ch.vers.length = VER_MAX;
}
/** 책 전체 판 기록이 limit 글자를 넘으면 오래된 것부터 버린다 */
export function pruneVersions(book, limit = 3000000) {
  const all = [];
  book.chapters.forEach((c) => c.vers.forEach((v) => all.push({ c, v })));
  let total = all.reduce((s, x) => s + x.v.body.length, 0);
  all.sort((a, b) => a.v.at - b.v.at);
  for (const x of all) {
    if (total <= limit) break;
    x.c.vers = x.c.vers.filter((v) => v !== x.v);
    total -= x.v.body.length;
  }
}

// ── 설정 카드 고르기 (Novelcrafter 방식: 늘 넣기 + 이름이 나온 것) ──
export function cardNames(card) {
  return [card.name, ...String(card.alias || "").split(/[,，、\n]/)].map((s) => s.trim()).filter((s) => s.length >= 1);
}
/** text 안에 이름·다른 이름이 나온 카드 + 늘 넣기 카드. manual = {on:[id], off:[id]} */
export function pickCards(cards, text, manual = {}) {
  const on = new Set(manual.on || []), off = new Set(manual.off || []);
  const out = [];
  for (const c of cards) {
    if (!c.text.trim() && !c.name.trim()) continue;
    let why = "";
    if (off.has(c.id)) why = "";
    else if (on.has(c.id)) why = "직접";
    else if (c.mode === "always") why = "늘";
    else if (c.mode === "never") why = "";
    else if (cardNames(c).some((n) => text.includes(n))) why = "나옴";
    if (why) out.push({ card: c, why });
  }
  return out;
}
export function cardsBlock(picked) {
  if (!picked.length) return "(이번에 걸리는 설정 카드 없음)";
  return picked.map(({ card: c }) => {
    const al = cardNames(c).slice(1);
    return `■ [${c.kind}] ${c.name}${al.length ? " (다른 이름: " + al.join(", ") + ")" : ""}\n${c.text.trim()}`;
  }).join("\n\n");
}

// ── 보내는 꼴: 대화형(시스템 지시 + 화마다 주고받은 대화) ──────────
export const turn = (role, text) => ({ role, parts: [{ text }] });
const ask = (title) => (title === "앞부분" || title === "원고 전체" || !title ? "이야기를 써라." : `「${title}」를 써라.`);

/**
 * 앞 화들을 대화로 바꾼다.
 * send: 'all'(전부, 캐시) | 'recap'(옛 화는 요약 + 최근 keep화 원문) | 'tail'(끝 tail자만)
 * recaps: {chId: {h, text}}
 */
export function priorTurns(chapters, { send = "all", keep = 3, tail = 60000, recaps = {} } = {}) {
  const prev = chapters.filter((c) => c.body.trim());
  if (!prev.length) return { turns: [], note: "앞 화 없음" };
  if (send === "tail") {
    const all = prev.map((c) => (c.title ? c.title + "\n\n" : "") + c.body.trim()).join("\n\n");
    if (all.length > tail) {
      let cut = all.length - tail;
      const nl = all.indexOf("\n", cut);
      if (nl > -1 && nl - cut < 2000) cut = nl + 1;
      return {
        turns: [turn("user", `지금까지 쓴 원고의 끝부분을 보여 줘라. (앞 ${fmt(cut)}자는 생략. 앞 내용은 설정 카드를 따른다)`), turn("model", all.slice(cut).trim())],
        note: `앞 화는 끝 ${fmt(tail)}자만`,
      };
    }
  }
  if (send === "recap" && prev.length > keep) {
    const old = prev.slice(0, prev.length - keep), recent = prev.slice(prev.length - keep);
    const lines = old.map((c) => {
      const r = recaps[c.id];
      return r && r.h === hash32(c.body.trim()) ? `■ ${c.title}\n${r.text.trim()}` : `■ ${c.title}\n${c.body.trim()}`;
    });
    return {
      turns: [turn("user", "지금까지 쓴 앞 화들을 화마다 요약해라."), turn("model", lines.join("\n\n"))]
        .concat(recent.flatMap((c) => [turn("user", ask(c.title)), turn("model", c.body.trim())])),
      note: `옛 ${old.length}화는 요약, 최근 ${recent.length}화는 원문`,
    };
  }
  return { turns: prev.flatMap((c) => [turn("user", ask(c.title)), turn("model", c.body.trim())]), note: `앞 ${prev.length}화 전부(캐시)` };
}
/** 요약이 빠졌거나 낡은 화 */
export function staleRecaps(chapters, recaps, keep) {
  const prev = chapters.filter((c) => c.body.trim());
  if (prev.length <= keep) return [];
  return prev.slice(0, prev.length - keep).filter((c) => !recaps[c.id] || recaps[c.id].h !== hash32(c.body.trim()));
}

export function styleBlock(style) {
  return style ? `\n\n【문체 — ${style.name}】\n${STYLE_GUARD}${style.rules}` : "";
}
export function mindBlock(mind, forOutline = false) {
  const r = mind && (mind.rules || "").trim();
  if (!r) return "";
  return forOutline
    ? `\n\n【생각하는 법 — ${mind.name}】\n이번에는 아래 지침대로 생각한 것을 개요에 녹여라.\n${r}`
    : `\n\n【생각하는 법 — ${mind.name}】\n본문을 쓰기 전에 생각하는 단계에서 아래 지침대로 생각하라. 그 생각은 답에 쓰지 마라.\n${r}`;
}

/**
 * 한 화를 쓰는 요청 꼴. mode: 'write'(이 화를 새로) | 'continue'(본문 끝에서 이어) | 'outline'(개요만)
 * 돌려주는 것: {system, contents, cards:[{card,why}], note}
 */
export function buildWrite({ book, chapter, index, mode = "write", order = "", outline = "", style = null, mind = null, send = {}, manual = {}, prevTail = 3000 }) {
  const idx = index ?? book.chapters.indexOf(chapter);
  const before = book.chapters.slice(0, idx < 0 ? book.chapters.length : idx);
  const prior = priorTurns(before, { ...send, recaps: book.recaps });
  const prevText = before.map((c) => c.body).join("\n").slice(-prevTail);
  const scan = [chapter.title, order, outline, mode === "continue" ? chapter.body.slice(-prevTail) : "", prevText].join("\n");
  const cards = pickCards(book.cards, scan, manual);
  const system = book.sys.trim() + "\n\n【설정 카드 — 이번 화에 걸리는 것】\n" + cardsBlock(cards);
  let contents = prior.turns.slice();
  let instr = "";
  const tgt = book.target > 0 ? `\n분량은 공백 포함 ${fmt(book.target)}자 이상으로 써라. 분량을 채우려고 요약하거나 장면을 건너뛰지 말고, 이야기를 계속 전개하라.` : "";
  if (mode === "continue" && chapter.body.trim()) {
    contents.push(turn("user", ask(chapter.title)), turn("model", chapter.body.trim()));
    instr = `방금 쓴 「${chapter.title}」의 마지막 문장 뒤부터 이어서 써라. 처음부터 다시 쓰지 말고 이어지는 부분만 출력하라.` + (order.trim() ? "\n" + order.trim() : "");
  } else if (mode === "outline") {
    instr = `「${chapter.title}」를 쓰기 전에 이 화의 개요만 써라.` + (order.trim() ? "\n" + order.trim() : "") +
      "\n\n지금은 본문을 쓰지 마라. 장면 3~6개를 번호로 적고, 장면마다 1~2줄(누가·어디서·무엇을 하고 어떻게 끝나는지). 앞 화에서 이어지는 고리와 이번 화의 끝 장면을 꼭 넣어라. 개요 말고 다른 말은 쓰지 마라.";
  } else {
    instr = `「${chapter.title}」를 써라. 화 제목은 다시 쓰지 말고 본문만 써라. 첫 문장부터 장면으로 시작한다 — 서론·요약·작가의 말 금지.` + (order.trim() ? "\n" + order.trim() : "") + tgt;
    if (outline.trim()) instr += "\n\n【이번 화 개요 — 이 순서와 내용대로 쓴다】\n" + outline.trim();
  }
  const last = (styleBlock(style) + mindBlock(mind, mode === "outline") + "\n\n【지시】\n" + instr).replace(/^\s+/, "");
  contents.push(turn("user", last));
  return { system, contents, cards, note: prior.note };
}

/** 고른 부분만 다시 쓰기 (한 덩어리 요청) */
export function buildRewrite({ book, chapter, start, end, how = "", style = null }) {
  const text = chapter.body, sel = text.slice(start, end);
  const before = text.slice(Math.max(0, start - 2500), start), after = text.slice(end, end + 1500);
  const cards = pickCards(book.cards, before + sel + after);
  return {
    sel,
    prompt: "너는 이 소설의 작가다. 【앞】과 【뒤】 사이에 들어갈 【다시 쓸 부분】만 새로 써라.\n" +
      "- 앞뒤와 문장이 자연스럽게 이어지게. 인물·설정은 설정 카드를 따른다.\n" +
      "- 바꾸는 방향: " + (how.trim() || "뜻과 사건은 그대로 두고 문장을 더 낫게") + "\n" +
      "- 출력은 바꾼 부분의 본문만. 설명, 따옴표로 감싸기, 【앞】·【뒤】 되풀이 금지.\n\n" +
      "【설정 카드】\n" + cardsBlock(cards) + styleBlock(style) +
      "\n\n【앞】\n" + before + "\n\n【다시 쓸 부분】\n" + sel + "\n\n【뒤】\n" + after,
  };
}
/** 다시 쓴 글에 고른 부분 앞뒤 빈칸을 되살린다 */
export function keepEdges(sel, nt) {
  nt = String(nt || "").trim();
  return nt ? sel.match(/^\s*/)[0] + nt + sel.match(/\s*$/)[0] : "";
}

/** 화를 붙인 뒤 새 설정 뽑기 (카드 꼴로) */
export function buildCardSuggest(book, text) {
  const known = book.cards.map((c) => `- [${c.kind}] ${c.name}: ${c.text.replace(/\s+/g, " ").slice(0, 160)}`).join("\n") || "(없음)";
  return "아래 [있는 설정 카드]와 [새 원고]를 견주어, 새 원고에서 처음 나왔거나 바뀐 것 가운데 다음 화를 쓸 때 기억해야 할 것만 뽑아라.\n" +
    "- 뽑을 것: 새 인물(이름·관계·특징), 새 고유명사·장소·물건·세력, 인물의 상태·관계 변화, 새로 생긴 약속·비밀·떡밥, 날짜·금액·나이 같은 숫자.\n" +
    "- 이미 있는 카드에 덧붙일 내용이면 name을 그 카드 이름과 똑같이 쓴다. 같은 뜻이 이미 있으면 빼라. 원고에 없는 것을 지어내지 마라.\n" +
    "- kind는 인물·장소·물건·세력·설정·사건·떡밥 가운데 하나, name은 짧은 이름, text는 한두 줄. 이름·숫자는 원문 표기 그대로. 없으면 빈 배열.\n\n" +
    "【있는 설정 카드】\n" + known + "\n\n【새 원고】\n" + text;
}
/** 긴 설정 글을 카드로 나누기 */
export function buildCardSplit(text) {
  return "아래 소설 설정 글을 설정 카드로 나눠라. 카드 하나는 인물 한 명, 장소 하나, 물건 하나, 세력 하나, 규칙(설정) 하나, 사건 하나, 떡밥 하나다.\n" +
    "- kind는 인물·장소·물건·세력·설정·사건·떡밥 가운데 하나. name은 짧은 이름(원문 표기 그대로), alias는 원문에 나온 다른 이름·호칭을 쉼표로(없으면 빈 칸).\n" +
    "- text는 원문 내용을 빠짐없이 옮긴다. 줄이거나 지어내지 마라. 어느 카드에도 안 맞는 글은 kind '설정', name '기타'에 모은다.\n\n【설정 글】\n" + text;
}
export const CARD_SCHEMA = { type: "ARRAY", items: { type: "OBJECT", properties: { kind: { type: "STRING" }, name: { type: "STRING" }, alias: { type: "STRING" }, text: { type: "STRING" } }, required: ["kind", "name", "text"] } };

/** 제안을 카드에 넣는다: 같은 이름 카드가 있으면 덧붙이고, 없으면 새로 */
export function mergeSuggestions(book, items, label) {
  let added = 0, appended = 0;
  for (const it of items) {
    const name = String(it.name || "").trim(); if (!name || !String(it.text || "").trim()) continue;
    const hit = book.cards.find((c) => c.name === name || cardNames(c).includes(name));
    if (hit) { hit.text = hit.text.replace(/\s+$/, "") + (hit.text.trim() ? "\n" : "") + (label ? `【${label}】 ` : "") + it.text.trim(); appended++; }
    else { book.cards.push({ id: uid(), kind: it.kind || "설정", name, alias: it.alias || "", text: it.text.trim(), mode: "auto" }); added++; }
  }
  return { added, appended };
}

// ── 앞 이야기 요약 ─────────────────────────────────────────
export function buildRecapPrompt(batch) {
  return "아래는 연재 소설의 여러 화다. 다음 화를 이어 쓸 작가가 잊으면 안 되는 것만 남겨 화마다 요약하라.\n" +
    "- 담을 것: 일어난 사건(순서대로), 인물의 상태·관계 변화, 새로 나온 설정·고유명사·숫자, 풀리지 않은 떡밥과 약속, 화가 끝난 장면과 장소.\n" +
    "- 화마다 4~7줄. 고유명사·호칭·숫자는 원문 그대로. 감상·평가·예측 금지.\n" +
    `- 배열의 칸 수는 화 수(${batch.length})와 같게, 순서도 같게.\n\n` +
    batch.map((c, k) => `=== ${k + 1}번째: ${c.title} ===\n${c.body.trim()}`).join("\n\n");
}
export function recapBatches(list, maxChars = 120000, maxN = 20) {
  const out = []; let cur = [], size = 0;
  for (const c of list) {
    if (cur.length && (size + c.body.length > maxChars || cur.length >= maxN)) { out.push(cur); cur = []; size = 0; }
    cur.push(c); size += c.body.length;
  }
  if (cur.length) out.push(cur);
  return out;
}

// ── 개연성 검사 ────────────────────────────────────────────
export const CHECK_KINDS = ["인물 동기", "설정 모순", "복선 회수"];
export const CHECK_MAX = 700000;
export function buildCheck(book) {
  let ms = book.chapters.map((c) => (c.title ? "■ " + c.title + "\n" : "") + c.body.trim()).join("\n\n");
  const cut = ms.length > CHECK_MAX;
  if (cut) ms = ms.slice(-CHECK_MAX);
  const cards = book.cards.length ? cardsBlock(book.cards.map((c) => ({ card: c }))) : "(없음)";
  return {
    cut,
    prompt: "너는 장르 소설 편집자다. 아래 [설정 카드]와 [원고]를 읽고 다음 세 기준으로 개연성 문제만 찾아라.\n" +
      "1) 인물 동기: 인물의 행동·선택에 이유가 안 보이거나 앞에서 보인 성격·목표와 어긋나는 곳\n" +
      "2) 설정 모순: 설정 카드나 앞 화에서 정한 규칙·사실·숫자와 어긋나는 곳\n" +
      "3) 복선 회수: 깔아 두고 아직 거두지 않은 것, 또는 깔지 않고 갑자기 꺼낸 해결\n" +
      "- 위치는 화 제목(예: \"3화\")이나 장면을 짧게. 인용은 원문 그대로 한 문장 이내.\n" +
      "- 고칠 방법은 한 줄. 원고를 다시 쓰지 마라.\n- 확실한 것만. 취향 문제와 칭찬은 넣지 마라. 문제가 없으면 빈 배열.\n\n" +
      "【설정 카드】\n" + cards + "\n\n【원고" + (cut ? ` — 너무 길어 끝 ${fmt(CHECK_MAX)}자만` : "") + "】\n" + ms,
    schema: { type: "ARRAY", items: { type: "OBJECT", properties: {
      "기준": { type: "STRING", enum: CHECK_KINDS }, "위치": { type: "STRING" }, "인용": { type: "STRING" },
      "문제": { type: "STRING" }, "고칠방법": { type: "STRING" }, "심각도": { type: "STRING", enum: ["치명", "사소"] } },
      required: ["기준", "위치", "문제", "심각도"] } },
  };
}

// ── 답 살피기 ──────────────────────────────────────────────
const REFUSE_RE = /(작성|써|묘사|제공|도와|만들어)\s*(해\s*)?(드릴|줄|드리기|하기|할)?\s*(수\s*(가\s*)?없|어렵)|I can(not|'t) (write|help|create|provide)|I'm (not able|unable) to/;
export function looksRefusal(t) {
  t = (t || "").trim();
  return !!t && t.length < 1500 && REFUSE_RE.test(t.slice(0, 400));
}
/** 답을 보고 문제 종류: null | 'safety' | 'block' | 'refuse' */
export function troubleOf(out) {
  if (out.fin === "ABORTED" || out.fin === "MAX_TOKENS") return null;
  if (out.fin === "SAFETY") return "safety";
  if ((out.fin && out.fin !== "STOP") || !out.text) return "block";
  return looksRefusal(out.text) ? "refuse" : null;
}
/** 오류 글을 보고 다시 할 만한지 */
export function errorKind(msg) {
  return /threshold/i.test(msg) ? "threshold" : /HTTP (5\d\d|408)|moderation/.test(msg) ? "block" : null;
}
/**
 * 거절·막힘 뒤 알아서 다시 쓰는 다음 길 (옛 집필방 autoNext와 같은 순서).
 * 안전 필터 풀기 → 아직 안 쓴 모델 → 최근 원고만. 돌려주는 것: {opt, note, sf?} 또는 null
 */
export const AUTO_MAX = 4;
export function autoNext(opt, model, kind, { sf, rescue }) {
  const tries = opt.tries || 0;
  if (tries >= AUTO_MAX) return null;
  const base = { ...opt, tries: tries + 1, tried: [...(opt.tried || []), model], first: opt.first || model };
  const tag = ` (${tries + 1}/${AUTO_MAX})`;
  if (kind === "safety" || kind === "threshold") {
    const want = kind === "threshold" ? "BLOCK_NONE" : "OFF";
    const next = sf.map((v) => (kind === "threshold" ? (v === "OFF" ? want : v) : (v !== "OFF" ? want : v)));
    if (next.some((v, i) => v !== sf[i])) return { opt: base, sf: next, note: "안전 필터를 " + (kind === "threshold" ? "NONE" : "전부 OFF") + "로 바꿔 다시" + tag };
    if (kind === "threshold") return null;
  }
  for (const m of rescue) if (!base.tried.includes(m)) return { opt: { ...base, model: m }, note: m + "로 다시" + tag };
  if (!opt.tail) return { opt: { ...base, tail: true, model: base.first }, note: "최근 원고만 보내 다시" + tag };
  return null;
}
export const SF_NAME = { HARM_CATEGORY_HARASSMENT: "괴롭힘", HARM_CATEGORY_HATE_SPEECH: "혐오", HARM_CATEGORY_SEXUALLY_EXPLICIT: "성적", HARM_CATEGORY_DANGEROUS_CONTENT: "위험" };
const PROB_KO = { NEGLIGIBLE: "거의 없음", LOW: "낮음", MEDIUM: "중간", HIGH: "높음" };
export function safetyWhy(ratings) {
  if (!ratings || !ratings.length) return "";
  const hit = ratings.filter((r) => r.blocked || r.probability === "MEDIUM" || r.probability === "HIGH");
  return hit.length ? "걸린 칸: " + hit.map((r) => `${SF_NAME[r.category] || r.category}(위험도 ${PROB_KO[r.probability] || r.probability})`).join(", ") : "";
}
export function whyStopped(out) {
  return out.fin === "ABORTED" ? "멈췄어요. 여기까지 쓴 것은 남아 있어요."
    : out.fin === "SAFETY" ? "안전 필터에 걸렸어요. " + safetyWhy(out.ratings)
    : out.fin === "PROHIBITED_CONTENT" ? "설정으로 못 여는 필터에 걸렸어요(PROHIBITED_CONTENT). 앞 화를 끝부분만 보내면 줄어요."
    : out.fin === "MAX_TOKENS" ? "출력 한도에서 끊겼어요. \"이어 쓰기\"로 더 받을 수 있어요."
    : out.fin === "RECITATION" ? "기존 글과 너무 비슷하다고 멈췄어요(RECITATION)."
    : out.fin === "CONTENT_FILTER" ? "모델 회사의 필터에 걸려 멈췄어요. 다른 모델로 해 보세요."
    : out.fin === "ERROR" ? "쓰다가 모델 쪽 오류로 끊겼어요" + (out.err ? ` (${out.err})` : "") + ". 여기까지 쓴 것은 남아 있어요."
    : !out.text ? "모델이 아무 문장도 돌려주지 않았어요" + (out.fin ? ` (${out.fin})` : "") + "."
    : looksRefusal(out.text) ? "모델이 본문 대신 거절문을 돌려준 것 같아요."
    : out.fin && out.fin !== "STOP" ? "멈춘 까닭: " + out.fin : "";
}

// ── API 키 ─────────────────────────────────────────────────
/** 붙여 넣을 때 딸려 온 빈칸·보이지 않는 글자를 뺀다 */
/** AI의 JSON 답 읽기. 앞뒤에 다른 말이 붙어 오면 배열(또는 객체)만 떼어 읽는다 */
export function readJSON(text, obj = false) {
  const t = String(text).replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "");
  try { return JSON.parse(t); } catch {}
  const m = t.match(obj ? /\{[\s\S]*\}/ : /\[[\s\S]*\]/);
  try { return JSON.parse(m[0]); } catch { throw new Error("답을 읽지 못했어요. 다시 해 주세요"); }
}
export const cleanKey = (k) => String(k || "").replace(/[\s\u200b-\u200d\u2060\ufeff]/g, "");
/** 머리글에 실을 수 있는 키인지. 안 되면 알아듣게 오류를 던진다(브라우저의 ISO-8859-1 오류 대신) */
export function checkKey(k, who) {
  if (!k) throw new Error(who + " 키가 비어 있어요. 앱 설정에서 넣어 주세요.");
  if (/[^\x21-\x7e]/.test(k)) throw new Error(who + " 키에 영문·숫자·기호가 아닌 글자가 섞여 있어요. 앱 설정에서 키를 지우고 다시 붙여 넣어 주세요.");
  return k;
}

// ── 바뀐 곳 보기 (낱말 단위) ────────────────────────────────
export function diffWords(a, b) {
  const wa = a.split(/(\s+)/), wb = b.split(/(\s+)/);
  const n = wa.length, m = wb.length;
  let p = 0; while (p < n && p < m && wa[p] === wb[p]) p++;
  let ea = n - 1, eb = m - 1; while (ea >= p && eb >= p && wa[ea] === wb[eb]) { ea--; eb--; }
  const A = wa.slice(p, ea + 1), B = wb.slice(p, eb + 1), x = A.length, y = B.length;
  const ops = [];
  if (x && y && (x + 1) * (y + 1) <= 9e6) {
    const dp = new Int32Array((x + 1) * (y + 1));
    for (let i = x - 1; i >= 0; i--) for (let j = y - 1; j >= 0; j--)
      dp[i * (y + 1) + j] = A[i] === B[j] ? dp[(i + 1) * (y + 1) + j + 1] + 1 : Math.max(dp[(i + 1) * (y + 1) + j], dp[i * (y + 1) + j + 1]);
    let i = 0, j = 0;
    while (i < x && j < y) {
      if (A[i] === B[j]) { ops.push(["=", A[i]]); i++; j++; }
      else if (dp[(i + 1) * (y + 1) + j] >= dp[i * (y + 1) + j + 1]) ops.push(["-", A[i++]]);
      else ops.push(["+", B[j++]]);
    }
    while (i < x) ops.push(["-", A[i++]]);
    while (j < y) ops.push(["+", B[j++]]);
  } else { A.forEach((w) => ops.push(["-", w])); B.forEach((w) => ops.push(["+", w])); }
  const head = wa.slice(0, p).join(""), tail = wa.slice(ea + 1).join("");
  let html = esc(head.length > 300 ? "…" + head.slice(-300) : head);
  for (const [t, w] of ops) html += t === "=" ? esc(w) : t === "-" ? `<del>${esc(w)}</del>` : `<ins>${esc(w)}</ins>`;
  html += esc(tail.length > 300 ? tail.slice(0, 300) + "…" : tail);
  return html;
}

// ── 찾기 ──────────────────────────────────────────────────
export function searchBook(book, q, max = 60) {
  q = String(q || "").trim(); if (!q) return [];
  const out = [];
  for (const c of book.chapters) {
    let at = c.body.indexOf(q);
    while (at > -1 && out.length < max) {
      out.push({ ch: c, at, before: c.body.slice(Math.max(0, at - 30), at), hit: q, after: c.body.slice(at + q.length, at + q.length + 30) });
      at = c.body.indexOf(q, at + q.length);
    }
    if (out.length >= max) break;
  }
  return out;
}

// ── 내보내기 ──────────────────────────────────────────────
export function bookText(book) {
  return book.chapters.map((c) => (c.title && c.title !== "원고 전체" && c.title !== "앞부분" ? c.title + "\n\n" : "") + c.body.trim()).join("\n\n\n") + "\n";
}
export const safeName = (s) => String(s).replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 40) || "책";

// 압축 없는 zip (EPUB용). CRC32 + 로컬 헤더 + 중앙 목록.
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function zipStore(files) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === "string" ? enc.encode(f.data) : f.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const csize = central.reduce((s, a) => s + a.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, csize, true); e.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(e.buffer)];
  const out = new Uint8Array(all.reduce((s, a) => s + a.length, 0));
  let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
  return out;
}
export function makeEpub(book) {
  const x = (s) => esc(s);
  const chs = book.chapters.filter((c) => c.body.trim());
  const id = "urn:uuid:jipilbang-" + book.id;
  const page = (c, i) => `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="ko" lang="ko"><head><title>${x(c.title || book.title)}</title><link rel="stylesheet" href="s.css"/></head><body><h2>${x(c.title || "")}</h2>\n${c.body.trim().split(/\n+/).map((p) => `<p>${x(p.trim())}</p>`).join("\n")}\n</body></html>`;
  const files = [
    { name: "mimetype", data: "application/epub+zip" },
    { name: "META-INF/container.xml", data: `<?xml version="1.0"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>` },
    { name: "OEBPS/s.css", data: "body{font-family:serif;line-height:1.8}h2{margin:1.5em 0 1em}p{margin:0 0 .6em;text-indent:1em}" },
    { name: "OEBPS/nav.xhtml", data: `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="ko" lang="ko"><head><title>차례</title></head><body><nav epub:type="toc"><h1>차례</h1><ol>${chs.map((c, i) => `<li><a href="c${i + 1}.xhtml">${x(c.title || i + 1 + "")}</a></li>`).join("")}</ol></nav></body></html>` },
    ...chs.map((c, i) => ({ name: `OEBPS/c${i + 1}.xhtml`, data: page(c, i) })),
    { name: "OEBPS/content.opf", data: `<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bid" xml:lang="ko"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bid">${id}</dc:identifier><dc:title>${x(book.title)}</dc:title><dc:language>ko</dc:language><meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="s.css" media-type="text/css"/>${chs.map((c, i) => `<item id="c${i + 1}" href="c${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${chs.map((c, i) => `<itemref idref="c${i + 1}"/>`).join("")}</spine></package>` },
  ];
  return zipStore(files);
}
