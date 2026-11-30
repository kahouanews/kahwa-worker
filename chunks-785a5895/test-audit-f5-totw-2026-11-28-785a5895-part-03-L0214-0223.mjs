check("6a E5 regression: TOTW claims 3, names 2 -> award-count (source XI unparseable, count guard still owns it)",
  (() => {
    const r = checkAwardNames("ثلاثة لاعبين من ريال مدريد وبرشلونة في التشكيلة المثالية", "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.", TOTW_SRC_E5);
    return !r.ok && r.reason === "award-count";
  })(),
  "got=" + JSON.stringify(checkAwardNames("ثلاثة لاعبين من ريال مدريد وبرشلونة في التشكيلة المثالية", "دخل ثلاثة لاعبين من صفوف ريال مدريد وبرشلونة ضمن التشكيلة المثالية حسب اليويفا: كيليان مبابي وجود بيلينغهام.", TOTW_SRC_E5)));

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
