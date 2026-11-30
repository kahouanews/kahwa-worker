// test-perfile-fix-wg-i.mjs — per-file fix wave, cluster wg-i (30 Nov 2026)
// goalbot-worker.js hashtag-method-v2 (L2148-2288): wg24-F01, wg25-F01, wg26-F01..F06.
// Run: node test-perfile-fix-wg-i.mjs   (from the repo root)
// No network, no KV, no secrets. Exit 0 = pass, 1 = fail.
import { tgNorm, tgChoose, tgRetag, tgIndex, tagsValidate, tagsSelftest, TAGS_SEED } from "./goalbot-worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const noThrow = (fn) => { try { return [false, fn()]; } catch (err) { return [true, String(err)]; } };

// ---- wg24-F01: TG_BANNED tested on the normalized form (orthographic variants caught) ----
check("wg24-F01 tatweel variant dropped", !tgRetag("خبر\n\n#إسرائيـل #ريال_مدريد", "post").includes("#إسرائيـل"));
check("wg24-F01 alef-madda variant dropped", !tgRetag("خبر\n\n#آسرائيل #ريال_مدريد", "post").includes("#آسرائيل"));
check("wg24-F01 diacritic variant dropped", !tgRetag("خبر\n\n#الإمَارات #ريال_مدريد", "post").includes("#الإمَارات"));
check("wg24-F01 sukun variant dropped", !tgRetag("خبر\n\n#إسْرائيل #ريال_مدريد", "post").includes("#إسْرائيل"));
check("wg24-F01 plain spelling still dropped", !tgRetag("خبر\n\n#إسرائيل #ريال_مدريد", "post").includes("#إسرائيل"));
check("wg24-F01 latin banned still dropped", !tgRetag("خبر\n\n#explore #ريال_مدريد", "post").includes("#explore"));
check("wg24-F01 legit tag survives", tgRetag("خبر\n\n#ريال_مدريد", "post").includes("#ريال_مدريد"));
check("wg24-F01 space-form Saudi league name flagged", tagsValidate({ ...TAGS_SEED, entities: { "#نادي_م": { type: "club", names: ["الدوري السعودي للمحترفين"] } } }).some((x) => x.startsWith("name ")), JSON.stringify(tagsValidate({ ...TAGS_SEED, entities: { "#نادي_م": { type: "club", names: ["الدوري السعودي للمحترفين"] } } })));

// ---- wg25-F01: five single-word aliases now detect ----
for (const [body, tag] of [["الخضر يفوزون على السنغال بهدفين", "#المنتخب_الجزائري"], ["الفراعنة يتأهلون إلى كأس العالم", "#منتخب_مصر"], ["النشامى يحققون الفوز", "#منتخب_الأردن"], ["دورتموند يفوز على بايرن ميونخ", "#بوروسيا_دورتموند"], ["ليفركوزن يتصدر الدوري الألماني", "#باير_ليفركوزن"]]) {
  check(`wg25-F01 ${tag} detects from nickname`, tgChoose(body, [], "post", TAGS_SEED).includes(tag), JSON.stringify(tgChoose(body, [], "post", TAGS_SEED)));
}
check("wg25-F01 detect:false names still silent", !tgChoose("ليون يفوز", [], "post", TAGS_SEED).includes("#ليون"));
check("wg25-F01 seed still validates clean", eq(tagsValidate(TAGS_SEED), []), JSON.stringify(tagsValidate(TAGS_SEED)));
check("wg25-F01 seed selftest clean", eq(tagsSelftest(TAGS_SEED), []), JSON.stringify(tagsSelftest(TAGS_SEED)));

// ---- wg26-F01: cap 1 never grows past the brand ----
{
  const dic = { ...TAGS_SEED, caps: { post: 1, reel: 1, story: 0 } };
  let last = null; const outs = [];
  for (const body of ["نص أول", "نص ثان", "نص ثالث", "نص رابع"]) { const o = tgChoose(body, [], "post", dic, last); outs.push(o); last = o; }
  check("wg26-F01 cap 1: every post brand-only", outs.every((o) => eq(o, ["#مع_قهوة_سبور"])), JSON.stringify(outs));
  const dic2 = { ...TAGS_SEED, caps: { post: 2, reel: 2, story: 0 } };
  check("wg26-F01 cap 2 control still honoured", tgChoose("ريال مدريد يفوز", [], "post", dic2).length === 2, JSON.stringify(tgChoose("ريال مدريد يفوز", [], "post", dic2)));
  check("wg26-F01 cap 4 default unchanged", tgChoose("ريال مدريد يفوز", [], "post", TAGS_SEED).length <= 4);
}

// ---- wg26-F02: definite-article form of names stored without "ال" ----
for (const [body, tag] of [["الريال مدريد يفوز", "#ريال_مدريد"], ["الميلان يفوز", "#ميلان"], ["الأرسنال يفوز", "#أرسنال"], ["اليوفنتوس يفوز", "#يوفنتوس"], ["الليفربول يفوز", "#ليفربول"], ["البرشلونة يفوز", "#برشلونة"], ["التشيلسي يفوز", "#تشيلسي"]]) {
  check(`wg26-F02 ${body} detects ${tag}`, tgChoose(body, [], "post", TAGS_SEED).includes(tag), JSON.stringify(tgChoose(body, [], "post", TAGS_SEED)));
}
check("wg26-F02 bare forms still detect", tgChoose("ميلان يفوز", [], "post", TAGS_SEED).includes("#ميلان"));
check("wg26-F02 overlap: Inter + Milan both", eq(tgChoose("إنتر ميلان يفوز على ميلان", [], "post", TAGS_SEED).filter((t) => t === "#إنتر_ميلان" || t === "#ميلان").sort(), ["#إنتر_ميلان", "#ميلان"]), JSON.stringify(tgChoose("إنتر ميلان يفوز على ميلان", [], "post", TAGS_SEED)));
check("wg26-F02 overlap: club WC only, not WC", tgChoose("قرعة كأس العالم للأندية", [], "post", TAGS_SEED).includes("#كأس_العالم_للأندية") && !tgChoose("قرعة كأس العالم للأندية", [], "post", TAGS_SEED).includes("#كأس_العالم"));

// ---- wg26-F03: validators return errors instead of throwing ----
for (const [label, d, want] of [
  ["comps null", { ...TAGS_SEED, comps: { x: null } }, ["comp x"]],
  ["entities null", { ...TAGS_SEED, entities: { "#نادي": null } }, ["entity #نادي"]],
  ["events null", { ...TAGS_SEED, events: [null] }, ["event"]],
  ["generic 5", { ...TAGS_SEED, generic: 5 }, ["generic"]],
  ["names 5", { ...TAGS_SEED, comps: { c1: { tag: "#كأس_م", names: 5 } } }, ["names c1"]],
  ["events 5", { ...TAGS_SEED, events: 5 }, ["events"]],
]) {
  const [threw, errs] = noThrow(() => tagsValidate(d));
  check(`wg26-F03 validate ${label} returns (no throw)`, !threw && Array.isArray(errs) && want.every((w) => errs.includes(w)), JSON.stringify(errs));
}
{
  const [threw, errs] = noThrow(() => tagsSelftest({ ...TAGS_SEED, comps: { x: null } }));
  check("wg26-F03 selftest comps null returns (no throw)", !threw && Array.isArray(errs), JSON.stringify(errs));
  const [threw2, errs2] = noThrow(() => tagsSelftest({ ...TAGS_SEED, generic: 5 }));
  check("wg26-F03 selftest generic 5 returns (no throw)", !threw2 && Array.isArray(errs2), JSON.stringify(errs2));
  const [threw3, errs3] = noThrow(() => tagsValidate({ ...TAGS_SEED, entities: { "#نادي_م": { type: "club", names: ["كرة القدم"] } } }));
  check("wg26-F03 valid control still []", !threw3 && eq(errs3, []), JSON.stringify(errs3));
}

// ---- wg26-F04: Persian/Urdu letters rejected in names ----
{
  const errs = tagsValidate({ ...TAGS_SEED, entities: { "#نادي_م": { type: "club", names: ["کرة القدم"] } } });
  check("wg26-F04 Persian-kaf name rejected", errs.some((x) => x === "name #نادي_م"), JSON.stringify(errs));
  check("wg26-F04 Arabic-kaf control accepted", eq(tagsValidate({ ...TAGS_SEED, entities: { "#نادي_م": { type: "club", names: ["كرة القدم"] } } }), []));
  check("wg26-F04 tgNorm still mangles Persian kaf (unchanged)", tgNorm("کرة القدم") === "ره_القدم");
}

// ---- wg26-F05: embedded "#" rejected ----
{
  const errs = tagsValidate({ ...TAGS_SEED, entities: { "#دوري#ابطال": { type: "club", names: ["دوري أبطال"] } } });
  check("wg26-F05 embedded-# tag rejected", errs.some((x) => x === "bad tag #دوري#ابطال"), JSON.stringify(errs));
  check("wg26-F05 tgChoose no longer emits it", !tgChoose("نص", ["#دوري#ابطال"], "post", TAGS_SEED).includes("#دوري#ابطال"));
  check("wg26-F05 normal tag still valid", eq(tagsValidate({ ...TAGS_SEED, entities: { "#دوري_ابطال": { type: "club", names: ["دوري أبطال"] } } }), []));
}

// ---- wg26-F06: shared detection names flagged ----
{
  const d = { ...TAGS_SEED, entities: { "#نادي_أ": { type: "club", names: ["النادي الملكي"] }, "#نادي_ب": { type: "club", names: ["النادي الملكي"] } } };
  const errs = tagsValidate(d);
  check("wg26-F06 shared name flagged", errs.some((x) => x.startsWith("two names ")), JSON.stringify(errs));
  const d2 = { ...TAGS_SEED, entities: { "#نادي_أ": { type: "club", names: ["النادي الملكي", "الملكي"] } } };
  check("wg26-F06 same-entity names not flagged", !tagsValidate(d2).some((x) => x.startsWith("two names ")), JSON.stringify(tagsValidate(d2)));
  check("wg26-F06 seed has no shared names", !tagsValidate(TAGS_SEED).some((x) => x.startsWith("two names ")));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
