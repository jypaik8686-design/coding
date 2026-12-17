// node 앱/집필방/core.test.mjs 로 돌린다
import assert from "node:assert/strict";
import * as C from "./core.js";
import { prefsFromOld, readBackup } from "./store.js";

// 1) 옛 원고 나누기
const ms = "머리말 조금\n\n1화 시작\n첫 화 본문\n\n## 제2화: 둘\n둘째 본문\n\n3화\n셋째";
const eps = C.splitManuscript(ms);
assert.deepEqual(eps.map((e) => e.title), ["앞부분", "1화 시작", "제2화: 둘", "3화"]);
assert.equal(eps[2].body, "둘째 본문");
assert.deepEqual(C.splitManuscript("화 표시 없음"), [{ title: "원고 전체", body: "화 표시 없음" }]);

// 2) 옛 서재 옮기기
const old = { books: [{ id: "b1", title: "검의 노래", styleId: "b_murim", texts: { sys: "SYS", bible: "제목: 검의 노래\n주인공 이강", ms, order: "다음엔 싸움", outline: "" }, ledger: [{ t: "1" }], totals: { in: 5, cached: 1, out: 2, cost: 0 } }], cur: "b1", styles: [{ id: "s1", name: "내 문체", rules: "짧게" }] };
const lib = C.libFromOld(old);
assert.equal(lib.v, 3); assert.equal(lib.cur, "b1"); assert.equal(lib.styles.length, 1);
const b = lib.books[0];
assert.equal(b.sys, "SYS"); assert.equal(b.chapters.length, 4); assert.equal(b.cards[0].mode, "always");
assert.ok(b.cards[0].text.includes("이강"));
assert.equal(b.drafts[b.chapters[3].id].order, "다음엔 싸움");
const v1 = C.libFromOld({ texts: { bible: "작품명: 한 권", ms: "1화\n가" } });
assert.equal(v1.books[0].title, "한 권");

// 3) 화 번호
assert.equal(C.nextTitle(b), "4화");
b.chapters.splice(2, 1); assert.equal(C.renumber(b), 1); assert.equal(b.chapters[2].title, "2화");

// 4) 카드 고르기
const bk = C.newBook("t");
bk.cards = [
  { id: "a", kind: "인물", name: "이강", alias: "강이, 사형", text: "주인공", mode: "auto" },
  { id: "b", kind: "장소", name: "청운각", alias: "", text: "본산", mode: "auto" },
  { id: "c", kind: "설정", name: "규칙", alias: "", text: "늘", mode: "always" },
  { id: "d", kind: "인물", name: "악역", alias: "", text: "x", mode: "never" },
];
const p1 = C.pickCards(bk.cards, "사형이 웃었다. 악역도.");
assert.deepEqual(p1.map((x) => x.card.id), ["a", "c"]);
assert.deepEqual(C.pickCards(bk.cards, "청운각", { off: ["b"], on: ["d"] }).map((x) => x.card.id), ["c", "d"]);

// 5) 쓰기 요청 꼴
bk.chapters = [C.newChapter("1화", "이강이 청운각에 왔다."), C.newChapter("2화", "둘째 날."), C.newChapter("3화", "")];
const w = C.buildWrite({ book: bk, chapter: bk.chapters[2], order: "싸움" });
assert.equal(w.contents.length, 5);
assert.equal(w.contents[0].parts[0].text, "「1화」를 써라.");
assert.equal(w.contents[1].role, "model");
assert.ok(w.contents[4].parts[0].text.includes("【지시】"));
assert.ok(w.system.includes("청운각"));   // 앞 화에 나온 카드
const r = C.buildWrite({ book: bk, chapter: bk.chapters[2], send: { send: "recap", keep: 1 } });
assert.equal(r.contents[0].parts[0].text, "지금까지 쓴 앞 화들을 화마다 요약해라.");
assert.equal(r.contents.length, 5);
const t = C.buildWrite({ book: bk, chapter: bk.chapters[2], send: { send: "tail", tail: 5 } });
assert.equal(t.contents.length, 3);
const c = C.buildWrite({ book: bk, chapter: bk.chapters[1], mode: "continue" });
assert.equal(c.contents.at(-2).parts[0].text, "둘째 날.");

// 6) 다시 쓰기 가장자리
assert.equal(C.keepEdges("  가나 \n", "다라"), "  다라 \n");

// 7) 자동 다시 쓰기 순서
const sf = ["BLOCK_ONLY_HIGH", "OFF", "OFF", "OFF"];
let n = C.autoNext({}, "gemini-4-carbon", "safety", { sf, rescue: ["gemini-4-carbon", "gemini-4-neon"] });
assert.deepEqual(n.sf, ["OFF", "OFF", "OFF", "OFF"]);
n = C.autoNext(n.opt, "gemini-4-carbon", "refuse", { sf: n.sf, rescue: ["gemini-4-carbon", "gemini-4-neon"] });
assert.equal(n.opt.model, "gemini-4-neon");
n = C.autoNext(n.opt, "gemini-4-neon", "refuse", { sf, rescue: ["gemini-4-carbon", "gemini-4-neon"] });
assert.equal(n.opt.tail, true);
assert.equal(C.looksRefusal("죄송하지만 그런 장면은 작성할 수 없습니다."), true);
assert.equal(C.looksRefusal("그는 칼을 뽑았다."), false);

// 8) 제안 합치기
const mg = C.mergeSuggestions(bk, [{ kind: "인물", name: "강이", text: "다쳤다" }, { kind: "물건", name: "청강검", text: "검" }], "3화");
assert.deepEqual(mg, { added: 1, appended: 1 });
assert.ok(bk.cards[0].text.includes("【3화】 다쳤다"));

// 9) 찾기, diff, EPUB
assert.equal(C.searchBook(bk, "청운각").length, 1);
assert.ok(C.diffWords("가 나 다", "가 라 다").includes("<del>나</del>"));
const z = C.makeEpub(bk);
assert.equal(new TextDecoder().decode(z.slice(30, 38)), "mimetype");

// 10) 설정·백업 옮기기
const pr = prefsFromOld({ v: 2, key: "K", save: true, model: "gemini-4-argon", mt: "8192", sf: ["OFF", "OFF", "BLOCK_NONE", "OFF"], tgt: "5000", bsug: false });
assert.equal(pr.model, "gemini-4-argon"); assert.equal(pr.maxTok, 8192); assert.equal(pr.target, 5000); assert.equal(pr.suggest, false); assert.equal(pr.key, "K");
assert.equal(prefsFromOld({ model: "gemini-4-argon", mt: "8192" }).model, "gemini-4-carbon");
assert.equal(prefsFromOld({ key: "K", save: false }).key, "");
assert.equal(readBackup({ kind: "jipilbang-lib", v: 2, lib: old }).books.length, 1);
assert.equal(readBackup({ texts: { ms: "1화\n가" } }, "백업.json").books[0].title, "백업");
assert.throws(() => readBackup({ x: 1 }));
console.log("core 시험 모두 통과");
