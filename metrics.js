// Evaluation can use the truth of arrived alerts. Keep these results out of policy observations.
const Metrics = (() => {
  function totals() {
    return {
      real: 0,
      severe: 0,
      verifiedSevere: 0,
      realSeverity: 0,
      confirmedSeverity: 0,
      falseAlarms: 0,
      open: 0,
      stranded: 0,
      energy: 0,
      robotSeconds: 0,
      seconds: { idle: 0, travel: 0, inspect: 0, return: 0, charge: 0, stranded: 0 },
      verificationTimes: []
    };
  }

  function addSeconds(total, seconds) {
    for (const mode of Object.keys(total)) total[mode] += seconds[mode];
  }

  function measure({ time, alerts, robots, energy }) {
    const run = totals();
    run.energy = energy;
    run.robotSeconds = time * robots.length;
    for (const robot of robots) {
      if (robot.mode === 'stranded') run.stranded++;
      addSeconds(run.seconds, robot.seconds);
    }
    for (const alert of alerts) {
      if (alert.real) {
        run.real++;
        if (alert.severity === 3) run.severe++;
        run.realSeverity += alert.severity;
      }
      if (alert.status === 'confirmed') {
        if (alert.severity === 3) run.verifiedSevere++;
        run.confirmedSeverity += alert.severity;
        run.verificationTimes.push(alert.finished - alert.time);
      } else if (alert.status === 'false') {
        run.falseAlarms++;
      } else {
        run.open++;
      }
    }
    return summarize(run);
  }

  // Pool observations before computing ratios and quantiles, even for runs with no confirmations.
  function pool(runs) {
    const all = totals();
    for (const run of runs) {
      all.real += run.real;
      all.severe += run.severe;
      all.verifiedSevere += run.verifiedSevere;
      all.realSeverity += run.realSeverity;
      all.confirmedSeverity += run.confirmedSeverity;
      all.falseAlarms += run.falseAlarms;
      all.open += run.open;
      all.stranded += run.stranded;
      all.energy += run.energy;
      all.robotSeconds += run.robotSeconds;
      addSeconds(all.seconds, run.seconds);
      all.verificationTimes.push(...run.verificationTimes);
    }
    return summarize(all);
  }

  function percent(part, total) {
    return total ? (100 * part) / total : null;
  }

  function summarize(run) {
    const times = run.verificationTimes.sort((a, b) => a - b);
    const confirmed = times.length;
    const middle = Math.floor(confirmed / 2);
    let median = null;
    if (confirmed) median = confirmed % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2;
    return {
      ...run,
      confirmed,
      unresolvedReal: run.real - confirmed,
      coverage: percent(confirmed, run.real),
      weightedCoverage: percent(run.confirmedSeverity, run.realSeverity),
      mean: confirmed ? times.reduce((sum, time) => sum + time, 0) / confirmed : null,
      median,
      p95: confirmed ? times[Math.ceil(0.95 * confirmed) - 1] : null,
      energyPerConfirmed: confirmed ? run.energy / confirmed : null,
      utilization: percent(run.seconds.travel + run.seconds.inspect, run.robotSeconds)
    };
  }

  return { measure, pool };
})();

if (typeof module !== 'undefined') module.exports = Metrics;
