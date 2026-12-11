// One tick is one second. The renderer never advances the simulation implicitly.
const Sim = (() => {
  const seeds = [17, 42, 83];
  const policies = {
    nearest: 'Nearest',
    battery: 'Battery-aware',
    priority: 'Priority',
    auction: 'Robot auction'
  };
  const defaults = {
    seed: 42,
    policy: 'battery',
    fleet: 6,
    rate: 12,
    falseRate: 35,
    drain: 1.5,
    reserve: 10,
    duration: 10
  };
  const scanTime = 6,
    scanDrain = 0.5,
    chargeRate = 5;
  const lowCharge = 25,
    topUp = 55;
  const width = 35,
    height = 17;
  const cell = (x, y) => y * width + x;
  const x = (n) => n % width,
    y = (n) => Math.floor(n / width);
  const docks = [cell(1, 8), cell(33, 8)];
  const starts = [
    [2, 4],
    [32, 11],
    [14, 1],
    [20, 14],
    [26, 4],
    [8, 12],
    [14, 8],
    [26, 9]
  ];
  const racks = [],
    blocked = new Set();
  for (const row of [2, 10]) {
    for (let col = 4; col <= 28; col += 6) {
      racks.push({ col, row });
      for (let i = 0; i < 3; i++) for (let j = 0; j < 5; j++) blocked.add(cell(col + i, row + j));
    }
  }
  const floor = Array.from({ length: width * height }, (_, i) => i).filter((n) => !blocked.has(n));
  const neighbors = floor.reduce((map, n) => {
    map[n] = [n + 1, n - 1, n + width, n - width].filter(
      (m) => m >= 0 && m < width * height && !blocked.has(m) && Math.abs(x(n) - x(m)) <= 1
    );
    return map;
  }, {});

  // A breadth-first search from each requested destination serves every robot.
  const cache = new Map();
  function distances(goal) {
    if (cache.has(goal)) return cache.get(goal);
    const d = new Int16Array(width * height).fill(-1),
      queue = [goal];
    d[goal] = 0;
    for (const n of queue) {
      for (const m of neighbors[n]) {
        if (d[m] !== -1) continue;
        d[m] = d[n] + 1;
        queue.push(m);
      }
    }
    cache.set(goal, d);
    return d;
  }
  const distance = (a, b) => distances(b)[a];
  const dock = (n) => (distance(n, docks[0]) <= distance(n, docks[1]) ? docks[0] : docks[1]);
  function route(start, goal) {
    const d = distances(goal),
      path = [];
    let n = start;
    while (n !== goal) {
      n = neighbors[n].find((m) => d[m] === d[n] - 1);
      path.push(n);
    }
    return path;
  }

  // Draw the full workload before the run. Changing a policy cannot change arrivals.
  function workload(c) {
    let seed = c.seed;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    const types = ['Spill', 'Blocked aisle', 'Fallen item', 'Equipment fault'];
    const locations = floor.filter((n) => !docks.includes(n) && x(n) > 0 && x(n) < width - 1);
    const pick = (a) => a[Math.floor(random() * a.length)];
    const jobs = [];
    function alert(time) {
      const u = random();
      const real = u >= c.falseRate / 100;
      const confidence = Math.round(100 * (0.55 * u + 0.45 * random()));
      jobs.push({
        id: jobs.length + 1,
        cell: pick(locations),
        type: pick(types),
        time,
        real,
        confidence,
        severity: 1 + Math.floor(3 * random()),
        status: 'waiting'
      });
    }
    if (c.rate === 0) return jobs;
    // A small initial queue gives each policy a decision at the first frame.
    for (let i = 0; i < 5; i++) alert(0);
    let time = 0;
    while (true) {
      time -= (Math.log(1 - random()) * 60) / c.rate;
      if (Math.ceil(time) >= c.duration * 60) break;
      alert(Math.ceil(time));
    }
    return jobs;
  }

  // The robot quotes a trip using the same distance field that it will follow.
  // No alert outcome or future arrival is part of this interface.
  function quote(r, a, c) {
    const steps = distance(r.cell, a.cell);
    const back = distance(a.cell, dock(a.cell));
    const cost = (steps + back) * c.drain + scanTime * scanDrain;
    const remaining = r.battery - cost;
    return { steps, back, cost, remaining, feasible: remaining >= c.reserve };
  }

  function priority(a, now) {
    return a.severity * (0.25 + (0.75 * a.confidence) / 100) + (now - a.time) / 30;
  }

  // Each robot sees only its own state and the public alerts. It sends one bid.
  function propose(r, alerts, c, now) {
    let best = null;
    for (const a of alerts) {
      const trip = quote(r, a, c);
      if (!trip.feasible) continue;
      const margin = trip.remaining - c.reserve;
      const bid = (priority(a, now) * (1 + margin / 100)) / (1 + trip.steps / 8);
      if (!best || bid > best.trip.bid || (bid === best.trip.bid && a.id < best.alert)) {
        best = { robot: r.id, alert: a.id, trip: { ...trip, bid } };
      }
    }
    return best;
  }

  // Settle each alert independently. A winner commits before losers can rebid.
  function auction(robots, waiting, c, now) {
    const pairs = [];
    for (let round = 1; robots.length && waiting.length; round++) {
      const bids = new Map();
      for (const r of robots) {
        const offer = propose(r, waiting, c, now);
        if (!offer) continue;
        if (!bids.has(offer.alert)) bids.set(offer.alert, []);
        bids.get(offer.alert).push(offer);
      }
      if (!bids.size) break;
      const winners = new Set();
      for (const offers of bids.values()) {
        offers.sort((p, q) => q.trip.bid - p.trip.bid || p.robot - q.robot);
        const winner = offers[0];
        winner.trip.round = round;
        winner.trip.competingBids = offers.length - 1;
        winners.add(winner.robot);
        pairs.push(winner);
      }
      waiting = waiting.filter((a) => !bids.has(a.id));
      robots = robots.filter((r) => !winners.has(r.id));
    }
    return pairs;
  }

  // Return proposals without mutating either input.
  function assign(robots, waiting, c, now) {
    if (c.policy === 'auction') return auction(robots, waiting, c, now);
    // The centralized policies rank all eligible robot/alert pairs together.
    const options = [];
    for (const r of robots) {
      for (const a of waiting) {
        const trip = quote(r, a, c);
        if (c.policy !== 'nearest' && !trip.feasible) continue;
        const score = c.policy === 'priority' ? priority(a, now) / (1 + trip.steps / 8) : -trip.steps;
        options.push({ robot: r.id, alert: a.id, trip, score });
      }
    }
    options.sort((p, q) => q.score - p.score || p.alert - q.alert || p.robot - q.robot);
    const used = new Set(),
      taken = new Set(),
      pairs = [];
    for (const p of options) {
      if (used.has(p.robot) || taken.has(p.alert)) continue;
      used.add(p.robot);
      taken.add(p.alert);
      pairs.push(p);
    }
    return pairs;
  }

  function log(s, r, text, kind = 'move') {
    s.log.unshift({ time: s.time, id: r.id, text, kind });
  }

  function dispatch(s) {
    const { config: c, time } = s;
    while (s.jobs[s.alerts.length]?.time === time) s.alerts.push(s.jobs[s.alerts.length]);
    const idle = s.robots.filter((r) => r.mode === 'idle');
    const waiting = s.alerts
      .filter((a) => a.status === 'waiting')
      .map(({ id, cell, severity, confidence, time }) => ({ id, cell, severity, confidence, time }));
    const available = idle
      .filter((r) => r.battery > lowCharge)
      .map(({ id, cell, battery }) => ({ id, cell, battery }));
    const pairs = assign(available, waiting, c, time);
    for (const pair of pairs) {
      const r = s.robots[pair.robot - 1];
      const job = s.alerts[pair.alert - 1];
      job.status = 'assigned';
      r.task = job.id;
      r.trip = { ...pair.trip, assignedAt: time, alert: job.id };
      r.path = route(r.cell, job.cell);
      r.mode = r.path.length ? 'travel' : 'inspect';
      r.left = scanTime;
      log(s, r, 'Sent to ' + job.type.toLowerCase() + ' #' + job.id);
    }
    const pending = waiting.length > pairs.length;
    for (const r of idle) {
      if (r.task !== null || r.battery === 100) continue;
      // With unmatched jobs, an idle robot has no feasible bid. Top up.
      if (!pending && r.battery >= topUp) continue;
      r.path = route(r.cell, dock(r.cell));
      r.mode = r.path.length ? 'return' : 'charge';
      const reason = pending && r.battery > lowCharge ? 'No feasible trip' : 'Low charge';
      log(s, r, reason + ' · docking', 'power');
    }
  }

  function advance(s, r) {
    if (r.mode === 'stranded' || r.mode === 'idle') return;
    if (r.mode === 'charge') {
      r.battery = Math.min(100, r.battery + chargeRate);
      if (r.battery === 100) {
        r.mode = 'idle';
        log(s, r, 'Fully charged', 'power');
      }
      return;
    }
    const cost = r.mode === 'inspect' ? scanDrain : s.config.drain;
    const job = r.task === null ? null : s.alerts[r.task - 1];
    if (cost > r.battery) {
      // Record the decision that failed, even when it fails on the return leg.
      if (!s.firstFailure) {
        s.firstFailure = { robot: r.id, alert: r.trip.alert, start: r.trip.assignedAt, end: s.time };
      }
      if (job) job.status = 'waiting';
      r.task = null;
      r.path = [];
      r.mode = 'stranded';
      log(s, r, 'Stranded at ' + x(r.cell) + ', ' + y(r.cell), 'fault');
      return;
    }
    r.battery -= cost;
    s.energy += cost;
    if (r.mode === 'inspect') {
      if (--r.left > 0) return;
      job.status = job.real ? 'confirmed' : 'false';
      job.finished = s.time;
      r.task = null;
      r.mode = 'idle';
      log(s, r, job.type + ' #' + job.id + (job.real ? ' confirmed' : ' cleared'), job.status);
    } else {
      r.cell = r.path.shift();
      if (r.path.length) return;
      r.mode = job ? 'inspect' : 'charge';
      log(s, r, job ? 'Inspecting #' + job.id : 'Charging', job ? 'scan' : 'power');
    }
  }

  function create(overrides = {}) {
    const config = { ...defaults, ...overrides };
    if (
      ![config.rate, config.drain, config.reserve, config.falseRate].every(Number.isFinite) ||
      !Number.isInteger(config.fleet) ||
      config.fleet < 1 ||
      config.fleet > starts.length ||
      !Object.hasOwn(policies, config.policy) ||
      !Number.isInteger(config.seed) ||
      !Number.isInteger(config.duration) ||
      config.duration < 1 ||
      config.duration > 30 ||
      !(config.rate >= 0 && config.rate <= 30) ||
      !(config.drain > 0 && config.drain <= 4) ||
      !(config.reserve >= 0 && config.reserve <= 30) ||
      !(config.falseRate >= 0 && config.falseRate <= 100)
    )
      throw new RangeError('Invalid simulation parameters');
    const robots = starts.slice(0, config.fleet).map(([col, row], i) => ({
      id: i + 1,
      cell: cell(col, row),
      mode: 'idle',
      path: [],
      battery: 100,
      task: null
    }));
    const s = {
      config,
      robots,
      time: 0,
      end: config.duration * 60,
      jobs: workload(config),
      alerts: [],
      log: [],
      energy: 0,
      firstFailure: null
    };
    dispatch(s);
    return s;
  }

  function step(s) {
    if (s.time >= s.end) return false;
    s.time++;
    for (const r of s.robots) advance(s, r);
    // The last tick completes in-flight work. No new jobs start at the cutoff.
    if (s.time < s.end) dispatch(s);
    return true;
  }

  function metrics(s) {
    const confirmed = s.alerts.filter((a) => a.status === 'confirmed');
    const falseAlarms = s.alerts.filter((a) => a.status === 'false').length;
    return {
      confirmed: confirmed.length,
      falseAlarms,
      open: s.alerts.length - confirmed.length - falseAlarms,
      stranded: s.robots.filter((r) => r.mode === 'stranded').length,
      energy: s.energy,
      mean: confirmed.length
        ? confirmed.reduce((sum, a) => sum + a.finished - a.time, 0) / confirmed.length
        : null
    };
  }

  // Aggregate completed runs. Weight latency by the number of confirmed reports.
  function evaluate(config, runSeeds = seeds) {
    const totals = {
      real: 0,
      confirmed: 0,
      falseAlarms: 0,
      open: 0,
      stranded: 0,
      energy: 0,
      firstFailure: null
    };
    let seconds = 0;
    for (const seed of runSeeds) {
      const s = create({ ...config, seed });
      while (step(s)) {}
      const m = metrics(s);
      totals.real += s.alerts.filter((a) => a.real).length;
      for (const key of ['confirmed', 'falseAlarms', 'open', 'stranded', 'energy']) {
        totals[key] += m[key];
      }
      seconds += (m.mean ?? 0) * m.confirmed;
      if (s.firstFailure && !totals.firstFailure) totals.firstFailure = { seed, ...s.firstFailure };
    }
    totals.mean = totals.confirmed ? seconds / totals.confirmed : null;
    return totals;
  }

  return {
    create,
    step,
    metrics,
    quote,
    assign,
    evaluate,
    seeds,
    policies,
    defaults,
    width,
    height,
    racks,
    blocked,
    x,
    y,
    distance,
    docks,
    dock,
    scanTime,
    scanDrain,
    chargeRate
  };
})();

if (typeof module !== 'undefined') module.exports = Sim;
