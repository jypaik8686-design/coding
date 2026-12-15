// 용도: 짤뽑기최적화의 단어 사전 찾기(표기 통일·점수·오타)와 비서 후보 뽑기. app.js와 dict.test.mjs가 같은 코드를 쓴다(전문가 검토 2026-12-15 16번).
// app.js가 setDictEnv(tags, store)로 사전(tags.json)과 저장 데이터를 넘겨 준다.
let tags = null, store = null;
export function setDictEnv(t, s) { tags = t; store = s; dictIdx = null; }
export const splitTags = (t) => String(t || "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const dnorm = (x) => String(x || "").normalize("NFC").toLowerCase().replace(/[{}\[\]]/g, "").replace(/^-?\d+(\.\d+)?::|::$/g, "").replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim();
const dsq = (x) => dnorm(x).replace(/\s/g, "");
// 한국어 어미 떼기(내려다봄·내려다보는·내려다보다 → 내려다보). 두 글자 이하는 그대로
const kstem = (x) => { let t = dsq(x); if (t.length <= 2) return t; t = t.replace(/(하는|하다|해서|하고|한|하기|함)$/, "").replace(/(는|다|음|고|게|기|을|를|은|이|가|의|ㅁ)$/, ""); return t.replace(/봄$/, "보").replace(/앉음$|앉아$/, "앉"); };
// 오타 거리(넘으면 바로 그만)
function editDist(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let low = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); low = Math.min(low, cur[j]); }
    if (low > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
let dictIdx = null; // tags를 받은 뒤 한 번 만든다
function dictIndex() {
  if (!tags) return null;
  if (dictIdx?.src === tags) return dictIdx;
  const ko = Object.entries(tags.ko).map(([w, ts]) => ({ w, ts, n: dnorm(w), q: dsq(w), st: kstem(w), pop: tags.n[ts[0]] || 0 }));
  const en = Object.entries(tags.n).map(([t, c]) => ({ t, c, n: dnorm(t), q: dsq(t) }));
  return (dictIdx = { src: tags, ko, en });
}
// 일치 점수: 같음 100 > 어간 같음 95 > 앞이 같음 80 > 낱말 앞이 같음 65 > 오타 1자 55 > 들어 있음 40 > 오타 2자 35. 0이면 안 맞음
function matchScore(qn, qs, qst, n, q, st, fuzzy) {
  if (q === qs) return 100;
  if (st && qst.length >= 2 && st === qst) return 95;
  if (q.startsWith(qs)) return 80;
  if ((" " + n).includes(" " + qn)) return 65;
  if (q.includes(qs)) return 40;
  if (fuzzy && qs.length >= 4) { const e = editDist(qs, q, 2); if (e <= 1) return 55; if (e === 2 && qs.length >= 6) return 35; }
  return 0;
}
function dictSearch(q, max = 20) {
  const qn = dnorm(q), qs = dsq(q), qst = kstem(q);
  if (!qs) return [];
  const pop = (c) => 8 * Math.log10((c || 0) + 1);
  const rows = [];
  const pass = (fuzzy) => {
    for (const e of store.data.userDict) {
      const ts = splitTags(e.tags);
      const sc = Math.max(matchScore(qn, qs, qst, dnorm(e.word), dsq(e.word), kstem(e.word), fuzzy), ...ts.map((t) => matchScore(qn, qs, qst, dnorm(t), dsq(t), "", fuzzy)));
      if (sc) rows.push({ word: e.word, tags: ts, own: true, sc: sc + 10 + pop(tags?.n[dnorm(ts[0])]) });
    }
    const ix = dictIndex();
    if (!ix) return;
    for (const e of ix.ko) { const sc = matchScore(qn, qs, qst, e.n, e.q, e.st, fuzzy); if (sc) rows.push({ word: e.w, tags: e.ts.slice(0, 4), sc: sc + pop(e.pop) }); }
    if (!/[가-힣]/.test(qs)) for (const e of ix.en) { const sc = matchScore(qn, qs, "", e.n, e.q, "", fuzzy); if (sc) rows.push({ word: e.t, tags: [e.t], eng: true, sc: sc + pop(e.c) }); }
  };
  pass(false);
  if (rows.filter((r) => r.sc >= 60).length < 3) { rows.length = 0; pass(true); } // 잘 맞는 게 적을 때만 오타까지
  rows.sort((a, b) => b.sc - a.sc);
  // 같은 태그를 가리키는 줄은 위의 것만. 같은 낱말 내 단어는 한 줄로
  const seenT = new Set(), seenW = new Set(), out = [];
  for (const r of rows) {
    const wk = dsq(r.word);
    if (seenW.has(wk) && !r.own) continue;
    if (r.eng && seenT.has(r.tags[0])) continue;
    seenW.add(wk); r.tags.forEach((t) => seenT.add(dnorm(t)));
    out.push(r);
    if (out.length >= max) break;
  }
  return out;
}

function candidates(text) {
  const out = [], seen = new Set();
  const mine = store.data.userDict.filter((e) => e.word.trim() && splitTags(e.tags).length && text.includes(e.word.trim())).sort((a, b) => b.word.length - a.word.length);
  for (const e of mine) {
    const ts = splitTags(e.tags);
    out.push(`${e.word.trim()} → ${ts.join(", ")} (내 사전)`);
    ts.forEach((t) => seen.add(t.toLowerCase()));
  }
  if (!tags) return out.slice(0, 20);
  // 2026-12-14 오타쿠 검토 D4: 긴 낱말부터 잡고 그 자리는 짧은 낱말이 다시 못 잡게(미소녀 안의 미소 → smile 막음). 게시물 1000 미만은 뺀다
  const used = new Array(text.length).fill(false);
  for (const e of mine) for (let i = text.indexOf(e.word.trim()); i >= 0; i = text.indexOf(e.word.trim(), i + 1)) used.fill(true, i, i + e.word.trim().length);
  const keys = [];
  for (const k of Object.keys(tags.ko).filter((k) => k.length >= 2 && text.includes(k)).sort((a, b) => b.length - a.length)) {
    let hit = false;
    for (let i = text.indexOf(k); i >= 0; i = text.indexOf(k, i + 1)) if (!used.slice(i, i + k.length).some(Boolean)) { used.fill(true, i, i + k.length); hit = true; }
    if (hit) keys.push(k);
  }
  for (const k of keys) {
    for (const t of tags.ko[k].slice(0, 2)) {
      if (seen.has(t) || (tags.n[t] ?? 0) < 1000) continue;
      seen.add(t);
      out.push(`${k} → ${t} (게시물 ${tags.n[t] ?? "수 없음"})`);
    }
    if (out.length >= 20) break;
  }
  return out;
}


export { dnorm, dsq, kstem, editDist, dictSearch, candidates };
