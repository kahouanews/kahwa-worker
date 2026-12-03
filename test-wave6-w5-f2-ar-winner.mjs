// Regression test for Wave 6 W5-F2 (kahwa-worker worker.js
// sourceWinnerForScore, via checkResultDirection): two defects combine.
// (a) In JS \w is ASCII-only, so \W{0,16} in the Arabic listing pattern
// matches Arabic LETTERS: the gap between team name and score can span
// up to 16 letters of intervening words, so "خسر ليفربول 3-0 أمام
// مانشستر سيتي" is read as "Liverpool 3-0 Man City" and votes Liverpool
// the winner — wrong, Liverpool lost 3-0. (b) The Arabic verb patterns
// demand strict team-preposition-team adjacency with NO slot for the
// score, so they can never fire on the standard order "خسر X N-M أمام Y"
// — and AR_LOSE never covered سقط / تلقى…هزيمة. Correct drafts fail;
// inverted drafts can pass.
// Usage: node test-wave6-w5-f2-ar-winner.mjs
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { checkResultDirection } from "./worker.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const dir = (draftHead, draftBody, srcTxt) =>
  checkResultDirection(draftHead, draftBody, { title: "source", description: srcTxt, pubDate: "2026-12-03T10:00:00Z" });
const H = "مانشستر سيتي يفوز على ليفربول 3-0";
const B = "فاز مانشستر سيتي على ليفربول 3-0";

// Correct draft vs defeat-worded sources: must PASS.
for (const [label, src] of [
  ["خسر 3-0 أمام", "خسر ليفربول 3-0 أمام مانشستر سيتي"],
  ["تلقى هزيمة 3-0 أمام", "تلقى ليفربول هزيمة 3-0 أمام مانشستر سيتي"],
  ["سقط 3-0 أمام", "سقط ليفربول 3-0 أمام مانشستر سيتي"],
]) {
  const r = dir(H, B, src);
  check(`W5-F2 correct draft vs "${label}" passes`, r.ok === true, JSON.stringify(r));
}
// Inverted draft vs the same sources: must FAIL (the source winner is City).
for (const [label, src] of [
  ["خسر 3-0 أمام", "خسر ليفربول 3-0 أمام مانشستر سيتي"],
  ["تلقى هزيمة 3-0 أمام", "تلقى ليفربول هزيمة 3-0 أمام مانشستر سيتي"],
]) {
  const r = dir("ليفربول يفوز على مانشستر سيتي 3-0", "فاز ليفربول على مانشستر سيتي 3-0", src);
  check(`W5-F2 inverted draft vs "${label}" fails`, r.ok === false, JSON.stringify(r));
}
// Controls: score-after-both-teams and win-verb listings still pass.
for (const [label, src] of [
  ["خسر أمام … 3-0 (score after)", "خسر ليفربول أمام مانشستر سيتي 3-0"],
  ["فاز 3-0 على (win listing)", "فاز مانشستر سيتي 3-0 على ليفربول"],
  ["فاز على … 3-0 (win verb)", "فاز مانشستر سيتي على ليفربول 3-0"],
]) {
  const r = dir(H, B, src);
  check(`W5-F2 control "${label}" passes`, r.ok === true, JSON.stringify(r));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
