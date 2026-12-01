// test-perfile-fix-w6w31.mjs — repairSlotLlm honours the whole-slot LLM deadline (w35-F01)
// Wave 6 w6w31, 1 Dec 2026. `repairSlotLlm` used to take no deadline
// and walk all four repair legs even when the 60 s slot budget
// (SLOT_LADDER_DEADLINE_MS) was already spent, so a slot tick could
// overrun its budget by whole extra leg calls (node-proven on live
// main 5a39d342: a repair started 1 s inside the deadline returned a
// success 1.1 s past it; a repair with the deadline already past
// still walked ~3 s of legs). The ladder now passes its `deadline`
// in and the walk stops between legs once it is past.
// Run: node test-perfile-fix-w6w31.mjs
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
    AI: { run: async () => { throw new Error("boom"); } }, // workers-ai-qwen leg fails fast
  };
}

// fetch stub: behaviour queue of {delayMs, ok} per call; records calls
function installFetch(script) {
  const calls = [];
  let i = 0;
  globalThis.fetch = async (url) => {
    const step = script[Math.min(i++, script.length - 1)];
    calls.push(String(url));
    await sleep(step.delayMs);
    if (!step.ok) return { ok: false, status: 500, headers: { get: () => null } };
    return {
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => ({ choices: [{ message: { content: REPAIR_TEXT }, finish_reason: "stop" }] }),
    };
  };
  return calls;
}

check("R0 slot deadline constant is 60 s", SLOT_LADDER_DEADLINE_MS === 60000, `got ${SLOT_LADDER_DEADLINE_MS}`);

// R1: deadline already past — no leg is attempted at all.
{
  const calls = installFetch([{ delayMs: 120, ok: false }]);
  const t0 = Date.now();
  const res = await repairSlotLlm(makeEnv(), picked, draft, Date.now() - 1000);
  const el = Date.now() - t0;
  check("R1 past deadline: null, no leg attempted", res === null && calls.length === 0 && el < 500, `res=${JSON.stringify(res)} calls=${calls.length} el=${el}ms`);
}

// R2: deadline in the future — success path unchanged (fanar answers after iteracompute fails).
{
  const calls = installFetch([{ delayMs: 10, ok: false }, { delayMs: 10, ok: true }]);
  const res = await repairSlotLlm(makeEnv(), picked, draft, Date.now() + 60000);
  check("R2 future deadline: later-leg success returned", !!res && res.leg === "fanar" && res.text === REPAIR_TEXT, `res=${JSON.stringify(res)} calls=${calls.length}`);
}

// R3: deadline expires mid-walk — stops before the next leg, returns null.
{
  const calls = installFetch([{ delayMs: 120, ok: false }, { delayMs: 120, ok: true }]);
  const t0 = Date.now();
  const res = await repairSlotLlm(makeEnv(), picked, draft, Date.now() + 80);
  const el = Date.now() - t0;
  check("R3 mid-walk expiry: null, next leg never called", res === null && calls.length === 1 && el < 500, `res=${JSON.stringify(res)} calls=${calls.length} el=${el}ms`);
}

// R4: no deadline argument (backward compat) — walks as before.
{
  const calls = installFetch([{ delayMs: 10, ok: false }, { delayMs: 10, ok: true }]);
  const res = await repairSlotLlm(makeEnv(), picked, draft);
  check("R4 no-deadline call: unchanged behaviour", !!res && res.leg === "fanar", `res=${JSON.stringify(res)} calls=${calls.length}`);
}

// R5: deadline exactly now — the >= check stops the walk.
{
  const calls = installFetch([{ delayMs: 10, ok: false }]);
  const res = await repairSlotLlm(makeEnv(), picked, draft, Date.now());
  check("R5 deadline == now: null, no leg attempted", res === null && calls.length === 0, `res=${JSON.stringify(res)} calls=${calls.length}`);
}

// R6: deadline in the future, all legs fail — walk completes, returns null.
{
  const calls = installFetch([{ delayMs: 10, ok: false }]);
  const res = await repairSlotLlm(makeEnv(), picked, draft, Date.now() + 60000);
  check("R6 future deadline, all legs fail: null after full walk", res === null && calls.length === 3, `res=${JSON.stringify(res)} calls=${calls.length}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
