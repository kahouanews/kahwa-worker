  check("v2 form mismatch is retry-eligible", resultRetryEligible(r) === true, JSON.stringify(r));
  const block = resultFactsBlock(r.facts);
  check("v2 form facts block text", typeof block === "string" && block.includes("في آخر 7 مباريات") && block.includes("انتصاران") && block.includes("استخدم هذه الحقائق لتصحيح الخبر"), block);
}
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على بورنموث بهدفين لهدف في أغسطس.");
  check("v2 unresolved carries facts null + not eligible", r.ok === false && r.reason === "result_unresolved" && r.facts === null && resultRetryEligible(r) === false, JSON.stringify(r));
}
{
  resetCfg();
  stubCfg.failAll = true; installStub();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف دون رد.");
  check("v2 nodata carries facts null + not eligible", r.ok === false && r.reason === "result_nodata" && r.facts === null && resultRetryEligible(r) === false, JSON.stringify(r));
}
{
  resetCfg();
  const r = await gate("", "إنزو ماريسكا يقود ليفربول هذا الموسم.");
  check("v2 manager_unverified carries facts", r.ok === false && r.reason === "manager_unverified" && r.facts && r.facts.kind === "manager" && r.facts.manager === "إنزو ماريسكا" && r.facts.team === "مانشستر سيتي" && r.facts.claimed_team === "ليفربول" && r.facts.source === "verified-table", JSON.stringify(r));
  check("v2 manager_unverified is retry-eligible", resultRetryEligible(r) === true, JSON.stringify(r));
  const block = resultFactsBlock(r.facts);
  check("v2 manager facts block text", typeof block === "string" && block.includes("إنزو ماريسكا هو مدرب مانشستر سيتي، وليس مدرب ليفربول"), block);
}
{
  resetCfg();
  const r = await gate("", "فاز مانشستر سيتي على ليفربول بثلاثة أهداف وربع.");
  check("v2 unparsed claim carries score facts (TQ3)", r.ok === false && r.reason === "unparsed_result_claim" && r.facts && r.facts.kind === "score" && r.facts.score_for === 3 && resultRetryEligible(r) === true, JSON.stringify(r));
}

restoreFetch();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
