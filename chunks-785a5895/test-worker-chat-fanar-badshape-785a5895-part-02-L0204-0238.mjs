  check("T10: valid reply served by fanar", r.status === 200 && r.json.leg === "fanar", `status=${r.status} leg=${r.json.leg}`);
  check("T10: one fetch, no breaker entry", fetchLog.filter((u) => u === FANAR_URL).length === 1 && !breakersOf(kv).fanar, `fetches=${fetchLog.length} breakers=${JSON.stringify(breakersOf(kv))}`);
}

// T11: the 19:37 small call end-to-end — Fanar short-replies, the walk
// falls through to Workers AI, which answers (same as pipeline 114,
// except the failure is now named in the log instead of bare 200).
{
  const kv = reset("short");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv, AI: mockAI }, { messages: greetMsg });
  check("T11: short fanar reply falls through to workers-ai", r.status === 200 && r.json.leg === "workers-ai", `status=${r.status} leg=${r.json.leg}`);
  check("T11: fanar fetched exactly once", fetchLog.filter((u) => u === FANAR_URL).length === 1, `fetches=${fetchLog.length}`);
}

// T12: choices[0] without a message object.
{
  const kv = reset("no-message");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const a = fanarAttempt(r.json);
  check("T12: reason names badshape no_message", a && a.reason === "badshape no_message", JSON.stringify(a));
}

// T13: reasoning_content but no usable content — recorded as
// reasoning_only, and the thinking text is NEVER used as the answer.
{
  const kv = reset("reasoning-only");
  const r = await callChat({ ...baseEnv(), KAHWA_STATE: kv }, { messages: smallMsg });
  const a = fanarAttempt(r.json);
  check("T13: reason names badshape reasoning_only (len 0)", a && a.reason === "badshape reasoning_only (len 0) (finish_reason stop)", JSON.stringify(a));
  check("T13: thinking text never served as the answer", r.status === 502, `status=${r.status}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
