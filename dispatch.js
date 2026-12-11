// Policies depend only on public observations and a route/energy quote.
// Register the name, revision and allocator together. Bump the revision if decisions change.
const Dispatch = (() => {
  const definitions = {
    nearest: { name: 'Nearest', version: '1.1', allocate: (input) => central(input, shortest) },
    battery: { name: 'Battery-aware', version: '1.0', allocate: (input) => central(input, shortestSafe) },
    priority: { name: 'Priority', version: '1.0', allocate: (input) => central(input, mostUrgent) },
    auction: { name: 'Robot auction', version: '1.0', allocate: auction }
  };
  const entries = Object.entries(definitions);
  const policies = Object.freeze(Object.fromEntries(entries.map(([id, rule]) => [id, rule.name])));
  const policyVersions = Object.freeze(Object.fromEntries(entries.map(([id, rule]) => [id, rule.version])));

  function shortest(trip) {
    // The naive baseline ignores return energy but still needs an outbound path.
    return Number.isFinite(trip.steps) ? -trip.steps : null;
  }

  function shortestSafe(trip) {
    return trip.feasible ? shortest(trip) : null;
  }

  // Even a zero-confidence report retains a quarter of its severity. Every 30 seconds
  // adds one severity point without a cap. Eight outbound cells halve the score.
  // These are tuning choices. Aging helps old reports but cannot guarantee service.
  function priority(alert, now) {
    return alert.severity * (0.25 + (0.75 * alert.confidence) / 100) + (now - alert.time) / 30;
  }

  function mostUrgent(trip, alert, now) {
    return trip.feasible ? priority(alert, now) / (1 + trip.steps / 8) : null;
  }

  // Centralized policies rank every eligible pair. Record only the actual allocations,
  // in greedy order, so an engineer can see which robot was committed first.
  function central({ robots, waiting, now, quote, trace }, rank) {
    const candidates = [];
    for (const robot of robots) {
      for (const alert of waiting) {
        const trip = quote(robot, alert);
        const score = rank(trip, alert, now);
        if (score !== null) candidates.push({ robot: robot.id, alert: alert.id, trip, score });
      }
    }
    candidates.sort((a, b) => b.score - a.score || a.alert - b.alert || a.robot - b.robot);
    const assignedRobots = new Set(),
      assignedAlerts = new Set(),
      pairs = [];
    for (const candidate of candidates) {
      if (assignedRobots.has(candidate.robot) || assignedAlerts.has(candidate.alert)) continue;
      assignedRobots.add(candidate.robot);
      assignedAlerts.add(candidate.alert);
      pairs.push(candidate);
    }
    trace?.push({
      round: 1,
      offers: [],
      winners: pairs.map(({ robot, alert, score }) => ({ robot, alert, score }))
    });
    return pairs;
  }

  // A robot sees its own state and the public queue. Each point of spare charge
  // beyond the return reserve raises its bid by 1% of the distance-adjusted priority.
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

  // The coordinator compares submitted bids for the same alert. Winners commit
  // immediately, so a later round cannot undo an award to improve the fleet total.
  function auction({ robots, waiting, reserve, now, quote, trace }) {
    const pairs = [];
    for (let round = 1; robots.length && waiting.length; round++) {
      const bids = new Map();
      const record = trace && { round, offers: [], winners: [] };
      for (const robot of robots) {
        const offer = propose(robot, waiting, reserve, now, quote);
        if (!offer) continue;
        if (!bids.has(offer.alert)) bids.set(offer.alert, []);
        bids.get(offer.alert).push(offer);
        record?.offers.push({ robot: offer.robot, alert: offer.alert, bid: offer.trip.bid });
      }
      const rebid = new Set();
      for (const offers of bids.values()) {
        offers.sort((a, b) => b.trip.bid - a.trip.bid || a.robot - b.robot);
        const winner = offers[0];
        winner.trip.round = round;
        winner.trip.competingBids = offers.length - 1;
        for (const loser of offers.slice(1)) rebid.add(loser.robot);
        pairs.push(winner);
        record?.winners.push({ robot: winner.robot, alert: winner.alert });
      }
      // Record a refusal if nobody bid. Later rounds can only remove work.
      if (round === 1 || bids.size) trace?.push(record);
      if (!bids.size) break;
      waiting = waiting.filter((alert) => !bids.has(alert.id));
      robots = robots.filter((robot) => rebid.has(robot.id));
    }
    return pairs;
  }

  /**
   * @param {{id:number,cell:number,battery:number}[]} robots Idle, available robots.
   * @param {{id:number,cell:number,time:number,type?:string,severity:number,confidence:number}[]} waiting
   * @param {string} policy Registered policy ID.
   * @param {number} reserve Minimum charge after reaching the dock.
   * @param {number} now Elapsed simulation seconds.
   * @param {Function} quote Returns outbound cells, return cells, energy and feasibility.
   * @param {Array} [trace] Optional output. Only actual auction bids enter offers.
   * @returns {Array} One proposal per matched robot. Input observations are never modified.
   */
  function assign(robots, waiting, policy, reserve, now, quote, trace) {
    if (!Object.hasOwn(definitions, policy)) throw new RangeError('Unknown dispatch policy');
    if (!robots.length || !waiting.length) return [];
    // Explicit allowlists protect all allocators, including future ones, if the caller
    // passes full records. Never spread a simulator object across this boundary.
    const units = robots.map(({ id, cell, battery }) => ({ id, cell, battery }));
    const alerts = [];
    for (const alert of waiting) {
      if (alert.time > now) continue;
      const { id, cell, time, type, severity, confidence } = alert;
      alerts.push({ id, cell, time, type, severity, confidence });
    }
    if (!alerts.length) return [];
    return definitions[policy].allocate({ robots: units, waiting: alerts, reserve, now, quote, trace });
  }

  return { policies, policyVersions, assign };
})();

if (typeof module !== 'undefined') module.exports = Dispatch;
