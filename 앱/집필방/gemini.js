// 집필방 v3 — Gemini API 부르기. 키는 x-goog-api-key 머리글로만 보낸다(주소에 안 붙인다).
import { checkKey } from "./core.js";
export const API = "https://generativelanguage.googleapis.com/v1beta/models/";
/* 구글 클라우드 크레딧으로 부르는 길(Vertex). 보내는 글의 꼴은 같고 주소와 키만 다르다. 모델 목록 주소는 없다 */
export const CREDIT_API = "https://aiplatform.googleapis.com/v1/publishers/google/models/";
/* 크레딧이 끝나는 날. 이날부터는 카드로 청구될 수 있어 크레딧 길을 막는다 */
export const CREDIT_END = "2027-02-15";
export const creditOver = (now = new Date()) => now >= new Date(CREDIT_END + "T00:00:00");
/** 지금 고른 길의 제미니 키 */
export const keyOf = (p) => (p.credit ? p.ckey : p.key) || "";
function apiOf(cfg) {
  if (!cfg.credit) return API;
  if (creditOver()) throw new Error("구글 크레딧 기간이 끝났어요(" + CREDIT_END + "). 카드로 청구되지 않게 멈췄어요. 앱 설정에서 AI Studio 키로 바꿔 주세요.");
  return CREDIT_API;
}
export const CATS = ["HARM_CATEGORY_HARASSMENT", "HARM_CATEGORY_HATE_SPEECH", "HARM_CATEGORY_SEXUALLY_EXPLICIT", "HARM_CATEGORY_DANGEROUS_CONTENT"];
/* 알려진 모델(목록을 못 불러올 때 씀). 출력 한도는 2026-12-05 models 목록 값 */
export const KNOWN = [
  { id: "gemini-4-carbon", name: "카본", out: 32768 },
  { id: "gemini-4-neon", name: "네온", out: 65536 },
  { id: "gemini-4-argon", name: "아르곤", out: 32768 },
  { id: "gemini-3.8-flash", name: "플래시", out: 65536 },
];
export const RESCUE = ["gemini-4-carbon", "gemini-4-neon", "gemini-4-argon"];
/* 아르곤 단가(옛 앱 값, 확인 못 함). 나머지는 비용을 안 셈 */
const PRICE = { "gemini-4-argon": { i: 2, o: 10, c: 0.1 } };

let models = KNOWN.slice();
export const modelList = () => models;
export function setModels(l) { if (Array.isArray(l) && l.length && l.every((m) => m && m.id)) models = l; }
export const modelName = (id) => (models.find((m) => m.id === id) || KNOWN.find((m) => m.id === id) || { name: id }).name;
export const outMax = (id) => (models.find((m) => m.id === id) || KNOWN.find((m) => m.id === id) || { out: 32768 }).out;

/** 키로 쓸 수 있는 글쓰기 모델 목록을 불러온다. 실패하면 알려진 목록 그대로 */
export async function loadModels(key) {
  if (!key) return models;
  const res = await fetch(API.replace(/\/$/, "") + "?pageSize=200", { headers: { "x-goog-api-key": checkKey(key, "Gemini") } });
  if (!res.ok) throw new Error("HTTP " + res.status + " — 모델 목록을 못 불러왔어요");
  const data = await res.json();
  const got = (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent") && /^models\/gemini/.test(m.name) && !/embedding|image|tts|audio|live/i.test(m.name))
    .map((m) => {
      const id = m.name.replace(/^models\//, "");
      const k = KNOWN.find((x) => x.id === id);
      return { id, name: k ? k.name : m.displayName || id, out: m.outputTokenLimit || (k && k.out) || 32768 };
    });
  if (got.length) {
    // 알려진 것을 앞에, 나머지는 이름순
    got.sort((a, b) => {
      const ia = KNOWN.findIndex((k) => k.id === a.id), ib = KNOWN.findIndex((k) => k.id === b.id);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.id.localeCompare(b.id);
    });
    models = got;
  }
  return models;
}

/**
 * prompt: 문자열 또는 {system, contents}
 * cfg: {key, temp, maxTok, think:'auto'|'low'|'high', thought:bool, sf:[4], json?:schema}
 */
export function body(model, prompt, cfg) {
  const g = { temperature: cfg.temp ?? 0.9, maxOutputTokens: Math.min(cfg.maxTok || 32768, outMax(model)) };
  if (cfg.think === "low" || cfg.think === "high") g.thinkingConfig = { thinkingLevel: cfg.think };
  if (cfg.thought) { g.thinkingConfig = g.thinkingConfig || {}; g.thinkingConfig.includeThoughts = true; }
  if (cfg.json) { g.responseMimeType = "application/json"; g.responseSchema = cfg.json; }
  const b = typeof prompt === "string"
    ? { contents: [{ role: "user", parts: [{ text: prompt }] }] }
    : { systemInstruction: { parts: [{ text: prompt.system }] }, contents: prompt.contents };
  b.generationConfig = g;
  b.safetySettings = CATS.map((c, i) => ({ category: c, threshold: (cfg.sf && cfg.sf[i]) || "OFF" }));
  return b;
}
const headers = (key) => ({ "Content-Type": "application/json", "x-goog-api-key": checkKey(key, "Gemini") });
const partsText = (parts, th) => parts.filter((p) => p.text && !!p.thought === th).map((p) => p.text).join("");

async function errOf(res) {
  const t = await res.text();
  let msg = t.slice(0, 600);
  try { const d = JSON.parse(t); if (d.error && d.error.message) msg = d.error.message; } catch {}
  const e = new Error("HTTP " + res.status + " — " + msg);
  e.status = res.status;
  e.fallback = res.status === 404 || /unsupported|is not supported/i.test(msg);
  return e;
}
export function readOut(data) {
  const cand = data.candidates && data.candidates[0];
  const parts = (cand && cand.content && cand.content.parts) || [];
  return {
    text: partsText(parts, false), thought: partsText(parts, true),
    fin: (cand && cand.finishReason) || (data.promptFeedback && data.promptFeedback.blockReason) || "",
    u: data.usageMetadata || {},
    ratings: (cand && cand.safetyRatings) || (data.promptFeedback && data.promptFeedback.safetyRatings) || null,
  };
}
export async function callPlain(model, prompt, cfg, signal) {
  const res = await fetch(apiOf(cfg) + model + ":generateContent", { method: "POST", headers: headers(cfg.key), body: JSON.stringify(body(model, prompt, cfg)), signal });
  if (!res.ok) throw await errOf(res);
  return readOut(await res.json());
}
/** 흘려 받기. onDelta(text, thought) */
export async function callStream(model, prompt, cfg, onDelta, signal) {
  const out = { text: "", thought: "", fin: "", u: {}, ratings: null };
  let res;
  try {
    res = await fetch(apiOf(cfg) + model + ":streamGenerateContent?alt=sse", { method: "POST", headers: headers(cfg.key), body: JSON.stringify(body(model, prompt, cfg)), signal });
  } catch (e) { if (e.name === "AbortError") return { ...out, fin: "ABORTED" }; throw e; }
  if (!res.ok) throw await errOf(res);
  const reader = res.body.getReader(), dec = new TextDecoder("utf-8");
  let buf = "";
  const line = (L) => {
    L = L.trim(); if (!L.startsWith("data:")) return;
    const p = L.slice(5).trim(); if (p === "[DONE]") return;
    let d; try { d = JSON.parse(p); } catch { return; }
    const cand = d.candidates && d.candidates[0];
    if (cand && cand.content && cand.content.parts) {
      const th = partsText(cand.content.parts, true), tx = partsText(cand.content.parts, false);
      if (th) out.thought += th;
      if (tx) out.text += tx;
      if (th || tx) onDelta(out.text, out.thought);
    }
    if (cand && cand.safetyRatings) out.ratings = cand.safetyRatings;
    if (d.promptFeedback && d.promptFeedback.safetyRatings) out.ratings = out.ratings || d.promptFeedback.safetyRatings;
    if (cand && cand.finishReason) out.fin = cand.finishReason;
    if (d.usageMetadata) out.u = d.usageMetadata;
    if (d.promptFeedback && d.promptFeedback.blockReason) out.fin = out.fin || d.promptFeedback.blockReason;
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
  return out;
}
export async function call(model, prompt, cfg, onDelta, signal) {
  if (!onDelta) return callPlain(model, prompt, cfg, signal);
  try { return await callStream(model, prompt, cfg, onDelta, signal); }
  catch (e) { if (e.fallback) { const o = await callPlain(model, prompt, cfg, signal); if (o.text) onDelta(o.text, o.thought); return o; } throw e; }
}
/** JSON 답(배열)을 받는다 */
export async function callJSON(model, prompt, cfg, schema, signal) {
  const out = await callPlain(model, prompt, { ...cfg, json: schema, thought: false }, signal);
  if (!out.text) throw new Error("빈 답이 왔어요" + (out.fin ? " (" + out.fin + ")" : ""));
  let v;
  try { v = JSON.parse(out.text); } catch { const m = out.text.match(/\[[\s\S]*\]/); if (!m) throw new Error("답을 읽지 못했어요"); v = JSON.parse(m[0]); }
  return { value: v, u: out.u };
}
export function costOf(u, model) {
  const pr = PRICE[model]; if (!pr) return null;
  const cached = u.cachedContentTokenCount || 0, inTok = u.promptTokenCount || 0;
  const out = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
  return Math.max(0, inTok - cached) / 1e6 * pr.i + cached / 1e6 * pr.c + out / 1e6 * pr.o;
}
