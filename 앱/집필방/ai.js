// 집필방 v3 — AI 갈림길. 모델 id에 "/"가 있으면 오픈라우터, 없으면 제미니로 보낸다.
// app.js는 이 파일만 부른다. 답의 모양은 두 쪽이 같다.
import * as GM from "./gemini.js";
import * as OR from "./openrouter.js";

export const CATS = GM.CATS;
export const isOR = OR.isOR;
export const loadORModels = OR.loadORModels;

let orPicked = []; // 앱 설정에서 고른 오픈라우터 모델 [{id,name,out,pi,po,…}]
export function setORModels(l) { orPicked = Array.isArray(l) ? l.filter((m) => m && OR.isOR(m.id)) : []; }
export const orModels = () => orPicked;

export const setModels = GM.setModels;
export const loadModels = GM.loadModels;
export const keyOf = GM.keyOf;
export const CREDIT_END = GM.CREDIT_END;
/** 고를 수 있는 모델: 제미니 목록 + 고른 오픈라우터 모델 */
export const modelList = () => [...GM.modelList(), ...orPicked.map((m) => ({ ...m, name: m.name + " · 오픈라우터" }))];
const orOf = (id) => orPicked.find((m) => m.id === id);
export const modelName = (id) => (OR.isOR(id) ? (orOf(id) ? orOf(id).name : id) : GM.modelName(id));
/** 그 모델에 필요한 키가 있는지 */
export const hasKey = (id, prefs) => !!(OR.isOR(id) ? prefs.orKey : GM.keyOf(prefs));
export const provider = (id) => (OR.isOR(id) ? "오픈라우터" : "Gemini");

/** 거절·막힘 때 차례로 바꿔 볼 모델: 제미니 셋(키가 있을 때) + 고른 오픈라우터 모델(키가 있을 때) */
export function rescueList(prefs) {
  const g = GM.keyOf(prefs) ? GM.RESCUE.filter((m) => GM.modelList().some((x) => x.id === m)) : [];
  const o = prefs.orKey ? orPicked.map((m) => m.id) : [];
  return [...g, ...o];
}

const orCfg = (model, cfg) => ({ ...cfg, out: (orOf(model) || {}).out || 0 });
export function call(model, prompt, cfg, onDelta, signal) {
  return OR.isOR(model) ? OR.call(model, prompt, orCfg(model, cfg), onDelta, signal) : GM.call(model, prompt, cfg, onDelta, signal);
}
export function callJSON(model, prompt, cfg, schema, signal) {
  return OR.isOR(model) ? OR.callJSON(model, prompt, orCfg(model, cfg), schema, signal) : GM.callJSON(model, prompt, cfg, schema, signal);
}
/** 이번 요청 값(달러). 오픈라우터는 답에 실려 온 값, 제미니는 아는 단가로 어림. 모르면 null */
export function costOf(u, model) {
  if (OR.isOR(model)) {
    if (typeof u.cost === "number") return u.cost;
    const m = orOf(model); if (!m || m.pi == null || m.po == null) return null;
    return (u.promptTokenCount || 0) / 1e6 * m.pi + ((u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0)) / 1e6 * m.po;
  }
  return GM.costOf(u, model);
}
