// The unit of analysis is one scenario. Metrics.pool handles the separate
// question of how the combined population of incidents fared.
const Statistics = (() => {
  const minimize = new Set([
    'mean',
    'median',
    'p95',
    'energy',
    'energyPerConfirmed',
    'stranded',
    'anyStranded',
    'open',
    'unresolvedReal',
    'falseAlarms'
  ]);

  function lowerWins(key) {
    return minimize.has(key);
  }

  function value(metrics, key) {
    if (key === 'severeCoverage') {
      if (!metrics.severe || !Number.isFinite(metrics.verifiedSevere)) return null;
      return (100 * metrics.verifiedSevere) / metrics.severe;
    }
    if (key === 'anyStranded') {
      if (!Number.isFinite(metrics.stranded)) return null;
      return metrics.stranded > 0 ? 100 : 0;
    }
    return metrics[key];
  }

  function describe(samples) {
    const n = samples.length;
    if (!n) return { n, mean: null, sd: null };
    // Repeated noninteger values can otherwise accumulate spurious variance.
    if (samples.every((x) => x === samples[0])) return { n, mean: samples[0], sd: n > 1 ? 0 : null };
    const mean = samples.reduce((sum, x) => sum + x, 0) / n;
    const squares = samples.reduce((sum, x) => sum + (x - mean) ** 2, 0);
    return { n, mean, sd: Math.sqrt(squares / (n - 1)) };
  }

  function verifiedBy(metrics, seconds) {
    if (!metrics.confirmed) return null;
    const count = metrics.verificationTimes.filter((time) => time <= seconds).length;
    return (100 * count) / metrics.confirmed;
  }

  function summary(result, key) {
    return describe(result.runs.map((run) => value(run.metrics, key)).filter(Number.isFinite));
  }

  function paired(candidate, baseline, key) {
    const remaining = new Map(baseline.runs.map((run) => [run.seed, run]));
    if (remaining.size !== baseline.runs.length || candidate.runs.length !== remaining.size) {
      throw new RangeError('Paired comparisons require the same unique seeds');
    }
    const deltas = [];
    let wins = 0,
      losses = 0;
    for (const run of candidate.runs) {
      const other = remaining.get(run.seed);
      if (!other || !run.scenarioId || run.scenarioId !== other.scenarioId) {
        throw new RangeError('Unmatched scenario at seed ' + run.seed);
      }
      remaining.delete(run.seed);
      const a = value(run.metrics, key);
      const b = value(other.metrics, key);
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      deltas.push(a - b);
      if (a === b) continue;
      if (lowerWins(key) ? a < b : a > b) wins++;
      else losses++;
    }
    const { n, mean, sd } = describe(deltas);
    // Approximate 95% CI for the mean difference across independent scenarios.
    // Suppress the normal approximation for small, sparse or constant differences.
    // These cutoffs are reporting heuristics. Ties still count in the mean and SD.
    const reportInterval = n >= 30 && wins + losses >= 10 && sd > 0;
    const margin = reportInterval ? (1.96 * sd) / Math.sqrt(n) : null;
    return {
      wins,
      ties: n - wins - losses,
      losses,
      n,
      mean,
      sd,
      low: margin === null ? null : mean - margin,
      high: margin === null ? null : mean + margin
    };
  }

  return { value, lowerWins, verifiedBy, summary, paired };
})();

if (typeof module !== 'undefined') module.exports = Statistics;
