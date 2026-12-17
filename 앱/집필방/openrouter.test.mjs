// node 앱/집필방/openrouter.test.mjs 로 돌린다. 망에 나가지 않고 가짜 fetch로 본다.
import assert from "node:assert/strict";
import * as OR from "./openrouter.js";
import * as C from "./core.js";

// 1) 모델 id로 갈림
assert.equal(OR.isOR("anthropic/claude-x"), true);
assert.equal(OR.isOR("gemini-4-carbon"), false);

// 2) 제미니 꼴 → 오픈라우터 꼴
const p = { system: "시스템", contents: [{ role: "user", parts: [{ text: "「1화」를 써라." }] }, { role: "model", parts: [{ text: "본문" }] }, { role: "user", parts: [{ text: "지시" }] }] };
assert.deepEqual(OR.toMessages(p), [
  { role: "system", content: "시스템" }, { role: "user", content: "「1화」를 써라." }, { role: "assistant", content: "본문" }, { role: "user", content: "지시" },
]);
assert.deepEqual(OR.toMessages("그냥"), [{ role: "user", content: "그냥" }]);
assert.deepEqual(OR.toJSONSchema(C.CARD_SCHEMA).items.properties.name, { type: "string" });
const b = OR.body("a/b", p, { temp: 0.7, maxTok: 32768, out: 8000, think: "high", json: C.CARD_SCHEMA }, true);
assert.equal(b.max_tokens, 8000);
assert.deepEqual(b.reasoning, { effort: "high" });
assert.equal(b.response_format.json_schema.schema.type, "object", "배열은 감싼다");
assert.equal(b.response_format.json_schema.schema.properties.items.type, "array");
assert.equal(b.stream, true);
assert.equal(OR.body("a/b", "x", { maxTok: 4096 }).max_tokens, 4096, "한도를 모르면 설정값");
assert.equal(OR.body("a/b", "x", { think: "auto" }).reasoning, undefined);

// 3) 답 읽기
assert.equal(OR.finOf("length"), "MAX_TOKENS");
assert.equal(OR.finOf("content_filter"), "CONTENT_FILTER");
const u = OR.usageOf({ prompt_tokens: 100, completion_tokens: 40, cost: 0.01, prompt_tokens_details: { cached_tokens: 30 }, completion_tokens_details: { reasoning_tokens: 15 } });
assert.deepEqual(u, { promptTokenCount: 100, cachedContentTokenCount: 30, candidatesTokenCount: 25, thoughtsTokenCount: 15, cost: 0.01 });
const ro = OR.readOut({ choices: [{ message: { content: "답", reasoning: "생각" }, finish_reason: "stop" }] });
assert.equal(ro.text, "답"); assert.equal(ro.thought, "생각"); assert.equal(ro.fin, "STOP");
assert.equal(C.troubleOf(ro), null);
assert.equal(C.troubleOf({ text: "", fin: "CONTENT_FILTER" }), "block");
assert.match(C.whyStopped({ text: "", fin: "CONTENT_FILTER" }), /필터/);
assert.equal(C.errorKind("오픈라우터 HTTP 503 — down"), "block");
assert.equal(C.errorKind("오픈라우터 HTTP 402 — no credits"), null);

// 4) 가짜 fetch로 흘려 받기·JSON 받기
const sent = [];
const enc = new TextEncoder();
globalThis.fetch = async (url, opt) => {
  new Headers(opt.headers); // 브라우저처럼 머리글에 ISO-8859-1 밖 글자가 있으면 여기서 터진다
  sent.push({ url, body: JSON.parse(opt.body), auth: opt.headers.Authorization });
  const body = JSON.parse(opt.body);
  if (body.stream) {
    const ev = [": OPENROUTER PROCESSING\n\n", 'data: {"choices":[{"delta":{"content":"가"}}]}\n\ndata: {"choi', 'ces":[{"delta":{"content":"나"}}]}\n\n', "data: {깨진 줄\n\n",
      'data: {"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"prompt_tokens":5,"completion_tokens":3,"cost":0.001}}\n\n', "data: [DONE]\n\n"];
    return new Response(new ReadableStream({ start(c) { ev.forEach((e) => c.enqueue(enc.encode(e))); c.close(); } }), { status: 200 });
  }
  if (body.response_format && sent.length === 2) return new Response(JSON.stringify({ error: { message: "response_format not supported" } }), { status: 400 });
  return new Response(JSON.stringify({ choices: [{ message: { content: '```json\n{"items":[{"kind":"인물","name":"갑","text":"을"}]}\n```' }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
};
let seen = "";
const out = await OR.call("a/b", p, { orKey: "K", maxTok: 100 }, (t) => { seen = t; });
assert.equal(out.text, "가나", "조각나 온 줄은 이어 붙이고, 깨진 줄은 버린다");
assert.equal(seen, "가나");
assert.equal(out.fin, "MAX_TOKENS");
assert.equal(out.u.cost, 0.001);
assert.equal(sent[0].auth, "Bearer K");
const j = await OR.callJSON("a/b", "카드", { orKey: "K" }, C.CARD_SCHEMA);
assert.equal(sent.length, 3, "스키마를 못 받으면 스키마 없이 한 번 더");
assert.ok(!sent[2].body.response_format);
assert.deepEqual(j.value, [{ kind: "인물", name: "갑", text: "을" }]);
// 5) 키 다듬기·검사
assert.equal(C.cleanKey(" sk-or-1​23\n"), "sk-or-123");
await assert.rejects(OR.call("a/b", "x", { orKey: "sk-or-키" }, () => {}), /키에 영문·숫자·기호가 아닌 글자/);
await assert.rejects(OR.call("a/b", "x", { orKey: "" }), /키가 비어/);
console.log("오픈라우터 시험 모두 통과");
