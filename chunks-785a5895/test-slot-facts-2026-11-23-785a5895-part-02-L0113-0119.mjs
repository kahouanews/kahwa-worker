  (() => { const r = checkSlotFacts("برونو فرنانديز قائد يونايتد", "قال قايد الفريق إن المباراة كانت صعبة.", MAN_UTD); return r.ok === false && (r.bad || []).some((b) => b === "typo:قايد"); })());
check("a clean draft still passes checkSlotFacts (no typo false positive)",
  checkSlotFacts("ليفربول يفوز 4-0", "فاز ليفربول على مانشستر يونايتد بأربعة أهداف دون رد في أنفيلد.", MAN_UTD).ok === true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
