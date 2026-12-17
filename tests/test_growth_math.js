// Checks the LMS functions used by the page against WHO published values.
// Run: node tests/test_growth_math.js
// Author: chsanleo@gmail.com
"use strict";
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(root, "app/static/app.js"), "utf8");
const pick = (name) => {
  const m = src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}\\n`));
  if (!m) throw new Error(`function ${name} not found`);
  return m[0];
};
// eslint-disable-next-line no-new-func
const lib = new Function(["lmsAt", "valueAtZ", "zScore", "normalCdf"].map(pick).join("\n") +
  "return { lmsAt, valueAtZ, zScore, normalCdf };")();
const who = JSON.parse(fs.readFileSync(path.join(root, "app/static/who_lms.json"), "utf8"));

let fails = 0;
function check(name, got, want, tol) {
  const ok = Math.abs(got - want) <= tol;
  if (!ok) fails++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}: got ${got.toFixed(4)}, expected ${want} (tol ${tol})`);
}
const yr = (days) => days / 365.25;

// WHO weight-for-age boys, 0 days: L=0.3487 M=3.3464 S=0.14602 (WHO wfa_boys table)
check("boys weight median at birth", lib.lmsAt(who.tables.weight.male, 0)[1], 3.3464, 1e-4);
// WHO length-for-age girls at 0 days M=49.1477
check("girls length median at birth", lib.lmsAt(who.tables.height.female, 0)[1], 49.1477, 1e-4);
// Interpolation inside the weekly grid stays close to the daily WHO table (boys weight, day 365, M=9.646)
check("boys weight median at 365 days", lib.lmsAt(who.tables.weight.male, yr(365))[1], 9.646, 0.002);
// z = 0 gives M, and z-score inverts valueAtZ
const lms = lib.lmsAt(who.tables.weight.female, 1.5);
check("valueAtZ(z=0) equals M", lib.valueAtZ(lms, 0), lms[1], 1e-9);
check("zScore inverts valueAtZ", lib.zScore(lms, lib.valueAtZ(lms, 1.2345)), 1.2345, 1e-9);
// Normal CDF reference points
check("normalCdf(0)", lib.normalCdf(0), 0.5, 1e-7);
check("normalCdf(1.880794) = P97", lib.normalCdf(1.880794), 0.97, 1e-6);
check("normalCdf(-1.036433) = P15", lib.normalCdf(-1.036433), 0.15, 1e-6);
// Out of range returns null
console.log((lib.lmsAt(who.tables.head.male, 6) === null ? "PASS" : (fails++, "FAIL")) + " head data absent after 5 y");

console.log(fails ? `${fails} failure(s)` : "all growth math checks passed");
process.exit(fails ? 1 : 0);
