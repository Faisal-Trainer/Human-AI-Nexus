/**
 * 📊 ScannerQualityBenchmark — ukur False Positive (FP) & False Negative (FN)
 * pada scanner atau guard menggunakan fixture tetap.
 */

/**
 * Evaluasi array fixture terhadap fungsi evaluator `(fixture) => findings[]`.
 *
 * @param {Array<{name: string, expectedKinds?: string[], forbiddenKinds?: string[], input: any}>} fixtures
 * @param {(fixture: any) => Promise<Array<{kind?: string}>>|Array<{kind?: string}>} evaluateFn
 * @returns {Promise<{totalFixtures: number, tp: number, fp: number, fn: number, precision: number, recall: number, fpRate: number, fnRate: number, details: Array}>}
 */
async function evaluateScannerFixtures(fixtures, evaluateFn) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  const details = [];

  for (const fx of fixtures) {
    const rawFindings = (await evaluateFn(fx)) || [];
    const actualKinds = new Set(
      rawFindings.map((f) => String(f.kind || f.id || "").toLowerCase()).filter(Boolean),
    );
    const expected = new Set(
      (fx.expectedKinds || []).map((k) => String(k).toLowerCase()),
    );
    const forbidden = new Set(
      (fx.forbiddenKinds || []).map((k) => String(k).toLowerCase()),
    );

    const matched = [];
    const missed = [];
    const falsePositives = [];

    for (const exp of expected) {
      if (actualKinds.has(exp)) {
        tp++;
        matched.push(exp);
      } else {
        fn++;
        missed.push(exp);
      }
    }

    for (const act of actualKinds) {
      if (forbidden.has(act) || (expected.size === 0 && !forbidden.size)) {
        fp++;
        falsePositives.push(act);
      }
    }

    details.push({
      name: fx.name,
      matched,
      missed,
      falsePositives,
      passed: missed.length === 0 && falsePositives.length === 0,
    });
  }

  const precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(4)) : 1;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(4)) : 1;
  const fpRate = tp + fp > 0 ? Number((fp / (tp + fp)).toFixed(4)) : 0;
  const fnRate = tp + fn > 0 ? Number((fn / (tp + fn)).toFixed(4)) : 0;

  return {
    totalFixtures: fixtures.length,
    tp,
    fp,
    fn,
    precision,
    recall,
    fpRate,
    fnRate,
    details,
  };
}

module.exports = {
  evaluateScannerFixtures,
};
