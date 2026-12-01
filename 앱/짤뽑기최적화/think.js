// 사고 조종 탭 (2026-12-01 사용자 지시).
// 제미니에 구조화 출력(JSON: reasoning → answer 순서)을 스트리밍(streamGenerateContent?alt=sse)으로 받으면서
// 아직 닫히지 않은 JSON에서 reasoning 글을 꺼내 바로 화면에 띄운다. 일시정지하면 받던 것을 끊고,
// 그때까지의 추론을 사용자가 고친 뒤 그 추론을 바탕으로 답을 다시 만들게 한다.
// 파이썬 SDK의 generate_content_stream과 같은 REST 호출이다. 폰 브라우저에는 SDK가 없어 fetch로 직접 부른다.
// 저장: 이 기기 localStorage 한 칸(KEY)에만. 질문과 추론은 고른 제미니 모델로 구글에 간다.

const KEY = "짤뽑기최적화/think/v1";

// 사고 프레임워크. 시스템 지시문에 붙는다.
// 2026-12-01 사용자: 가독성을 높여라. 줄마다 이름표를 붙이고 한 줄에 한 가지만 쓰게 한다. 줄은 배열로 적어 \n으로 잇는다.
const lines = (...xs) => xs.join("\n");
export const FRAMEWORKS = {
  verify: { 이름: "검증", 설명: "후보 세우고 확인",
    sys: lines(
      "[사고 방식: 검증]",
      "- 첫 줄은 '후보: '로 시작해 답 후보를 한 줄로 쓴다.",
      "- 그 아래에 후보를 받치는 주장을 '확인 1: ', '확인 2: '처럼 한 줄에 하나씩 쓰고, 줄 끝에 (맞음)·(틀림)·(확인 못 함) 중 하나를 붙인다.",
      "- 틀린 주장이 나오면 바로 다음 줄에 '고침: '으로 고친 내용을 쓰고, 후보가 바뀌면 '새 후보: '로 다시 쓴다.",
      "- 마지막 줄은 '남은 후보: '로 시작한다. 이것만 answer에 쓴다.") },
  steps: { 이름: "단계분해", 설명: "작게 나눠 차례로",
    sys: lines(
      "[사고 방식: 단계분해]",
      "- 첫 줄은 '나눔: '으로 시작해 하위 문제를 쉼표로 늘어놓는다.",
      "- 그 아래에 '1단계: ', '2단계: '처럼 단계마다 한 줄씩 쓴다. 각 단계는 앞 단계의 결과만 쓴다.",
      "- 한 단계가 길면 다음 줄에 '→ '로 시작하는 결과 한 줄을 붙인다.",
      "- 마지막 줄은 '합침: '으로 시작해 단계 결과를 모아 처음 질문에 답한다.") },
  safe: { 이름: "보수적", 설명: "확실한 것만",
    sys: lines(
      "[사고 방식: 보수적]",
      "- 줄마다 앞에 '사실: ', '가정: ', '모름: ' 중 하나를 붙여 한 가지씩 쓴다. 추측을 '사실:'로 쓰지 않는다.",
      "- 해석이 둘 이상이면 '갈림: '으로 둘을 적고, 다음 줄 '고름: '에 틀렸을 때 손해가 적은 쪽과 까닭을 쓴다.",
      "- 결론은 '사실:' 줄에서만 낸다. 근거가 모자라면 answer에 모른다고 쓴다.") },
};

const BASE_SYS = lines(
  "너는 질문에 답하는 도우미다. 한국어로 쓴다.",
  "reasoning 칸에 생각하는 과정을 먼저 다 쓰고, answer 칸에 최종 답만 쓴다.",
  "",
  "[읽기 쉽게 쓰는 규칙 — 두 칸 모두]",
  "- 한 줄에 한 가지만 쓴다. 한 줄은 두 문장을 넘지 않는다.",
  "- 덩어리가 바뀌면 빈 줄을 하나 넣는다. 빈 줄을 두 개 넣지 않는다.",
  "- 마크다운 기호(**, #, *, -)는 쓰지 않는다. 목록은 '1. ', '2. ' 번호와 줄바꿈으로만 쓴다.",
  "- 영어 태그는 원문 그대로 두고, 처음 나올 때만 괄호에 짧은 한국어 뜻을 붙인다. 고유명사(NovelAI 같은 이름)에는 괄호를 붙이지 않는다.",
  "",
  "[answer 칸의 꼴]",
  "- 첫 줄은 결론 한 문장이다.",
  "- 빈 줄 하나 뒤에 항목을 '1. ', '2. '로 늘어놓는다. 항목 한 줄에는 이름만 쓰고, 까닭은 바로 아래 줄에 '   → '로 시작해 한 줄로 쓴다.",
  "- 항목 사이에 빈 줄을 넣는다. 맺음말·인사·되풀이 요약은 쓰지 않는다.");
const SCHEMA_FIRST = { type: "OBJECT", properties: { reasoning: { type: "STRING" }, answer: { type: "STRING" } }, required: ["reasoning", "answer"], propertyOrdering: ["reasoning", "answer"] };
const SCHEMA_REGEN = { type: "OBJECT", properties: {
  reasoning: { type: "STRING", description: "사용자가 고친 추론 바로 다음에 이어 쓸 추론. 더할 것이 없으면 빈 글." },
  answer: { type: "STRING" } }, required: ["reasoning", "answer"], propertyOrdering: ["reasoning", "answer"] };

// 상태. 화면이 다시 그려져도(앱의 render) 여기 남는다.
// status: idle | streaming | paused | done | error
// base: 사용자가 고친 추론(다시 만들 때 고정), cont: 그 뒤에 모델이 이어 쓴 것. 처음 생각할 때는 base가 빈 글.
const st = { q: "", fw: "verify", base: "", cont: "", answer: "", status: "idle", err: "", phase: "first", usage: null, edited: false };
let ctrl = null;
let host = null; // { getKey, getModel, SAFETY, geminiFail, blockWhy, esc, toast }

try { Object.assign(st, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { /* 처음이거나 깨짐 */ }
if (!FRAMEWORKS[st.fw]) st.fw = "verify";
if (st.status === "streaming") st.status = "paused"; // 받던 중에 앱이 닫혔으면 받은 데까지로 멈춘 것으로 본다
for (const k of ["q", "base", "cont", "answer", "err"]) if (typeof st[k] !== "string") st[k] = "";

function save() {
  try { localStorage.setItem(KEY, JSON.stringify({ q: st.q, fw: st.fw, base: st.base, cont: st.cont, answer: st.answer, status: st.status, err: st.err, phase: st.phase, usage: st.usage, edited: st.edited })); }
  catch { host?.toast("사고 조종 기록을 이 기기에 저장하지 못함 (저장 공간이 찼을 수 있음)"); }
}

// 아직 닫히지 않은 JSON 객체에서 문자열 칸을 앞에서부터 꺼낸다. 끝이 잘린 칸은 받은 데까지 돌려준다.
// 예: '{"reasoning": "1단계: 23을 20' → { reasoning: "1단계: 23을 20" }
export function partialFields(s) {
  const out = {};
  let i = s.indexOf("{");
  if (i < 0) return out;
  i++;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const str = () => {
    if (s[i] !== '"') return null;
    i++;
    let v = "";
    while (i < s.length) {
      const c = s[i];
      if (c === '"') { i++; return { v, done: true }; }
      if (c === "\\") {
        if (i + 1 >= s.length) break; // 이스케이프가 잘림: 다음 조각을 기다린다
        const n = s[i + 1];
        if (n === "u") {
          const h = s.slice(i + 2, i + 6);
          if (h.length < 4) break;
          if (!/^[0-9a-fA-F]{4}$/.test(h)) return { v, done: false };
          v += String.fromCharCode(parseInt(h, 16)); i += 6; continue;
        }
        v += { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" }[n] ?? n; i += 2; continue;
      }
      v += c; i++;
    }
    return { v, done: false };
  };
  for (;;) {
    ws();
    if (s[i] === ",") { i++; ws(); }
    if (s[i] !== '"') break;
    const k = str();
    if (!k || !k.done) break;
    ws();
    if (s[i] !== ":") break;
    i++; ws();
    const val = str();
    if (!val) break;
    out[k.v] = val.v;
    if (!val.done) break;
  }
  return out;
}

// SSE 본문을 읽으며 조각마다 onText(지금까지 받은 글 전체)를 부른다.
async function readSSE(res, onText) {
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = "", all = "", last = null;
  const take = (ev) => {
    const data = ev.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
    if (!data) return;
    let j;
    try { j = JSON.parse(data); } catch { return; }
    if (j.error) throw new Error(`제미니 오류: ${j.error.message || j.error.status || "이유 모름"}`);
    last = j;
    const t = (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
    if (t) { all += t; onText(all); }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true }).replace(/\r/g, "");
    let k;
    while ((k = buf.indexOf("\n\n")) >= 0) { take(buf.slice(0, k)); buf = buf.slice(k + 2); }
  }
  buf += dec.decode();
  if (buf.trim()) take(buf);
  return { text: all, last };
}

function userText() {
  if (st.phase === "first") return st.q;
  return lines(
    "[질문]", st.q, "",
    "[지금까지의 추론 — 사용자가 직접 고침]", st.base, "",
    "[할 일]",
    "- 위 추론을 맞는 것으로 받아들이고, 그 끝에서 이어서 생각한다.",
    "- 위 추론과 어긋나는 결론을 내지 않는다.",
    "- reasoning 칸에는 위 글을 되풀이하지 말고 이어 쓸 줄만 쓴다. 더할 것이 없으면 빈 글로 둔다.");
}

async function run() {
  const key = host.getKey(), model = host.getModel();
  if (!key) { st.status = "error"; st.err = "제미니 열쇠가 없음. 설정(오른쪽 위 톱니바퀴)에서 넣기."; save(); paint(); return; }
  ctrl?.abort();
  ctrl = new AbortController();
  const mine = ctrl;
  st.status = "streaming"; st.err = ""; st.cont = ""; st.answer = ""; st.usage = null;
  paint();
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
      method: "POST", signal: mine.signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: `${BASE_SYS}\n${FRAMEWORKS[st.fw].sys}` }] },
        contents: [{ role: "user", parts: [{ text: userText() }] }],
        generationConfig: { temperature: 0.7, responseMimeType: "application/json", responseSchema: st.phase === "first" ? SCHEMA_FIRST : SCHEMA_REGEN },
        safetySettings: host.SAFETY,
      }),
    });
    if (!res.ok) throw new Error(await host.geminiFail(res));
    const { text, last } = await readSSE(res, (all) => {
      if (ctrl !== mine) return;
      const f = partialFields(all);
      st.cont = f.reasoning ?? ""; st.answer = f.answer ?? "";
      live();
    });
    if (ctrl !== mine) return;
    let f;
    try { f = JSON.parse(text); } catch { f = partialFields(text); }
    st.cont = String(f.reasoning ?? ""); st.answer = String(f.answer ?? "");
    const um = last?.usageMetadata;
    st.usage = um ? [um.promptTokenCount || 0, um.candidatesTokenCount || 0, um.thoughtsTokenCount || 0] : null;
    if (!text) { const why = host.blockWhy(last); throw new Error(`빈 답이 옴 (${why || "이유 모름"}). 말을 바꿔 다시 보내기.`); }
    st.status = "done";
  } catch (e) {
    if (ctrl !== mine) return;
    if (e.name === "AbortError") st.status = "paused";
    else { st.status = "error"; st.err = e.message || String(e); }
  }
  if (ctrl === mine) ctrl = null;
  save(); paint();
}

function pause() {
  if (st.status !== "streaming") return;
  ctrl?.abort(); // run()의 catch가 paused로 바꾼다
}

const fullReasoning = () => (st.base && st.cont ? `${st.base}\n${st.cont}` : st.base || st.cont);

// 받는 중에는 두 칸만 고친다 (화면 전체를 다시 그리면 스크롤이 튄다).
function live() {
  const r = document.getElementById("thRsn"), a = document.getElementById("thAns");
  if (r) { const c = r.querySelector(".th-cont"); if (c) c.textContent = st.cont; else r.textContent = st.cont; }
  if (a) { a.textContent = st.answer || "…"; a.classList.toggle("th-wait", !st.answer); }
}
function paint() { if (document.getElementById("thRoot")) host?.rerender(); }

export function thinkHTML() {
  const esc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const busy = st.status === "streaming";
  const canEdit = st.status === "paused" || st.status === "done" || (st.status === "error" && fullReasoning());
  const fw = Object.entries(FRAMEWORKS).map(([id, f]) => `<button type="button" data-thfw="${id}" class="${st.fw === id ? "on" : ""}" aria-pressed="${st.fw === id}" ${busy ? "disabled" : ""}>${f.이름}<small>${f.설명}</small></button>`).join("");
  const rsn = canEdit
    ? `<textarea id="thEdit" rows="10" aria-describedby="thEditHint">${esc(fullReasoning())}</textarea>
       <p class="hint" id="thEditHint">${st.status === "paused" ? "멈춘 자리까지 받은 추론. " : ""}고치고 아래 버튼을 누르면 이 추론을 맞는 것으로 두고 이어서 생각해 답을 다시 만듦.</p>`
    : `<div id="thRsn" class="th-box" aria-live="off">${st.base ? `<span class="th-base">${esc(st.base)}</span>\n` : ""}<span class="th-cont">${esc(st.cont)}</span></div>`;
  const usage = st.usage ? `<p class="hint">토큰: 보냄 ${st.usage[0].toLocaleString("ko-KR")} · 받음 ${st.usage[1].toLocaleString("ko-KR")}${st.usage[2] ? ` · 모델 속생각 ${st.usage[2].toLocaleString("ko-KR")}(화면에 안 나옴)` : ""}</p>` : "";
  const label = { idle: "", streaming: st.phase === "first" ? "생각하는 중" : "고친 추론으로 다시 만드는 중", paused: "일시정지함", done: st.phase === "first" ? "다 받음" : "고친 추론으로 다시 만듦", error: "멈춤" }[st.status];
  return `<div id="thRoot" class="th">
    <label for="thQ">질문</label>
    <textarea id="thQ" rows="3" placeholder="예: 비 오는 밤 골목에 어울리는 조명 태그를 골라 줘" ${busy ? "readonly" : ""}>${esc(st.q)}</textarea>
    <label>사고 프레임워크</label>
    <div class="seg" role="group" aria-label="사고 프레임워크">${fw}</div>
    <div class="th-act">
      ${busy
        ? `<button type="button" id="thPause" class="big">⏸ 일시정지하고 추론 고치기</button>`
        : `<button type="button" id="thGo" class="big ${canEdit ? "ghost" : ""}">${st.status === "idle" ? "생각 시작" : "처음부터 다시 생각"}</button>`}
    </div>
    ${st.status === "error" ? `<p class="error" role="alert">${esc(st.err)}</p>` : ""}
    <h2 class="th-h">추론 <span class="hint" role="status">${label}${st.edited && st.status !== "idle" ? " · 사용자가 고친 추론 위에서" : ""}</span></h2>
    ${rsn}
    ${canEdit ? `<button type="button" id="thRegen" class="big">이 추론으로 답 다시 만들기</button>` : ""}
    <h2 class="th-h">최종 답</h2>
    <div id="thAns" class="th-box th-ans ${st.answer ? "" : "th-wait"}">${esc(st.answer || (busy ? "…" : "아직 없음"))}</div>
    ${usage}
    <p class="hint">모델: ${esc(host?.getModel() || "")} (비서와 같은 모델·열쇠. 설정에서 바꿈). 질문과 추론이 구글로 감.</p>
  </div>`;
}

export function wireThink(h) {
  host = h;
  const q = document.getElementById("thQ");
  q?.addEventListener("input", () => { st.q = q.value; save(); });
  document.querySelectorAll("[data-thfw]").forEach((b) => b.addEventListener("click", () => { st.fw = b.dataset.thfw; save(); paint(); }));
  document.getElementById("thGo")?.addEventListener("click", () => {
    st.q = q.value.trim();
    if (!st.q) { host.toast("질문을 먼저 적기"); q.focus(); return; }
    st.phase = "first"; st.base = ""; st.edited = false;
    run();
  });
  document.getElementById("thPause")?.addEventListener("click", pause);
  const ed = document.getElementById("thEdit");
  document.getElementById("thRegen")?.addEventListener("click", () => {
    const v = ed.value.trim();
    if (!v) { host.toast("추론이 비어 있음. 한 줄이라도 적거나 ‘처음부터 다시 생각’"); return; }
    st.q = q.value.trim() || st.q;
    st.edited = v !== fullReasoning().trim() || st.edited;
    st.base = v; st.phase = "regen";
    run();
  });
}

// 시험용 (node에서 partialFields만 쓴다)
export const _test = { st };
