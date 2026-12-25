// 집필방 v3.5 — 새 책 상담. AI와 나눈 말과 설정 칸(책 이름·소개·문체·분량·카드·1화 지시)의 계산만 둔다. 화면은 app.js, 시험은 plan.test.mjs.
// 약속: 빈 칸과 AI가 적은 칸은 AI가 바로 적고 되돌릴 수 있다. 사용자가 적은 칸은 사용자가 「바꾸기」를 눌러야만 바뀐다.
import { uid, now, turn, newBook, newChapter, cardNames } from "./core.js";
import { CARD_KINDS } from "./presets.js";

export const FIELDS = { title: "책 이름", intro: "작품 소개", style: "문체", target: "한 화 분량", order: "1화에 바라는 것" };
export const INTRO_CARD = "작품 소개";
const MSG_MAX = 40; // AI에 다시 보내는 지난 말의 수

/** 만들던 책. by = 칸마다 마지막에 적은 쪽("user"|"ai"), 카드는 card.by */
export function newPlan(target = 0) {
  return { at: now(), title: "", intro: "", style: "", target: +target || 0, order: "", cards: [], by: target ? { target: "user" } : {}, msgs: [], text: "", ledger: [], totals: { in: 0, cached: 0, out: 0 } };
}
/** 저장돼 있던 것을 읽을 때 빠진 칸을 채운다 */
export function fixPlan(p) {
  const o = { ...newPlan(), ...p };
  o.cards = Array.isArray(o.cards) ? o.cards.filter(Boolean) : [];
  o.msgs = Array.isArray(o.msgs) ? o.msgs.filter(Boolean) : [];
  return o;
}
export const filled = (p) => Object.keys(FIELDS).filter((k) => p[k]).length + p.cards.length;
/** 이어서 할 것이 있는가(기본으로 들어간 분량 목표만 있으면 없는 것으로 본다) */
export const hasWork = (p) => !!(p.title || p.intro || p.style || p.order || p.cards.length || p.msgs.length || p.text.trim());
/** 사용자가 손으로 고칠 때 */
export function userSet(p, k, v) { p[k] = v; if (v) p.by[k] = "user"; else delete p.by[k]; }

// ── AI에 보내는 꼴 ─────────────────────────────────────────
const S = { type: "STRING" };
// 모든 칸이 필수다. 빼도 되게 두면 제미니 카본이 "적었다"고 말만 하고 칸을 안 보낸다(2026-12-26 실제로 겪음). 안 바꿀 칸은 빈 값.
// reply가 맨 뒤라야 적은 칸을 보고 말한다(제미니는 propertyOrdering, 나머지는 properties 차례).
const ORDER = ["title", "intro", "style", "target", "order", "cards", "drop", "choices", "reply"];
export const PLAN_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: S, intro: S, style: S, target: { type: "INTEGER" }, order: S,
    cards: { type: "ARRAY", items: { type: "OBJECT", properties: { kind: S, name: S, was: S, alias: S, text: S }, required: ["kind", "name", "was", "alias", "text"] } },
    drop: { type: "ARRAY", items: S },
    choices: { type: "ARRAY", items: S },
    reply: S,
  },
  required: ORDER, propertyOrdering: ORDER,
};
const who = (by) => (by === "ai" ? "네가 적음" : "작가가 적음");
function stateText(p, styles) {
  const st = styles.find((s) => s.id === p.style);
  const v = { title: p.title, intro: p.intro, style: st ? st.name : "", target: p.target ? p.target + "자" : "", order: p.order };
  const rows = Object.entries(FIELDS).map(([k, n]) => `- ${k} (${n}): ${v[k] ? `${v[k]} [${who(p.by[k])}]` : "(빈칸)"}`);
  const cards = p.cards.map((c) => `- [${c.kind}] ${c.name}${c.alias ? ` (${c.alias})` : ""}: ${c.text} [${who(c.by)}]`);
  // 되돌린 것을 다음 답에서 또 적지 않게 알린다
  const off = p.msgs.flatMap((m) => m.changes || []).filter((c) => c.st === "off" && c.to && !same(curOf(p, c), c.to)).slice(-12)
    .map((c) => `- ${c.k === "card" ? `[${c.to.kind}] ${c.to.name}: ${c.to.text}` : `${FIELDS[c.k]}: ${c.k === "style" ? (styles.find((s) => s.id === c.to) || {}).name : c.to}`}`);
  return rows.join("\n") + "\n- cards (설정 카드):" + (cards.length ? "\n" + cards.join("\n") : " (없음)") +
    (off.length ? "\n\n【작가가 되돌린 것 — 다시 달라고 하기 전에는 적지 마라】\n" + off.join("\n") : "");
}
export function planSystem(p, styles) {
  return "너는 소설 작가 옆에서 새 책을 같이 구상하는 기획 상대다. 작가와 상담하고, 정해진 것을 설정 칸에 대신 적는다.\n\n" +
    "【상담하는 법】\n" +
    "- 쉬운 한국어 존댓말(~요, ~습니다)로 짧게(대개 2~5문장) 말한다. 반말과 해라체는 쓰지 않는다. 마크다운 기호, 인사치레, 칭찬은 쓰지 않는다.\n" +
    "- 한 번에 하나만 묻는다. 순서는 장르와 분위기 → 주인공과 그가 원하는 것 → 그것을 막는 것 → 이 세계만의 규칙 → 1화의 시작. 이미 정해진 것은 건너뛴다.\n" +
    "- 물을 때는 choices에 서로 확실히 다른 답 2~4개를 넣는다. 하나하나가 작가가 그대로 보낼 수 있는 40자 안팎의 말이어야 한다. 물을 것이 없으면 빈 배열.\n" +
    "- 아이디어를 달라고 하면 뻔한 것을 피하고 서로 다른 셋을 낸다. 허점이 보이면 한 줄로 짚고 고칠 길을 같이 낸다. 정하는 것은 작가다.\n\n" +
    "【칸에 적는 법】\n" +
    "- 작가가 말했거나 고른 것만 적는다. 네 제안은 작가가 고르기 전에는 칸에 적지 말고 말로만 한다. 문체도 작가가 고르거나 맡겼을 때만 적는다.\n" +
    "- 작가가 \"알아서 정해\", \"채워 줘\"처럼 맡기면 네가 정해서 적고, 중요한 것(목표, 분량 숫자, 문체)을 무엇으로 정했는지 reply에 밝힌다.\n" +
    "- 작가가 긴 메모를 주면 빠뜨리지 말고 알맞은 칸과 카드로 나눠 적는다. 이름·숫자는 원문 그대로 둔다.\n" +
    "- 말로만 적었다고 하지 마라. reply에서 적었다고 한 것은 반드시 이번 답의 그 칸과 cards에 실제로 들어 있어야 한다. 앱은 칸에 든 것만 적는다.\n" +
    "- 이번에 새로 적거나 바꿀 칸만 채운다. 그대로 둘 칸은 \"\", 0, []로 둔다. 칸에는 완성된 글만 쓰고 혼잣말, 후보 나열, (가제) 같은 말은 넣지 않는다. 채우는 칸은 덧붙일 글이 아니라 완성된 전체 글로 쓴다.\n" +
    "- [작가가 적음] 칸은 작가가 바꾸라고 했을 때만 넣는다. 넣어도 작가가 단추로 허락해야 바뀌니, reply에서 바꿨다고 말하지 말고 바꿀지 물어라.\n" +
    "- intro: 장르, 분위기, 큰 줄거리 방향을 3~6문장. title: 책 이름. order: 1화에서 일어날 일과 마지막 장면. target: 한 화 글자 수(공백 뺌), 작가가 말했을 때만.\n" +
    "- style: 아래 문체 이름 가운데 하나를 그대로.\n" +
    `- cards: 인물 한 명, 장소 하나, 규칙 하나마다 카드 한 장. kind는 ${CARD_KINDS.join("·")} 가운데 하나, name은 짧은 이름, alias는 다른 호칭을 쉼표로. 있는 카드를 고칠 때는 name을 똑같이 쓰고, 이름을 바꿀 때는 was에 옛 이름을 쓴다. 뺄 카드는 이름을 drop에 넣는다.\n\n` +
    "【문체 이름】\n" + styles.map((s) => `- ${s.name}: ${s.summary || ""}`).join("\n") + "\n\n" +
    "【지금 설정 칸】\n" + stateText(p, styles) + "\n\n" +
    "【답하는 꼴】\nJSON 객체 하나만 낸다: {\"title\":\"\",\"intro\":\"\",\"style\":\"\",\"target\":0,\"order\":\"\",\"cards\":[{\"kind\":\"\",\"name\":\"\",\"was\":\"\",\"alias\":\"\",\"text\":\"\"}],\"drop\":[],\"choices\":[],\"reply\":\"작가에게 하는 말\"}";
}
/** 지난 말들 → 대화. 잇달아 온 같은 쪽 말은 하나로 합친다(제미니는 번갈아 와야 한다) */
export function buildPlanChat(p, styles) {
  const contents = [];
  for (const m of p.msgs.slice(-MSG_MAX)) {
    const role = m.role === "ai" ? "model" : "user";
    if (!contents.length && role === "model") continue;
    const text = m.text + (role === "model" && m.choices && m.choices.length ? "\n(고를 것: " + m.choices.join(" / ") + ")" : "");
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts[0].text += "\n\n" + text; else contents.push(turn(role, text));
  }
  return { system: planSystem(p, styles), contents };
}

// ── AI 답을 칸에 적기 ───────────────────────────────────────
const str = (v) => (typeof v === "string" ? v.trim() : "");
const snap = (c) => (c ? { kind: c.kind, name: c.name, alias: c.alias, text: c.text } : null);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const findCard = (p, name) => (name ? p.cards.find((c) => c.name === name) || p.cards.find((c) => cardNames(c).includes(name)) : null);
const curOf = (p, ch) => (ch.k === "card" ? snap(p.cards.find((c) => c.id === ch.id)) : p[ch.k]);
const byOf = (p, ch) => (ch.k === "card" ? (p.cards.find((c) => c.id === ch.id) || {}).by : p.by[ch.k]);
function put(p, ch, val, by) {
  if (ch.k !== "card") { p[ch.k] = val; if (val) p.by[ch.k] = by || "user"; else delete p.by[ch.k]; return; }
  const i = p.cards.findIndex((c) => c.id === ch.id);
  if (!val) { if (i >= 0) p.cards.splice(i, 1); return; }
  if (i >= 0) Object.assign(p.cards[i], val, { by: by || "user" });
  else p.cards.push({ id: ch.id, mode: "auto", ...val, by: by || "user" });
}
/**
 * 바뀐 곳 하나 = {k, id?, from, to, by0, st}. st: done(적음) | ask(허락 기다림) | off(되돌림)
 * 빈 칸·AI가 적은 칸은 바로 적고, 사용자가 적은 칸은 ask로만 남긴다.
 */
export function applyAnswer(p, v, styles) {
  const out = [];
  const add = (ch) => {
    ch.from = curOf(p, ch); ch.by0 = byOf(p, ch);
    if (same(ch.from, ch.to)) return;
    ch.st = ch.from && ch.by0 !== "ai" ? "ask" : "done";
    if (ch.st === "done") put(p, ch, ch.to, "ai");
    out.push(ch);
  };
  ["title", "intro", "order"].forEach((k) => { if (str(v[k])) add({ k, to: str(v[k]) }); });
  const st = styles.find((s) => s.name === str(v.style)); if (st) add({ k: "style", to: st.id });
  const n = Math.round(+v.target); if (n > 0 && n <= 100000) add({ k: "target", to: n });
  for (const it of Array.isArray(v.cards) ? v.cards : []) {
    const name = str(it && it.name), text = str(it && it.text); if (!name || !text) continue;
    const hit = findCard(p, str(it.was)) || findCard(p, name);
    add({ k: "card", id: hit ? hit.id : uid(), to: { kind: CARD_KINDS.includes(it.kind) ? it.kind : "설정", name, alias: str(it.alias) || (hit ? hit.alias : ""), text } });
  }
  for (const d of Array.isArray(v.drop) ? v.drop : []) { const hit = findCard(p, str(d)); if (hit) add({ k: "card", id: hit.id, to: null }); }
  return out;
}
/** 적은 것을 되돌리거나, 물어본 것·되돌린 것을 적는다. 그 뒤에 사용자가 고친 칸이면 되돌리지 않고 false */
export function toggleChange(p, ch) {
  if (ch.st === "done") {
    if (!same(curOf(p, ch), ch.to)) return false;
    put(p, ch, ch.from, ch.by0); ch.st = "off"; return true;
  }
  ch.from = curOf(p, ch); ch.by0 = byOf(p, ch);
  put(p, ch, ch.to, "ai"); ch.st = "done"; return true;
}
/** AI 답(JSON) → 대화 한 칸. 칸에 적는 일까지 한다 */
export function takeAnswer(p, v, styles) {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("답을 읽지 못했어요");
  const changes = applyAnswer(p, v, styles);
  const m = { role: "ai", at: now(), text: str(v.reply) || (changes.length ? "설정 칸에 적었어요." : ""), choices: (Array.isArray(v.choices) ? v.choices : []).map(str).filter(Boolean).slice(0, 4), changes };
  if (!m.text) throw new Error("빈 답이 왔어요");
  p.msgs.push(m); return m;
}

// ── 책 만들기 ──────────────────────────────────────────────
export function bookFromPlan(p) {
  const b = newBook(p.title.trim() || "새 책"), ch = newChapter("1화", "");
  b.chapters.push(ch); b.target = +p.target || 0; b.styleId = p.style || "";
  const card = (kind, name, alias, text, mode) => b.cards.push({ id: uid(), kind, name, alias, text, mode });
  if (p.intro.trim()) card("설정", INTRO_CARD, "", p.intro.trim(), "always");
  p.cards.forEach((c) => card(c.kind, c.name, c.alias || "", c.text, c.mode || "auto"));
  if (p.order.trim()) b.drafts[ch.id] = { order: p.order.trim(), outline: "", takes: [], on: [], off: [] };
  // 안 고른 아이디어도 나중에 볼 수 있게 상담한 말을 카드로 남긴다(AI에는 안 보냄)
  if (p.msgs.some((m) => m.role === "user")) card("설정", "새 책 상담 기록", "", p.msgs.map((m) => (m.role === "ai" ? "AI: " : "나: ") + m.text + (m.choices && m.choices.length ? "\n(고를 것: " + m.choices.join(" / ") + ")" : "")).join("\n\n"), "never");
  b.ledger = p.ledger; b.totals = p.totals;
  return b;
}
