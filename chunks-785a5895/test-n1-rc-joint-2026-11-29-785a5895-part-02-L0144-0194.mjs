  const dN1 = delta(before, afterN1);
  check("2d exactly one N1 strip (repaired +1)", dN1.repaired === 1, JSON.stringify(dN1));
  check("2e fail +2 is N1's own two gate calls (wm + strip helper), pre-RC", dN1.fail === 2, JSON.stringify(dN1));
  // Step 3: RC receives the N1-stripped draft (not the original).
  const rc = await checkResultClaims({}, stripped.headline, stripped.body, N1_GUARDIAN, PUB, BASE);
  check("2f RC on the stripped draft fails result_inverted", rc.ok === false && rc.reason === "result_inverted", JSON.stringify(rc));
  check("2g RC strip removes the result clause", !!rc.stripped && !rc.stripped.body.includes("ليفربول"), JSON.stringify(rc.stripped));
  // Step 4: RC strip-and-rerun on the stripped text (ladder behaviour).
  const wm2 = checkWriterMeaning(rc.stripped.headline, rc.stripped.body, N1_GUARDIAN);
  check("2h wm re-run on RC-stripped text ok", wm2.ok === true, JSON.stringify(wm2));
  const rc2 = await checkResultClaims({}, rc.stripped.headline, rc.stripped.body, N1_GUARDIAN, PUB, BASE);
  check("2i RC re-run ok (no claims left)", rc2.ok === true, JSON.stringify(rc2));
  // Final text has NO month marker anywhere (background one stripped by
  // N1, result one left with its stripped clause).
  const finalText = rc.stripped.headline + "\n" + rc.stripped.body;
  check("2j final text has no November marker", !finalText.includes("نوفمبر"), JSON.stringify(finalText));
  // The RC phase added ZERO counter movement (the second N1 run is a
  // check on already-stripped text — it passes, strips nothing).
  const dRC = delta(afterN1, snap());
  check("2k RC re-run phase adds zero counter movement", dRC.fail === 0 && dRC.repaired === 0, JSON.stringify(dRC));
}

// ---------- Case 3: RC strip-and-rerun idempotence ----------
// (Fable case 3; Opus idempotence condition)
{
  const before = snap();
  const stripped = stripFactDateUnsupported(N1_H, MIXED_B, N1_GUARDIAN);
  check("3a setup strip succeeds", stripped !== null);
  const rc = await checkResultClaims({}, stripped.headline, stripped.body, N1_GUARDIAN, PUB, BASE);
  check("3b RC fails result_inverted on the stripped draft", rc.ok === false && rc.reason === "result_inverted", JSON.stringify(rc));
  const final = rc.stripped;
  // The marker does not come back: RC's strip works only on its input
  // text (the N1-stripped draft); it holds no reference to any original.
  check("3c marker does not come back after RC strip-and-rerun",
    !!final && !final.body.includes("نوفمبر") && !final.headline.includes("نوفمبر"), JSON.stringify(final));
  // Running N1 a second time changes nothing: checkFactDate ok, and
  // stripFactDateUnsupported returns null (nothing left to strip).
  const fd2 = checkFactDate(final.headline, final.body, N1_GUARDIAN);
  check("3d second N1 run ok on the final text", fd2.ok === true, JSON.stringify(fd2));
  const strip2 = stripFactDateUnsupported(final.headline, final.body, N1_GUARDIAN);
  check("3e second strip is a no-op (null)", strip2 === null, JSON.stringify(strip2));
  const wm2 = checkWriterMeaning(final.headline, final.body, N1_GUARDIAN);
  check("3f second checkWriterMeaning ok", wm2.ok === true, JSON.stringify(wm2));
  const d = delta(before, snap());
  check("3g one strip total for the whole case (repaired +1, no double-strip)", d.repaired === 1, JSON.stringify(d));
}

globalThis.fetch = realFetch;
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
