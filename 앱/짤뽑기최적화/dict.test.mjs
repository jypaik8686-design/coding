// 사전 찾기 시험 (2026-12-14 오타쿠 검토 D2·D3·D4). 돌리기: node --test coding/앱/짤뽑기최적화/dict.test.mjs
// 앱과 같은 dict.js를 불러 tags.json으로 돌린다(브라우저 없이).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const dir = path.dirname(fileURLToPath(import.meta.url));
import { setDictEnv, dictSearch, candidates } from "./dict.js";
const tags = JSON.parse(fs.readFileSync(path.join(dir, "tags.json"), "utf8"));
const store = { data: { userDict: [{ word: "로우앵글", tags: "from below" }, { word: "내려다보는", tags: "looking down" }] } };
setDictEnv(tags, store);
const top = (q) => dictSearch(q, 5)[0]?.tags[0];

test("표기가 달라도 찾는다 (밑줄·붙여 쓰기·띄어쓰기·오타)", () => {
  for (const q of ["blonde_hair", "blondehair", "Blonde Hair", "{blonde hair}", "blnde hair"]) assert.equal(top(q), "blonde hair", q);
  assert.equal(top("frombelow"), "from below");
  assert.equal(top("로우 앵글"), "from below");
});
test("같은 것이 위로: 정확 > 앞 일치 > 부분", () => {
  assert.equal(dictSearch("금발")[0].word, "금발");
  assert.equal(top("sit"), "sitting");
});
test("비서 후보: 긴 낱말이 잡은 자리는 짧은 낱말이 다시 못 잡고, 약한 태그는 뺀다", () => {
  const c = candidates("미소녀가 내려다보는 메이드");
  assert.ok(c.some((x) => x.startsWith("미소녀 →")));
  assert.ok(!c.some((x) => x.startsWith("미소 →")), c.join(" / "));
  assert.ok(c.some((x) => x.includes("(내 사전)")));
});
test("한국어 기본 낱말 (2026-12-14 별칭 3천여 개 더함)", () => {
  assert.equal(top("은발"), "white hair");
  assert.equal(top("교복"), "school uniform");
  assert.equal(top("앉음"), "sitting");
  assert.equal(top("세일러복"), "serafuku");
});
