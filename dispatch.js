// Policies depend only on public observations and a route/energy quote.
// Each scoring rule is independent of the mechanism that assigns the jobs.
const Dispatch = (() => {
  const definitions = {
    nearest: { name: 'Nearest', version: '1.1', allocate: central, score: shortest },
    battery: { name: 'Battery-aware', version: '1.0', allocate: central, score: shortestSafe },
    priority: { name: 'Priority', version: '1.0', allocate: central, score: mostUrgent },
    auction: { name: 'Robot auction', version: '1.0', allocate: auction, score: withMargin },
    priorityAuction: {
      name: 'Priority bids',
      version: '1.0',
      allocate: auction,
      score: mostUrgent,
      control: true
    },
    marginCentral: {
      name: 'Margin greedy',
      version: '1.0',
      allocate: central,
      score: withMargin,
      control: true
    }
  };
  const entries = Object.entries(definitions);
  const policies = Object.freeze(Object.fromEntries(entries.map(([id, rule]) => [id, rule.name])));
  const policyVersions = Object.freeze(Object.fromEntries(entries.map(([id, rule]) => [id, rule.version])));
  const standardPolicies = Object.freeze(Object.keys(policies).filter((id) => !definitions[id].control));
  const auctionPolicies = Object.freeze(
    Object.keys(policies).filter((id) => definitions[id].allocate === auction)
  );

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

  // One spare point beyond the return reserve adds 1% of the base score.
  // Keep multiplication before division to preserve the original auction's exact bids.
  function withMargin(trip, alert, now, reserve) {
    if (!trip.feasible) return null;
    const margin = trip.remaining - reserve;
    return (priority(alert, now) * (1 + margin / 100)) / (1 + trip.steps / 8);
  }

  // Centralized policies rank every eligible pair. Record only the actual allocations,
  // in greedy order, so an engineer can see which robot was committed first.
  function central({ robots, waiting, quote, rank, trace }) {
    const candidates = [];
    for (const robot of robots) {
      for (const alert of waiting) {
        const trip = quote(robot, alert);
        const score = rank(trip, alert);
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

  // A robot sees only its own state and the public queue.
  function propose(robot, alerts, quote, rank) {
    let best = null;
    for (const alert of alerts) {
      const trip = quote(robot, alert);
      const bid = rank(trip, alert);
      if (bid === null) continue;
      if (!best || bid > best.trip.bid || (bid === best.trip.bid && alert.id < best.alert)) {
        best = { robot: robot.id, alert: alert.id, trip: { ...trip, bid } };
      }
    }
    return best;
  }

  // The coordinator compares submitted bids for the same alert. Winners commit
  // immediately, so a later round cannot undo an award to improve the fleet total.
  function auction({ robots, waiting, quote, rank, trace }) {
    const pairs = [];
    for (let round = 1; robots.length && waiting.length; round++) {
      const bids = new Map();
      const record = trace && { round, offers: [], winners: [] };
      for (const robot of robots) {
        const offer = propose(robot, waiting, quote, rank);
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
    const { allocate, score } = definitions[policy];
    const rank = (trip, alert) => score(trip, alert, now, reserve);
    return allocate({ robots: units, waiting: alerts, quote, rank, trace });
  }

  return { policies, policyVersions, standardPolicies, auctionPolicies, assign };
})();

if (typeof module !== 'undefined') module.exports = Dispatch;
