  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const before = fetchCalls;
  const r = await checkLiveMatchFacts(env, "الكاف يسحب اللقب", "سحب الكاف اللقب في مارس بعد قرار جديد.", DUMMY_ITEM, POST_TIME, {});
  check("gate: no-claim post -> PASS, zero fetches", r.ok === true && r.checked === false && fetchCalls === before, `checked=${r.checked} calls=${fetchCalls - before}`);
}
{
  // fmFindMatchEntry regression (refactor of fmFindMatch): same match,
  // plus the bundle entry scores the gate reads.
  stubCfg = { bundle: bundleFT, bundleY: null, details: {}, fail: false };
  const env = {};
  const e = await fmFindMatchEntry(env, "sabah fk", "barcelona", ["20261125", "20261124"]);
  check("entry: Sabah-Barcelona found with FT scores 1-4", e.entry && e.entry.id === 6106421 && e.entry.home.score === 1 && e.entry.away.score === 4 && e.fetchFailed === false, JSON.stringify(e.entry));
  const f = await fmFindMatch(env, "sabah fk", "barcelona", ["20261125", "20261124"]);
  check("find: fmFindMatch unchanged (mid 6106421)", f.mid === 6106421 && f.fetchFailed === false, JSON.stringify(f));
}

restoreFetch();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
