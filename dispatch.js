// Policies receive the current time and observable state. The simulator owns outcomes and future events.
const Dispatch = (() => {
  const definitions = {
    nearest: { name: 'Nearest', version: '1.0' },
    battery: { name: 'Battery-aware', version: '1.0' },
    priority: { name: 'Priority', version: '1.0' },
    auction: { name: 'Robot auction', version: '1.0' }
  };
  const entries = Object.entries(definitions);
  const policies = Object.fromEntries(entries.map(([id, rule]) => [id, rule.name]));
  const policyVersions = Object.fromEntries(entries.map(([id, rule]) => [id, rule.version]));

  function priority(alert, now) {
    return alert.severity * (0.25 + (0.75 * alert.confidence) / 100) + (now - alert.time) / 30;
  }

  // Each robot sees only its own state and the public alerts. It sends one bid.
  function propose(robot, alerts, reserve, now, quote) {
    let best = null;
    for (const alert of alerts) {
      const trip = quote(robot, alert);
      if (!trip.feasible) continue;
      const margin = trip.remaining - reserve;
      const bid = (priority(alert, now) * (1 + margin / 100)) / (1 + trip.steps / 8);
      if (!best || bid > best.trip.bid || (bid === best.trip.bid && alert.id < best.alert)) {
        best = { robot: robot.id, alert: alert.id, trip: { ...trip, bid } };
      }
    }
    return best;
  }

  // Settle each alert independently. A winner commits before losers can rebid.
  function auction(robots, waiting, reserve, now, quote) {
    const pairs = [];
    for (let round = 1; robots.length && waiting.length; round++) {
      const bids = new Map();
      for (const robot of robots) {
        const offer = propose(robot, waiting, reserve, now, quote);
        if (!offer) continue;
        if (!bids.has(offer.alert)) bids.set(offer.alert, []);
        bids.get(offer.alert).push(offer);
      }
      if (!bids.size) break;
      const winners = new Set();
      for (const offers of bids.values()) {
        offers.sort(
          (candidate, other) => other.trip.bid - candidate.trip.bid || candidate.robot - other.robot
        );
        const winner = offers[0];
        winner.trip.round = round;
        winner.trip.competingBids = offers.length - 1;
        winners.add(winner.robot);
        pairs.push(winner);
      }
      waiting = waiting.filter((alert) => !bids.has(alert.id));
      robots = robots.filter((robot) => !winners.has(robot.id));
    }
    return pairs;
  }

  /**
   * Rank only public observations. The simulator supplies the route/energy estimator.
   * @param {{id:number, cell:number, battery:number}[]} robots
   * @param {{id:number, cell:number, time:number, severity:number, confidence:number}[]} waiting
   * @param {string} policy
   * @param {number} reserve Minimum charge after reaching the dock.
   * @param {number} now Elapsed simulation seconds.
   * @param {Function} quote Returns outbound cells, return cells, energy and feasibility.
   * @returns {Array} One proposal per matched robot. Inputs remain unchanged.
   */
  function assign(robots, waiting, policy, reserve, now, quote) {
    if (policy === 'auction') return auction(robots, waiting, reserve, now, quote);
    // The centralized policies rank all eligible robot/alert pairs together.
    const options = [];
    for (const robot of robots) {
      for (const alert of waiting) {
        const trip = quote(robot, alert);
        if (policy !== 'nearest' && !trip.feasible) continue;
        const score = policy === 'priority' ? priority(alert, now) / (1 + trip.steps / 8) : -trip.steps;
        options.push({ robot: robot.id, alert: alert.id, trip, score });
      }
    }
    options.sort(
      (candidate, other) =>
        other.score - candidate.score || candidate.alert - other.alert || candidate.robot - other.robot
    );
    const assignedRobots = new Set(),
      assignedAlerts = new Set(),
      pairs = [];
    for (const candidate of options) {
      if (assignedRobots.has(candidate.robot) || assignedAlerts.has(candidate.alert)) continue;
      assignedRobots.add(candidate.robot);
      assignedAlerts.add(candidate.alert);
      pairs.push(candidate);
    }
    return pairs;
  }

  return { policies, policyVersions, assign };
})();

if (typeof module !== 'undefined') module.exports = Dispatch;
