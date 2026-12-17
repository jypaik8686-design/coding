// 집필방 v3 — OpenRouter 부르기. 키는 Authorization 머리글로만 보낸다.
// 머리글 값은 브라우저가 ISO-8859-1만 받으므로 영문으로만 쓴다(한글이면 fetch가 바로 실패한다).
// 답은 gemini.js와 같은 모양 {text, thought, fin, u, ratings}으로 돌려줘서 나머지 코드는 어느 쪽인지 몰라도 된다.
import { checkKey } from "./core.js";
export const OR_API = "https://openrouter.ai/api/v1/";

/** 모델 id에 "/"가 있으면 오픈라우터 모델(예: anthropic/claude-…, google/gemini-…) */
export const isOR = (id) => typeof id === "string" && id.includes("/");

/** OpenRouter models 목록 한 줄 → 집필방 모델 */
export function fromList(m) {
  const per = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n * 1e6 : null; };
  const sp = m.supported_parameters || [];
  return {
    id: m.id,
    name: m.name || m.id,
    out: (m.top_provider && m.top_provider.max_completion_tokens) || 0,
    ctx: m.context_length || 0,
    pi: per(m.pricing && m.pricing.prompt), po: per(m.pricing && m.pricing.completion), // 100만 토큰당 달러
    reason: sp.includes("reasoning"),
    json: sp.includes("structured_outputs") || sp.includes("response_format"),
  };
}
/** 글을 받는 모델만(그림·소리만 내는 것 빼고) */
export async function loadORModels(key) {
  const res = await fetch(OR_API + "models", { headers: key ? { Authorization: "Bearer " + checkKey(key, "오픈라우터") } : {} });
  if (!res.ok) throw await errOf(res);
  const data = await res.json();
  return (data.data || [])
    .filter((m) => m && m.id && ((m.architecture && m.architecture.output_modalities) || ["text"]).includes("text"))
    .map(fromList)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** 제미니 꼴 스키마(type: "ARRAY" 등 대문자) → JSON Schema(소문자) */
export function toJSONSchema(s) {
  if (!s || typeof s !== "object") return s;
  if (Array.isArray(s)) return s.map(toJSONSchema);
  const o = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === "propertyOrdering" || k === "nullable") continue;
    if (k === "type" && typeof v === "string") o.type = v.toLowerCase();
    else if (k === "properties") o.properties = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, toJSONSchema(pv)]));
    else if (k === "items") o.items = toJSONSchema(v);
    else o[k] = v;
  }
  return o;
}
/** 제미니 꼴 prompt(문자열 또는 {system, contents}) → messages */
export function toMessages(prompt) {
  if (typeof prompt === "string") return [{ role: "user", content: prompt }];
  const ms = [];
  if (prompt.system) ms.push({ role: "system", content: prompt.system });
  for (const c of prompt.contents || []) {
    const text = (c.parts || []).map((p) => p.text || "").join("");
    ms.push({ role: c.role === "model" ? "assistant" : "user", content: text });
  }
  return ms;
}
/**
 * cfg: {orKey, temp, maxTok, think:'auto'|'low'|'high', thought:bool, json?:schema, out?:모델 출력 한도}
 * 배열 스키마는 대부분의 모델이 뿌리에 못 받아서 {items: […]}로 감싼다(callJSON이 다시 푼다).
 */
export function body(model, prompt, cfg, stream) {
  const b = { model, messages: toMessages(prompt), temperature: cfg.temp ?? 0.9 };
  const cap = cfg.out || 0;
  b.max_tokens = cap ? Math.min(cfg.maxTok || 32768, cap) : cfg.maxTok || 32768;
  if (cfg.think === "low" || cfg.think === "high") b.reasoning = { effort: cfg.think };
  if (cfg.json) {
    const s = toJSONSchema(cfg.json);
    const root = s.type === "array" ? { type: "object", properties: { items: s }, required: ["items"] } : s;
    b.response_format = { type: "json_schema", json_schema: { name: "answer", schema: root } };
  }
  if (stream) { b.stream = true; b.usage = { include: true }; }
  return b;
}
const headers = (key) => ({
  "Content-Type": "application/json",
  Authorization: "Bearer " + checkKey(key, "오픈라우터"),
  "X-Title": "Jipilbang",
});
/** OpenRouter의 끝난 까닭 → 제미니 이름(core.js의 troubleOf·whyStopped가 읽는 이름) */
export function finOf(f) {
  return f === "stop" ? "STOP" : f === "length" ? "MAX_TOKENS" : f === "content_filter" ? "CONTENT_FILTER" : f === "error" ? "ERROR" : f ? String(f).toUpperCase() : "";
}
/** OpenRouter usage → 제미니 꼴 usage (+ cost: 이번 요청 값, 달러) */
export function usageOf(u) {
  if (!u) return {};
  const th = (u.completion_tokens_details && u.completion_tokens_details.reasoning_tokens) || 0;
  return {
    promptTokenCount: u.prompt_tokens || 0,
    cachedContentTokenCount: (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || 0,
    candidatesTokenCount: Math.max(0, (u.completion_tokens || 0) - th),
    thoughtsTokenCount: th,
    cost: typeof u.cost === "number" ? u.cost : undefined,
  };
}
const reasonText = (m) => {
  if (!m) return "";
  if (typeof m.reasoning === "string" && m.reasoning) return m.reasoning;
  return (m.reasoning_details || []).map((r) => r.text || r.summary || "").join("");
};
export async function errOf(res) {
  const t = await res.text();
  let msg = t.slice(0, 600), meta = null;
  try { const d = JSON.parse(t); if (d.error) { msg = d.error.message || msg; meta = d.error.metadata || null; } } catch {}
  if (res.status === 403 && meta && meta.reasons) msg = "검열에 걸렸어요(moderation): " + [].concat(meta.reasons).join(", ");
  const e = new Error("오픈라우터 HTTP " + res.status + " — " + msg);
  e.status = res.status;
  return e;
}
export function readOut(data) {
  if (data.error && !(data.choices && data.choices.length)) throw new Error("오픈라우터 오류 — " + (data.error.message || JSON.stringify(data.error).slice(0, 200)));
  const ch = (data.choices && data.choices[0]) || {};
  const msg = ch.message || {};
  return {
    text: typeof msg.content === "string" ? msg.content : "",
    thought: reasonText(msg),
    fin: finOf(ch.finish_reason),
    u: usageOf(data.usage),
    ratings: null,
    err: ch.error ? ch.error.message || "" : "",
  };
}
export async function callPlain(model, prompt, cfg, signal) {
  const res = await fetch(OR_API + "chat/completions", { method: "POST", headers: headers(cfg.orKey), body: JSON.stringify(body(model, prompt, cfg, false)), signal });
  if (!res.ok) throw await errOf(res);
  return readOut(await res.json());
}
/** 흘려 받기. onDelta(text, thought). ": OPENROUTER PROCESSING" 같은 주석 줄은 건너뛴다 */
export async function callStream(model, prompt, cfg, onDelta, signal) {
  const out = { text: "", thought: "", fin: "", u: {}, ratings: null, err: "" };
  let res;
  try {
    res = await fetch(OR_API + "chat/completions", { method: "POST", headers: headers(cfg.orKey), body: JSON.stringify(body(model, prompt, cfg, true)), signal });
  } catch (e) { if (e.name === "AbortError") return { ...out, fin: "ABORTED" }; throw e; }
  if (!res.ok) throw await errOf(res);
  const reader = res.body.getReader(), dec = new TextDecoder("utf-8");
  let buf = "";
  const line = (L) => {
    L = L.trim(); if (!L.startsWith("data:")) return; // 빈 줄·":" 주석 줄은 버린다
    const p = L.slice(5).trim(); if (p === "[DONE]") return;
    let d; try { d = JSON.parse(p); } catch { return; }
    if (d.error) { out.err = d.error.message || "스트림 중 오류"; out.fin = "ERROR"; }
    const ch = d.choices && d.choices[0];
    if (ch) {
      const dl = ch.delta || {};
      const th = reasonText(dl), tx = typeof dl.content === "string" ? dl.content : "";
      if (th) out.thought += th;
      if (tx) out.text += tx;
      if (th || tx) onDelta(out.text, out.thought);
      if (ch.finish_reason) out.fin = finOf(ch.finish_reason);
      if (ch.error) { out.err = ch.error.message || out.err; out.fin = "ERROR"; }
    }
    if (d.usage) out.u = usageOf(d.usage);
  };
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) { if (buf) line(buf); break; }
      buf += dec.decode(r.value, { stream: true });
      const lines = buf.split("\n"); buf = lines.pop();
      lines.forEach(line);
    }
  } catch (e) { if (e.name === "AbortError") { out.fin = out.fin || "ABORTED"; return out; } throw e; }
  if (out.fin === "ERROR" && !out.text) throw new Error("오픈라우터 HTTP 502 — " + (out.err || "스트림 중 오류"));
  return out;
}
export async function call(model, prompt, cfg, onDelta, signal) {
  if (!onDelta) return callPlain(model, prompt, cfg, signal);
  return callStream(model, prompt, cfg, onDelta, signal);
}
/** JSON 답(배열)을 받는다. 스키마를 못 받는 모델이면 스키마 없이 한 번 더 */
export async function callJSON(model, prompt, cfg, schema, signal) {
  let out;
  try { out = await callPlain(model, prompt, { ...cfg, json: schema, think: "auto" }, signal); }
  catch (e) {
    if (e.status !== 400) throw e;
    out = await callPlain(model, prompt, { ...cfg, think: "auto" }, signal);
  }
  if (!out.text) throw new Error("빈 답이 왔어요" + (out.fin ? " (" + out.fin + ")" : ""));
  let v;
  const t = out.text.replace(/^```(?:json)?\s*|\s*```$/g, "");
  try { v = JSON.parse(t); } catch { const m = t.match(/\[[\s\S]*\]/); if (!m) throw new Error("답을 읽지 못했어요"); v = JSON.parse(m[0]); }
  if (String(schema && schema.type).toLowerCase() === "array" && v && !Array.isArray(v) && Array.isArray(v.items)) v = v.items;
  return { value: v, u: out.u };
}
