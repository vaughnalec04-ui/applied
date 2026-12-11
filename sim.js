/* global Dispatch */
// One tick is one second. The renderer never advances the simulation implicitly.
const Sim = (() => {
  const seeds = [17, 42, 83];
  const rules = typeof module === 'undefined' ? Dispatch : require('./dispatch.js');
  const { policies, policyVersions } = rules;
  const modelVersion = '1.0';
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
  const cellAt = (col, row) => row * width + col;
  const x = (n) => n % width,
    y = (n) => Math.floor(n / width);
  const docks = [cellAt(1, 8), cellAt(33, 8)];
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
      for (let i = 0; i < 3; i++) for (let j = 0; j < 5; j++) blocked.add(cellAt(col + i, row + j));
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
  function workload(config) {
    let seed = config.seed;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    const types = ['Spill', 'Blocked aisle', 'Fallen item', 'Equipment fault'];
    const locations = floor.filter((n) => !docks.includes(n) && x(n) > 0 && x(n) < width - 1);
    const pick = (items) => items[Math.floor(random() * items.length)];
    const jobs = [];
    function enqueue(time) {
      const u = random();
      const real = u >= config.falseRate / 100;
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
    if (config.rate === 0) return jobs;
    // Five initial reports give every policy the same opening decision.
    for (let i = 0; i < 5; i++) enqueue(0);
    let time = 0;
    while (true) {
      time -= (Math.log(1 - random()) * 60) / config.rate;
      if (Math.ceil(time) >= config.duration * 60) break;
      enqueue(Math.ceil(time));
    }
    return jobs;
  }

  // Price the trip using the same distance field the robot follows.
  // No alert outcome or future arrival is part of this interface.
  function quote(robot, alert, config) {
    const steps = distance(robot.cell, alert.cell);
    const back = distance(alert.cell, dock(alert.cell));
    const cost = (steps + back) * config.drain + scanTime * scanDrain;
    const remaining = robot.battery - cost;
    return { steps, back, cost, remaining, feasible: remaining >= config.reserve };
  }

  function assign(robots, waiting, config, now) {
    return rules.assign(robots, waiting, config.policy, config.reserve, now, (robot, alert) =>
      quote(robot, alert, config)
    );
  }

  function log(state, robot, text, kind = 'move') {
    state.log.unshift({ time: state.time, id: robot.id, text, kind });
  }

  function dispatch(state) {
    const { config, time: now } = state;
    while (state.jobs[state.alerts.length]?.time === now)
      state.alerts.push(state.jobs[state.alerts.length]);
    const idle = state.robots.filter((robot) => robot.mode === 'idle');
    const waiting = state.alerts
      .filter((alert) => alert.status === 'waiting')
      .map(({ id, cell, severity, confidence, time }) => ({ id, cell, severity, confidence, time }));
    const available = idle
      .filter((robot) => robot.battery > lowCharge)
      .map(({ id, cell, battery }) => ({ id, cell, battery }));
    const pairs = assign(available, waiting, config, now);
    for (const pair of pairs) {
      const robot = state.robots[pair.robot - 1];
      const job = state.alerts[pair.alert - 1];
      job.status = 'assigned';
      robot.task = job.id;
      robot.trip = { ...pair.trip, assignedAt: now, alert: job.id };
      robot.path = route(robot.cell, job.cell);
      robot.mode = robot.path.length ? 'travel' : 'inspect';
      robot.left = scanTime;
      log(state, robot, 'Sent to ' + job.type.toLowerCase() + ' #' + job.id);
    }
    const pending = waiting.length > pairs.length;
    for (const robot of idle) {
      if (robot.task !== null || robot.battery === 100) continue;
      // With unmatched jobs, an idle robot has no feasible bid. Top up.
      if (!pending && robot.battery >= topUp) continue;
      robot.path = route(robot.cell, dock(robot.cell));
      robot.mode = robot.path.length ? 'return' : 'charge';
      const reason = pending && robot.battery > lowCharge ? 'No feasible trip' : 'Low charge';
      log(state, robot, reason + ' · docking', 'power');
    }
  }

  function advance(state, robot) {
    if (robot.mode === 'stranded' || robot.mode === 'idle') return;
    if (robot.mode === 'charge') {
      robot.battery = Math.min(100, robot.battery + chargeRate);
      if (robot.battery === 100) {
        robot.mode = 'idle';
        log(state, robot, 'Fully charged', 'power');
      }
      return;
    }
    const cost = robot.mode === 'inspect' ? scanDrain : state.config.drain;
    const job = robot.task === null ? null : state.alerts[robot.task - 1];
    if (cost > robot.battery) {
      // Record the decision that failed, even when it fails on the return leg.
      if (!state.firstFailure) {
        state.firstFailure = {
          robot: robot.id,
          alert: robot.trip.alert,
          start: robot.trip.assignedAt,
          end: state.time
        };
      }
      if (job) job.status = 'waiting';
      robot.task = null;
      robot.path = [];
      robot.mode = 'stranded';
      log(state, robot, 'Stranded at ' + x(robot.cell) + ', ' + y(robot.cell), 'fault');
      return;
    }
    robot.battery -= cost;
    state.energy += cost;
    if (robot.mode === 'inspect') {
      if (--robot.left > 0) return;
      job.status = job.real ? 'confirmed' : 'false';
      job.finished = state.time;
      robot.task = null;
      robot.mode = 'idle';
      log(state, robot, job.type + ' #' + job.id + (job.real ? ' confirmed' : ' cleared'), job.status);
    } else {
      robot.cell = robot.path.shift();
      if (robot.path.length) return;
      robot.mode = job ? 'inspect' : 'charge';
      log(state, robot, job ? 'Inspecting #' + job.id : 'Charging', job ? 'scan' : 'power');
    }
  }

  function validConfig(config) {
    const within = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
    return (
      Number.isInteger(config.fleet) &&
      within(config.fleet, 1, starts.length) &&
      Object.hasOwn(policies, config.policy) &&
      Number.isInteger(config.seed) &&
      Number.isInteger(config.duration) &&
      within(config.duration, 1, 30) &&
      within(config.rate, 0, 30) &&
      within(config.drain, 0.5, 4) &&
      within(config.reserve, 0, 30) &&
      within(config.falseRate, 0, 100)
    );
  }

  function create(overrides = {}) {
    const config = { ...defaults, ...overrides };
    if (!validConfig(config)) throw new RangeError('Invalid simulation parameters');
    const robots = starts.slice(0, config.fleet).map(([col, row], i) => ({
      id: i + 1,
      cell: cellAt(col, row),
      mode: 'idle',
      path: [],
      battery: 100,
      task: null
    }));
    const state = {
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
    dispatch(state);
    return state;
  }

  function step(state) {
    if (state.time >= state.end) return false;
    state.time++;
    for (const robot of state.robots) advance(state, robot);
    // The last tick completes in-flight work. No new jobs start at the cutoff.
    if (state.time < state.end) dispatch(state);
    return true;
  }

  // Scrubbing backward regenerates from the original seed rather than undoing actions.
  function seek(state, target) {
    if (!Number.isInteger(target)) throw new TypeError('Expected an integer second');
    const until = Math.min(state.end, Math.max(0, target));
    if (until < state.time) state = create(state.config);
    while (state.time < until) step(state);
    return state;
  }

  function metrics(state) {
    const confirmed = state.alerts.filter((alert) => alert.status === 'confirmed');
    const falseAlarms = state.alerts.filter((alert) => alert.status === 'false').length;
    return {
      confirmed: confirmed.length,
      falseAlarms,
      open: state.alerts.length - confirmed.length - falseAlarms,
      stranded: state.robots.filter((robot) => robot.mode === 'stranded').length,
      energy: state.energy,
      mean: confirmed.length
        ? confirmed.reduce((sum, alert) => sum + alert.finished - alert.time, 0) / confirmed.length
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
      const state = create({ ...config, seed });
      seek(state, state.end);
      const m = metrics(state);
      totals.real += state.alerts.filter((alert) => alert.real).length;
      for (const key of ['confirmed', 'falseAlarms', 'open', 'stranded', 'energy']) {
        totals[key] += m[key];
      }
      seconds += (m.mean ?? 0) * m.confirmed;
      if (state.firstFailure && !totals.firstFailure) totals.firstFailure = { seed, ...state.firstFailure };
    }
    totals.mean = totals.confirmed ? seconds / totals.confirmed : null;
    return totals;
  }

  return {
    create,
    step,
    seek,
    metrics,
    quote,
    assign,
    evaluate,
    seeds,
    policies,
    defaults,
    validConfig,
    modelVersion,
    policyVersions,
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
