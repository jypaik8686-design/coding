// node 앱/집필방/plan.test.mjs 로 돌린다. 새 책 상담: 칸 적기·허락·되돌리기·보내는 꼴·책 만들기
import assert from "node:assert/strict";
import * as P from "./plan.js";
import { fixBook, readJSON } from "./core.js";
const ST = [{ id: "m", name: "정통 무협", summary: "고풍" }, { id: "h", name: "헤밍웨이체", summary: "단문" }];
const say = (p, v) => P.takeAnswer(p, { reply: "응", choices: [], ...v }, ST);

// 1) 빈 칸은 바로 적고, 되돌리고, 다시 적는다
let p = P.newPlan();
assert.equal(P.hasWork(p), false); assert.equal(P.hasWork(P.newPlan(5000)), false);
let m = say(p, { title: "검의 노래", style: "정통 무협", target: 5000, cards: [{ kind: "인물", name: "이강", text: "주인공" }] });
assert.deepEqual(m.changes.map((c) => [c.k, c.st]), [["title", "done"], ["style", "done"], ["target", "done"], ["card", "done"]]);
assert.equal(p.title, "검의 노래"); assert.equal(p.style, "m"); assert.equal(p.by.title, "ai"); assert.equal(P.filled(p), 4);
assert.equal(P.toggleChange(p, m.changes[0]), true); assert.equal(p.title, ""); assert.equal(m.changes[0].st, "off");
P.toggleChange(p, m.changes[0]); assert.equal(p.title, "검의 노래");
P.toggleChange(p, m.changes[3]); assert.equal(p.cards.length, 0);
P.toggleChange(p, m.changes[3]); assert.equal(p.cards[0].name, "이강");

// 2) AI가 적은 칸은 AI가 고치고, 이름을 바꿔도 카드가 둘이 되지 않는다
m = say(p, { title: "칼의 노래", cards: [{ kind: "인물", name: "이준", was: "이강", text: "주인공, 열아홉" }] });
assert.equal(p.title, "칼의 노래"); assert.equal(p.cards.length, 1); assert.equal(p.cards[0].name, "이준");
P.toggleChange(p, m.changes[1]); assert.equal(p.cards[0].name, "이강"); assert.equal(p.cards[0].by, "ai");

// 3) 사용자가 적은 칸은 묻기만 한다. 허락하면 바뀌고, 되돌리면 다시 사용자 글이 된다
P.userSet(p, "title", "내가 지은 이름"); Object.assign(p.cards[0], { text: "내가 고침", by: "user" });
m = say(p, { title: "AI 이름", cards: [{ kind: "인물", name: "이강", text: "AI 글" }], drop: ["이강"] });
assert.deepEqual(m.changes.map((c) => c.st), ["ask", "ask", "ask"]);
assert.equal(p.title, "내가 지은 이름"); assert.equal(p.cards[0].text, "내가 고침");
P.toggleChange(p, m.changes[0]); assert.equal(p.title, "AI 이름");
P.toggleChange(p, m.changes[0]); assert.equal(p.title, "내가 지은 이름"); assert.equal(p.by.title, "user");
// 적은 뒤 사용자가 손댔으면 되돌리기가 그 글을 지우지 않는다
P.toggleChange(p, m.changes[0]); P.userSet(p, "title", "또 고침"); assert.equal(P.toggleChange(p, m.changes[0]), false); assert.equal(p.title, "또 고침");

// 4) 같은 글·모르는 문체·이상한 값은 무시한다
m = say(p, { title: "또 고침", style: "없는 문체", target: -3, cards: [{ name: "", text: "x" }, null], drop: ["모르는 이"] });
assert.equal(m.changes.length, 0);
assert.throws(() => P.takeAnswer(p, [], ST)); assert.throws(() => P.takeAnswer(p, { reply: "" }, ST));

// 5) 보내는 꼴: 사용자 말로 시작하고 번갈아 온다. 누가 적은 칸인지 알린다
p.msgs = [{ role: "ai", text: "앞", choices: [] }, { role: "user", text: "하나" }, { role: "user", text: "둘" }, { role: "ai", text: "답", choices: ["가", "나"] }, { role: "user", text: "셋" }];
const q = P.buildPlanChat(p, ST);
assert.deepEqual(q.contents.map((c) => c.role), ["user", "model", "user"]);
assert.equal(q.contents[0].parts[0].text, "하나\n\n둘"); assert.ok(q.contents[1].parts[0].text.includes("가 / 나"));
assert.ok(q.system.includes("또 고침 [작가가 적음]")); assert.ok(q.system.includes("정통 무협 [네가 적음]"));

P.toggleChange(p, say(p, { order: "버린 시작" }).changes[0]); assert.ok(/되돌린 것[\s\S]*버린 시작/.test(P.planSystem(p, ST)));

// 모든 칸이 필수(빼면 모델이 말만 하고 안 보낸다), 빈 값은 바꾸지 않는다
assert.deepEqual([...P.PLAN_SCHEMA.required].sort(), Object.keys(P.PLAN_SCHEMA.properties).sort());
assert.equal(say(p, { title: "", intro: "", style: "", target: 0, order: "", cards: [], drop: [] }).changes.length, 0); p.msgs.pop();

// 6) 책 만들기
P.userSet(p, "intro", "무협. 어둡다."); P.userSet(p, "order", "시험에서 떨어진다");
const b = fixBook(P.bookFromPlan(p));
assert.equal(b.title, "또 고침"); assert.equal(b.styleId, "m"); assert.equal(b.target, 5000); assert.equal(b.chapters.length, 1);
assert.equal(b.drafts[b.chapters[0].id].order, "시험에서 떨어진다");
assert.deepEqual(b.cards.map((c) => [c.name, c.mode]), [["작품 소개", "always"], ["이강", "auto"], ["새 책 상담 기록", "never"]]);
const e = P.bookFromPlan(P.newPlan()); assert.equal(e.title, "새 책"); assert.equal(e.cards.length, 0); assert.equal(Object.keys(e.drafts).length, 0);

// 7) 앞뒤에 말이 붙은 JSON
assert.deepEqual(readJSON('네.\n```json\n{"reply":"a","choices":["b"]}\n```', true), { reply: "a", choices: ["b"] });
assert.deepEqual(readJSON('답: [1,2]'), [1, 2]); assert.throws(() => readJSON("없음", true), /읽지 못했어요/);
console.log("plan.test 통과");
