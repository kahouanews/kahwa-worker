// ---------- (6) retry draft with NEW invented numbers -> full chain catches it ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, BAD_NEW], CITY_LIV);
  check("6 invented-number retry ships nothing", r.ok === false, JSON.stringify(r));
  check("6 no post text on a failed retry", !r.message, JSON.stringify(r && r.message));
  check("6 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (7) manager case (non-detachable) -> retry -> corrected ships ----------
{
  const { r, calls } = await runLadder([MANAGER_BAD, MANAGER_OK], CITY_LIV);
  check("7 manager retry repairs the pairing: post ships", r.ok === true, JSON.stringify(r));
  check("7 corrected draft names the verified club", r.ok === true && (r.message || "").includes("يقود مانشستر سيتي"), JSON.stringify(r && r.message));
  check("7 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (8) Man City caption regression: wrong month -> retry -> corrected ships ----------
// The caption's November error, isolated (right winner, right score):
// the RC gate must catch the month against the October fixture and
// the retry must ship the October-corrected draft. Undated item: the
// event-date guard would refuse November against a dated source
// before the RC gate ever runs.
{
  const { r, calls } = await runLadder([MONTH_BAD, MONTH_OK], CITY_LIV_UNDATED);
  check("8 month-mismatch retry repairs the claim: post ships", r.ok === true, JSON.stringify(r));
  check("8 corrected draft says October", r.ok === true && (r.message || "").includes("أكتوبر الماضي"), JSON.stringify(r && r.message));
  check("8 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (9) repair-leg retry: filler -> repair (bad score) -> retry -> corrected ships ----------
{
  const { r, calls } = await runLadder([FILLER_DRAFT, BAD_SCORE, CORRECTED], CITY_LIV);
  check("9 repair-leg retry repairs the claim: post ships", r.ok === true, JSON.stringify(r));
  check("9 corrected draft is the post", r.ok === true && (r.message || "").includes("بثلاثة أهداف دون رد"), JSON.stringify(r && r.message));
  check("9 exactly three calls (draft + repair + retry)", calls === 3, `calls=${calls}`);
}

// ---------- (10) form mismatch retry -> accept ----------
{
  const { r, calls } = await runLadder([FORM_BAD, FORM_OK], CITY_LIV);
  check("10 form retry repairs the claim: post ships", r.ok === true, JSON.stringify(r));
  check("10 corrected draft drops the false count", r.ok === true && (r.message || "").includes("انتصارين وتعادلين وثلاث هزائم") && !(r.message || "").includes("فوزاً واحداً"), JSON.stringify(r && r.message));
  check("10 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (11) unparsed retry -> accept ----------
{
  const { r, calls } = await runLadder([UNPARSED_BAD, CORRECTED], CITY_LIV);
  check("11 unparsed retry repairs the claim: post ships", r.ok === true, JSON.stringify(r));
  check("11 corrected draft is the post", r.ok === true && (r.message || "").includes("بثلاثة أهداف دون رد"), JSON.stringify(r && r.message));
  check("11 exactly two calls", calls === 2, `calls=${calls}`);
}

// ---------- (12) strip-succeeds -> no retry, ships stripped ----------
{
  const { r, calls } = await runLadder([STRIP_BAD], CITY_LIV);
  check("12 strippable fail ships the stripped draft", r.ok === true, JSON.stringify(r));
  check("12 stripped draft keeps the clean sentence, drops the wrong score", r.ok === true && (r.message || "").includes("قدم الفريق أداء قويا") && !(r.message || "").includes("بهدفين"), JSON.stringify(r && r.message));
  check("12 no retry when the strip succeeds (calls stay 1)", calls === 1, `calls=${calls}`);
}

// ---------- (13) retry draft Grade B (filler) -> NO repair of the retry draft ----------
{
  const { r, calls } = await runLadder([BAD_SCORE, FILLER_DRAFT], CITY_LIV);
  check("13 filler retry ships nothing", r.ok === false, JSON.stringify(r));
  check("13 no repair of the retry draft (calls stay 2)", calls === 2, `calls=${calls}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
