// Warehouse geometry, physical constants and the only source of randomness.
const Warehouse = (() => {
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
  function distance(a, b) {
    if (!neighbors[a] || !neighbors[b]) return Infinity;
    const steps = distances(b)[a];
    return steps < 0 ? Infinity : steps;
  }
  const dock = (n) => (distance(n, docks[0]) <= distance(n, docks[1]) ? docks[0] : docks[1]);
  function route(start, goal) {
    if (!Number.isFinite(distance(start, goal))) throw new RangeError('No route');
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
        severity: 1 + Math.floor(3 * random())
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

  function validInputs(config) {
    const within = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
    return (
      Number.isInteger(config.fleet) &&
      within(config.fleet, 1, starts.length) &&
      Number.isSafeInteger(config.seed) &&
      Number.isInteger(config.duration) &&
      within(config.duration, 1, 30) &&
      within(config.rate, 0, 30) &&
      within(config.drain, 0.5, 4) &&
      within(config.reserve, 0, 30) &&
      within(config.falseRate, 0, 100)
    );
  }

  // Keep a policy-independent copy of every experimental input. Mutable state is
  // allocated by the engine. Shared geometry and workload are read-only.
  function freeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
    return value;
  }
  const geometry = freeze({ width, height, racks, docks, blocked: [...blocked] });
  const physics = freeze({ scanTime, scanDrain, chargeRate, lowCharge, topUp, capacity: 100 });
  freeze(defaults);
  // A fast consistency check for local records. Paired comparisons check the full inputs.
  function fingerprint(input) {
    const json = JSON.stringify(input);
    let hash = 2166136261;
    for (let i = 0; i < json.length; i++) hash = Math.imul(hash ^ json.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(16).padStart(8, '0');
  }
  function scenario(overrides = {}) {
    const config = { ...defaults, ...overrides };
    delete config.policy;
    if (!validInputs(config)) throw new RangeError('Invalid simulation parameters');
    config.drain = points(config.drain);
    const robots = starts.slice(0, config.fleet).map(([col, row], i) => ({
      id: i + 1,
      cell: cellAt(col, row),
      battery: physics.capacity
    }));
    const input = { config, geometry, physics, robots, jobs: workload(config) };
    return freeze({ ...input, id: fingerprint(input) });
  }

  // Fractional costs must compare the same at the boundary whether paid in one
  // estimate or subtracted a cell at a time.
  function points(value) {
    return Math.round(value * 1e9) / 1e9;
  }
  function quote(robot, alert, config) {
    const steps = distance(robot.cell, alert.cell);
    const back = distance(alert.cell, dock(alert.cell));
    const cost = points((steps + back) * config.drain + scanTime * scanDrain);
    const remaining = points(robot.battery - cost);
    return { steps, back, cost, remaining, feasible: remaining >= config.reserve };
  }

  return {
    freeze,
    fingerprint,
    scenario,
    defaults,
    validInputs,
    points,
    quote,
    route,
    distance,
    dock,
    x,
    y,
    geometry,
    physics
  };
})();
if (typeof module !== 'undefined') module.exports = Warehouse;
