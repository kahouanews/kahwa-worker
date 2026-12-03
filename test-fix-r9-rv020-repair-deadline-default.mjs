// test-fix-r9-rv020-repair-deadline-default.mjs — Round-9 RV-020.
// repairSlotLlm used to treat an omitted deadlineMs as "walk unbounded":
// the guard was `deadlineMs != null && Date.now() >= deadlineMs`, so a
// call without a deadline never stopped between legs. The sole production
// caller (slotLadder) always passes one, but repairSlotLlm is exported,
// so the unbounded path was latent for any future/test caller. The fix
// defaults an omitted deadline to Date.now() + SLOT_LADDER_DEADLINE_MS
// (60 s from call start); an explicit deadline is honoured as-is.
// The new behaviour is proven with a fake clock: a no-deadline walk
// whose first leg consumes >60 s must stop before the second leg.
// Run: node test-fix-r9-rv020-repair-deadline-default.mjs
import { repairSlotLlm, SLOT_LADDER_DEADLINE_MS } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const REPAIR_TEXT = "فاز ريال مدريد على برشلونة بهدفين دون رد\n\nحقق ريال مدريد فوزا مهما على برشلونة في مباراة قوية. وسجل الفريق هدفين دون أن تهتز شباكه أمام جماهيره.";
const picked = { title: "ريال مدريد يفوز على برشلونة", sourceName: "test" };
const draft = "مسودة تجريبية للنص الرياضي العربي الطويل بما يكفي للاختبار";

function makeEnv() {
  return {
    ITERACOMPUTE_API_KEY: "k-test",
    FANAR_API_KEY: "k-test",
    FANAR_TEST_ENABLED: "true",
    GEMINI_API_KEY: "k-test",
    AI: { run: async () => { throw new Error("boom"); } },
  };
}

function installFetch(script) {
  const calls = [];
  let i = 0;
  globalThis.fetch = async (url) => {
    const step = script[Math.min(i++, script.length - 1)];
    calls.push(String(url));
    if (step.advanceMs) fakeNow += step.advanceMs;
    await sleep(step.delayMs || 0);
    if (!step.ok) return { ok: false, status: 500, headers: { get: () => null } };
    return {
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => ({ choices: [{ message: { content: REPAIR_TEXT }, finish_reason: "stop" }] }),
    };
  };
  return calls;
}

const realNow = Date.now;
let fakeNow = 0;

check("R0 slot deadline constant is 60 s", SLOT_LADDER_DEADLINE_MS === 60000, `got ${SLOT_LADDER_DEADLINE_MS}`);

// R1 (NEW, fails on old code): no deadline, first leg consumes 61 s of
// fake time and fails — the walk must stop before leg 2, because the
// omitted deadline now defaults to call-start + 60 s. On old code the
// guard never fires without a deadline, so leg 2 is called and succeeds.
{
  fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;
  const calls = installFetch([{ delayMs: 0, ok: false, advanceMs: 61000 }, { delayMs: 0, ok: true }]);
  const res = await repairSlotLlm(makeEnv(), picked, draft);
  Date.now = realNow;
  check("R1 no-deadline walk is bounded by the 60 s default", res === null && calls.length === 1, `res=${JSON.stringify(res)} calls=${calls.length}`);
}

// R2 (control): no deadline, fast legs — success path unchanged.
{
  const calls = installFetch([{ delayMs: 10, ok: false }, { delayMs: 10, ok: true }]);
  const res = await repairSlotLlm(makeEnv(), picked, draft);
  check("R2 no-deadline fast walk: later-leg success returned", !!res && res.leg === "fanar", `res=${JSON.stringify(res)} calls=${calls.length}`);
}

// R3 (control): explicit past deadline still stops immediately.
{
  const calls = installFetch([{ delayMs: 10, ok: false }]);
  const res = await repairSlotLlm(makeEnv(), picked, draft, Date.now() - 1000);
  check("R3 explicit past deadline: null, no leg attempted", res === null && calls.length === 0, `res=${JSON.stringify(res)} calls=${calls.length}`);
}

// R4 (NEW, fails on old code): no deadline, first leg consumes exactly
// 60 s of fake time and fails — the boundary (>=) stops the walk.
{
  fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;
  const calls = installFetch([{ delayMs: 0, ok: false, advanceMs: 60000 }, { delayMs: 0, ok: true }]);
  const res = await repairSlotLlm(makeEnv(), picked, draft);
  Date.now = realNow;
  check("R4 no-deadline walk stops at exactly the 60 s boundary", res === null && calls.length === 1, `res=${JSON.stringify(res)} calls=${calls.length}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
