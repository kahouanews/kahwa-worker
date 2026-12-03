// Regression tests for Wave 6 W4 P2s (kahwa-worker worker.js):
//   W4-F4 storyEventMatches exempted ANY stored event with the caller's
//         hash — including a COMPLETED record. The exemption exists for
//         the breaking path's own 5-min claim (claims carry
//         claimed:true); the slot path never writes a claim, so for a
//         slot post ownHash could never be the slot's own hold — yet it
//         still exempted the breaking post that landed inside the slot's
//         LLM window, and the post-time backstop let the duplicate ship.
//         Fixed: the exemption applies to claims (ev.claimed) only.
//   W4-F6 sweepRecover used the lenient slot-state reader, contradicting
//         the w76-F01 fail-closed rule its own strict reader cites ("sweep
//         mass recovery"). On a KV read rejection state was null, so the
//         feed check and the downgrade were skipped and the sweep
//         re-fired CircleCI for a slot that may already be done/claimed.
//         Fixed: readSlotStateStrict; a rejected read holds that job
//         (no feed check, no downgrade, no re-fire) and the loop moves on.
// Usage: node test-wave6-p2-w4-dedupe.mjs [path-to-worker.js ...]
// No network, no keys, no secrets. Exit 0 = pass, 1 = fail.
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} ${detail}`); }
}

const W = await import(pathToFileURL(resolve(process.argv[2] || "./worker.js")).href);
const { storyEventMatches, sweepRecover } = W;

// ---------- W4-F4: ownHash exemption is claims-only ----------
const NOW = Date.now();
const TITLE = "الفيفا يعلن قرارا جديدا بشأن كأس العالم";
const completed = { identity: "fifa-decision", title: TITLE, hash: "abc123", firstPostedMs: NOW };
const claimed = { identity: "fifa-decision", title: TITLE, hash: "abc123", claimed: true, until: NOW + 300000, at: new Date(NOW).toISOString() };
{
  const r = storyEventMatches("fifa-decision", TITLE, [completed], NOW, "abc123");
  check("W4-F4 completed same-hash record is NOT exempted (dup caught)", r === true, JSON.stringify(r));
}
{
  const r = storyEventMatches("fifa-decision", TITLE, [claimed], NOW, "abc123");
  check("W4-F4 claimed same-hash IS still exempted (own claim)", r === false, JSON.stringify(r));
}
{
  const r = storyEventMatches("fifa-decision", TITLE, [completed], NOW, null);
  check("W4-F4 control no ownHash matches the completed record", r === true, JSON.stringify(r));
}
{
  const r = storyEventMatches("fifa-decision", TITLE, [completed], NOW, "different-hash");
  check("W4-F4 control different ownHash matches the completed record", r === true, JSON.stringify(r));
}
{
  const r = storyEventMatches("other-identity", "عنوان مختلف تماما لا علاقة له", [completed], NOW, "abc123");
  check("W4-F4 control unrelated story does not match", r === false, JSON.stringify(r));
}

// ---------- W4-F6: sweepRecover holds the job on a KV read rejection ----------
const DATE = "2026-12-03";
function mockEnv(getImpl) {
  const puts = [];
  return {
    puts,
    WORKER_ENABLED: "true",
    KAHWA_STATE: {
      get: getImpl,
      put: async (key, value) => { puts.push({ key, value }); },
      delete: async () => {},
    },
  };
}
const realLog = console.log;
let captured = [];
function captureLogs() { captured = []; console.log = (...a) => { captured.push(a.join(" ")); }; }
function restoreLogs() { console.log = realLog; }
const has = (s) => captured.some((l) => l.includes(s));

{
  // KV read throws for the slot key: the job must be held, not re-fired.
  const env = mockEnv(async (key) => { if (String(key).startsWith("slot:")) throw new Error("KV blip"); return null; });
  captureLogs();
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  restoreLogs();
  check("W4-F6 KV blip holds the job (sweep_slot_state_unknown logged)", has("sweep_slot_state_unknown"), JSON.stringify(captured));
  check("W4-F6 KV blip never re-fires CircleCI for the unreadable slot", !has("sweep_no_token") && !has("sweep_refire"), JSON.stringify(captured));
  check("W4-F6 KV blip runs no Worker backup for the unreadable slot", !has("sports-no-publish") && !has("slot_abort"), JSON.stringify(captured));
  check("W4-F6 KV blip writes nothing for the unreadable slot", env.puts.length === 0, JSON.stringify(env.puts));
}
{
  // Control: healthy KV, no record — the sweep proceeds to re-fire/backup.
  const env = mockEnv(async () => null);
  captureLogs();
  await sweepRecover(env, DATE, [{ page: "sports", slot: 1 }]);
  restoreLogs();
  check("W4-F6 control healthy KV proceeds (re-fire attempted)", has("sweep_no_token"), JSON.stringify(captured));
  check("W4-F6 control healthy KV does not hold the job", !has("sweep_slot_state_unknown"), JSON.stringify(captured));
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
