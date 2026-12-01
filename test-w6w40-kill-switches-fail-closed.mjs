// test-w6w40-kill-switches-fail-closed.mjs — checkKillSwitches must fail CLOSED
// when a KV kill-switch read rejects (wave 6 agent w6w40, 1 Dec 2026).
// Before the fix both reads used `.catch(() => null)`, so a KV blip behaved as
// "no flag set" and runBurst/runDeskPost published past the operator kill flag
// and past an active Facebook 368 block. Proven pre-fix on verbatim live bytes
// (main 5a39d342, L7183-7192) in work/wave6/w6w40/proof-kill-switches.mjs.
// NOTE: runSlot does NOT call checkKillSwitches — its inline steps 0-2 fail open
// the same way and stay under trio brief kahwa-worker-w54-F02.md (out of range).
// Run: node test-w6w40-kill-switches-fail-closed.mjs
import { checkKillSwitches } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };

const kv = (impl) => ({ get: impl });
const env = (getImpl, extra = {}) => ({ KAHWA_STATE: kv(getImpl), WORKER_ENABLED: "true", ...extra });

// --- the fix: rejected reads fail closed ---
const r1 = await checkKillSwitches(env(async () => { throw new Error("KV blip"); }));
check("off-read rejection fails closed", r1.ok === false && r1.reason === "kill switch read failed", JSON.stringify(r1));

const r2 = await checkKillSwitches(env(async (k) => { if (k === "kahwa:fb_block") throw new Error("KV blip"); return null; }));
check("fb_block-read rejection fails closed", r2.ok === false && r2.reason === "kill switch read failed", JSON.stringify(r2));

// A rejection on the SECOND read must fail closed even when the first read answered.
const r2b = await checkKillSwitches(env(async (k) => { if (k === "kahwa:fb_block") throw new Error("KV blip"); return "0"; }));
check("fb_block rejection fails closed after off=0", r2b.ok === false && r2b.reason === "kill switch read failed", JSON.stringify(r2b));

// --- pre-existing behaviour, unchanged ---
const r3 = await checkKillSwitches(env(async () => "1"));
check("off=1 still blocks", r3.ok === false && r3.reason === "operator off flag", JSON.stringify(r3));

const r4 = await checkKillSwitches(env(async () => ({ until: Date.now() + 3600_000 })));
check("active fb_block still blocks", r4.ok === false && r4.reason === "facebook blocked", JSON.stringify(r4));

const r5 = await checkKillSwitches(env(async () => ({ until: Date.now() - 1000 })));
check("expired fb_block still allows", r5.ok === true, JSON.stringify(r5));

const r6 = await checkKillSwitches(env(async () => null));
check("clean env still ok:true", r6.ok === true, JSON.stringify(r6));

const r7 = await checkKillSwitches({ WORKER_ENABLED: "true" });
check("no KV binding still fails closed", r7.ok === false && r7.reason === "no KV binding", JSON.stringify(r7));

const r8 = await checkKillSwitches(env(async () => null, { WORKER_ENABLED: "false" }));
check("WORKER_ENABLED=false still blocks", r8.ok === false && r8.reason === "worker disabled", JSON.stringify(r8));

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
