// 비서 사고 조종 (2026-12-01 사용자: "애초에 난 비서 사고를 조종하려는 거라고").
// 비서(app.js의 ask)가 쓰는 도구 모음. 따로 된 탭은 없다.
// 제미니에 구조화 출력 JSON {reasoning, answer}(이 순서)을 스트리밍(streamGenerateContent?alt=sse)으로 받으면서
// 아직 닫히지 않은 JSON에서 reasoning·answer 글을 꺼내 바로 화면에 띄운다. 멈추면 받은 데까지의 추론을 사용자가 고치고,
// 고친 추론을 맞는 것으로 두고 비서가 이어서 생각해 답을 다시 만든다.
// 파이썬 SDK의 generate_content_stream과 같은 REST 호출이다. 폰 브라우저에는 SDK가 없어 fetch로 직접 부른다.

// 사고 프레임워크. 시스템 지시문에 붙는다.
// 2026-12-01 사용자: 가독성을 높여라. 줄마다 이름표를 붙이고 한 줄에 한 가지만 쓰게 한다. 줄은 배열로 적어 \n으로 잇는다.
export const lines = (...xs) => xs.join("\n");
export const FRAMEWORKS = {
  verify: { 이름: "검증", 설명: "후보 세우고 확인",
    sys: lines(
      "[사고 방식: 검증]",
      "- 첫 줄은 '후보: '로 시작해 답 후보를 한 줄로 쓴다.",
      "- 그 아래에 후보를 받치는 주장을 '확인 1: ', '확인 2: '처럼 한 줄에 하나씩 쓰고, 줄 끝에 (맞음)·(틀림)·(확인 못 함) 중 하나를 붙인다.",
      "- 틀린 주장이 나오면 바로 다음 줄에 '고침: '으로 고친 내용을 쓰고, 후보가 바뀌면 '새 후보: '로 다시 쓴다.",
      "- 마지막 줄은 '남은 후보: '로 시작한다. answer는 남은 후보를 바탕으로 쓴다.") },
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

// 추론 칸에만 붙는 읽기 규칙. 답(answer)의 꼴은 비서 지시문을 그대로 따른다 (블록·넣기 버튼이 그 꼴에 기대므로).
export const THINK_RULE = lines(
  "[답하는 꼴 — 사고 조종]",
  "응답은 JSON 하나다. reasoning 칸에 생각하는 과정을 먼저 다 쓰고, answer 칸에 사용자에게 보일 답을 쓴다.",
  "answer 칸은 지금까지처럼 쓴다: 지시문이 정한 블록(```scene 등)과 말투를 그대로 따른다.",
  "",
  "[reasoning 칸을 읽기 쉽게]",
  "- 아래 사고 방식의 이름표를 줄 앞에 붙이고, 한 줄에 한 가지만 쓴다. 한 줄은 두 문장을 넘지 않는다.",
  "- 덩어리가 바뀌면 빈 줄을 하나 넣는다. 마크다운 기호(**, #)는 쓰지 않는다.",
  "- 태그 후보는 영어 원문 그대로 적는다.",
  "- reasoning 맨 앞에는 사용자 말에서 뽑은 요구를 '요구: '로 한 줄에 하나씩 쓴다(장면·자세·옷·표정·색·빼 달라는 것 등). 그다음 사고 방식대로 생각한다.",
  "- 요구 다음에, [앱 상태]의 지금 프롬프트(고정·장면·인물별·이번 빼는 것)에서 이 장면에 방해되는 태그를 찾아 '방해: 태그 (어디) — 까닭'으로 줄마다 쓴다. 찾은 것은 answer에 drop 블록으로 뺀다. 없으면 '방해: 없음' 한 줄.",
  "",
  "[checks 칸 — 요구사항 체크]",
  "- answer를 다 쓴 뒤, reasoning의 '요구:' 줄마다 answer의 블록(또는 답)에 실제로 담겼는지 스스로 본다.",
  "- 요구 하나에 항목 하나: req는 요구를 짧게, ok는 담겼으면 true, where는 담긴 태그나 줄(안 담겼으면 왜 못 담았는지).",
  "- 일부러 안 담은 것(충돌, 불가능)도 ok false로 쓰고 where에 까닭을 쓴다.");

// checks: 요구사항 체크표 (2026-12-01). 답 뒤에 오므로 스트리밍 중 추론·답 표시는 그대로다 (partialFields는 문자열 칸만 꺼낸다).
const CHECKS = { type: "ARRAY", items: { type: "OBJECT", properties: { req: { type: "STRING" }, ok: { type: "BOOLEAN" }, where: { type: "STRING" } }, required: ["req", "ok"], propertyOrdering: ["req", "ok", "where"] } };
export const SCHEMA_FIRST = { type: "OBJECT", properties: { reasoning: { type: "STRING" }, answer: { type: "STRING" }, checks: CHECKS }, required: ["reasoning", "answer", "checks"], propertyOrdering: ["reasoning", "answer", "checks"] };
export const SCHEMA_STEER = { type: "OBJECT", properties: {
  reasoning: { type: "STRING", description: "사용자가 고친 추론 바로 다음에 이어 쓸 추론. 더할 것이 없으면 빈 글." },
  answer: { type: "STRING" }, checks: CHECKS }, required: ["reasoning", "answer", "checks"], propertyOrdering: ["reasoning", "answer", "checks"] };

// 받은 checks를 [[요구, 담김, 어디]] 꼴로 다듬는다. 모양이 이상한 항목은 버린다.
export const normChecks = (c) => (Array.isArray(c) ? c : []).filter((x) => x && typeof x.req === "string" && x.req.trim()).slice(0, 12).map((x) => [x.req.trim().slice(0, 120), x.ok === true, String(x.where ?? "").trim().slice(0, 160)]);

// 줄 누르기(2026-12-01): '고정: '으로 시작하는 줄은 비서가 글자 그대로 지킨다.
export const LOCK = "고정: ";

// 고친 추론을 마지막 사용자 말 뒤에 붙이는 글.
export const steerText = (base) => lines(
  "[지금까지의 추론 — 사용자가 직접 고침]", base, "",
  "[할 일]",
  "- 위 추론을 맞는 것으로 받아들이고, 그 끝에서 이어서 생각한다.",
  "- 위 추론과 어긋나는 결론을 내지 않는다.",
  "- '고정: '으로 시작하는 줄은 사용자가 못 박은 것이다. 답과 checks에서 반드시 지키고, 지킬 수 없으면 checks에 ok false와 까닭을 쓴다.",
  "- reasoning 칸에는 위 글을 되풀이하지 말고 이어 쓸 줄만 쓴다. 더할 것이 없으면 빈 글로 둔다.");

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
export async function readSSE(res, onText) {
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

