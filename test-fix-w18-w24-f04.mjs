// test-fix-w18-w24-f04.mjs — fix-everything slice w18, brief kahwa-worker-w24-F04:
// AR_GENDER_NOUN_PAIRS was singular-only, so a plural masculine role
// noun ("لاعبو", "قادة", "نجوم" ...) in a women's story was invisible
// to R1/R2. Plural pairs added; the vocab is built from the pairs, so
// prefix stripping ("اللاعبون") works automatically.
// Run: node test-fix-w18-w24-f04.mjs
import { checkGenderAgreement } from "./worker.js";

let pass = 0, fail = 0;
const check = (name, cond, extra = "") => { console.log((cond ? "PASS" : "FAIL") + " — " + name + (cond ? "" : " " + extra)); cond ? pass++ : fail++; };
const WOMENS = { title: "Chelsea Women beat Arsenal 2-0", description: "" };
const MENS = { title: "Chelsea beat Arsenal 2-0", description: "" };

// Brief's case: plural masculine "لاعبو" in a women's story must fail R2.
const b = checkGenderAgreement("لاعبو الفريق يحتفلون بالفوز", "حقق الفريق فوزا كبيرا بنتيجة 2-0.", WOMENS);
check("brief case: plural 'لاعبو' FAILS R2", b.ok === false && (b.bad || []).includes("gender:لاعبو-masculine"), JSON.stringify(b));
// Plural R1 contrast: "قادة" headline + "قائدات" body.
const r1 = checkGenderAgreement("قادة الفريق يقودون الفوز", "قائدات الفريق يلهمن زميلاتهن.", WOMENS);
check("plural R1: 'قادة'/'قائدات' FAILS", r1.ok === false && (r1.bad || []).includes("gender:قادة/قائدات"), JSON.stringify(r1));
// Plural feminine passes.
const f = checkGenderAgreement("لاعبات الفريق يحتفلن بالفوز", "حققت لاعبات الفريق فوزا كبيرا بنتيجة 2-0.", WOMENS);
check("plural feminine 'لاعبات' passes", f.ok === true, JSON.stringify(f));
// Other plurals: "نجوم" masculine plural fails; "اللاعبون" (article) fails.
const n = checkGenderAgreement("نجوم الفريق يحتفلون بالفوز", "حقق الفريق فوزا كبيرا.", WOMENS);
check("plural 'نجوم' FAILS R2", n.ok === false && (n.bad || []).includes("gender:نجوم-masculine"), JSON.stringify(n));
const a = checkGenderAgreement("اللاعبون يحتفلون بالفوز", "حقق الفريق فوزا كبيرا.", WOMENS);
check("'اللاعبون' (article) FAILS R2", a.ok === false && (a.bad || []).includes("gender:لاعبون-masculine"), JSON.stringify(a));
// Men's story: plural masculine still passes.
const m = checkGenderAgreement("لاعبو الفريق يحتفلون بالفوز", "حقق الفريق فوزا كبيرا بنتيجة 2-0.", MENS);
check("plural masculine in men's story passes", m.ok === true, JSON.stringify(m));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
