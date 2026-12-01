// test-runslot-kv-failclosed-2026-12-01.mjs — w6w46 regression test for
// w54-F01 / w54-F02 (runSlot KV reads fail open, Q-005 P0-2 / P1-7).
// A rejected KAHWA_STATE read in runSlot must FAIL CLOSED (abort the
// slot) — never be mistaken for "no flag set" / "no record", which
// defeats the operator kill switch, the Facebook 368 block guard, and
// the done/claimed dedupe. Run: node test-runslot-kv-failclosed-2026-12-01.mjs
import { runSlot } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

// If the fix regresses, runSlot proceeds to pickFreshItem, which fetches
// feeds — this stub turns any such fetch into a loud failure.
globalThis.fetch = async () => { throw new Error("fetch must not be called: slot aborted before pick"); };

const baseEnv = { WORKER_ENABLED: "true", PUBLISHING_ENABLED: "true", DRY_RUN: "false" };
const kv = (get) => ({ get, put: async () => {} });

// F02: every KV read rejects -> abort before pick, distinct reasons.
let r = await runSlot({ ...baseEnv, KAHWA_STATE: kv(async () => { throw new Error("KV down"); }) }, "sports", "test-slot", 1, "2026-12-01");
check("F02 all KV reads reject: aborts, kahwa:off reason", r.ok === false && r.reason === "kahwa:off KV read failed", JSON.stringify(r));

// F02 (isolated fb_block arm): only the fb_block read rejects.
const kvFbReject = kv(async (key) => {
  if (key === "kahwa:fb_block") throw new Error("KV down on fb_block");
  return null;
});
r = await runSlot({ ...baseEnv, KAHWA_STATE: kvFbReject }, "sports", "test-slot", 1, "2026-12-01");
check("F02 fb_block read rejects: aborts, fb_block reason", r.ok === false && r.reason === "fb_block KV read failed", JSON.stringify(r));

// F01 (isolated slot-state arm): only the slot record read rejects,
// while a done record exists in the backing store (hidden by the error).
const kvSlotReject = kv(async (key) => {
  if (key.startsWith("slot:")) throw new Error("KV down on slot read");
  return null;
});
r = await runSlot({ ...baseEnv, KAHWA_STATE: kvSlotReject }, "sports", "test-slot", 1, "2026-12-01");
check("F01 slot-state read rejects: aborts, slot-state reason", r.ok === false && r.reason === "slot-state KV read failed", JSON.stringify(r));

// Controls: the happy read paths still work, no fetch involved.
const doneRec = { status: "done", leg: "slot", post_id: "111", updated_utc: Date.now() };
r = await runSlot({ ...baseEnv, KAHWA_STATE: kv(async (key, type) => (key.startsWith("slot:") && type === "json" ? doneRec : null)) }, "sports", "test-slot", 1, "2026-12-01");
check("control done record readable: already done", r.ok === true && r.reason === "already done", JSON.stringify(r));

const failedTwice = { status: "failed", attempts: 2, updated_utc: Date.now() };
r = await runSlot({ ...baseEnv, KAHWA_STATE: kv(async (key, type) => (key.startsWith("slot:") && type === "json" ? failedTwice : null)) }, "sports", "test-slot", 1, "2026-12-01");
check("control failed-twice record readable: gives up", r.ok === false && r.reason === "failed twice", JSON.stringify(r));

const offSet = kv(async (key) => (key === "kahwa:off" ? "1" : null));
r = await runSlot({ ...baseEnv, KAHWA_STATE: offSet }, "sports", "test-slot", 1, "2026-12-01");
check("control kahwa:off=1 readable: operator off flag", r.ok === false && r.reason === "operator off flag", JSON.stringify(r));

const fbActive = { reason: "error 368", until: Date.now() + 3600_000 };
r = await runSlot({ ...baseEnv, KAHWA_STATE: kv(async (key, type) => (key === "kahwa:fb_block" && type === "json" ? fbActive : null)) }, "sports", "test-slot", 1, "2026-12-01");
check("control active fb_block readable: facebook blocked", r.ok === false && r.reason === "facebook blocked", JSON.stringify(r));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
