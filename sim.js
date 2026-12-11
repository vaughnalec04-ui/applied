/* global Dispatch, Warehouse, Metrics */
const Sim = (() => {
  const rules = typeof module === 'undefined' ? Dispatch : require('./dispatch.js');
  const map = typeof module === 'undefined' ? Warehouse : require('./scenario.js');
  const stats = typeof module === 'undefined' ? Metrics : require('./metrics.js');
  const { policies, policyVersions } = rules;
  const { scenario, defaults, points, quote, route, dock, x, y } = map;
  const { scanTime, scanDrain, chargeRate, lowCharge, topUp, capacity } = map.physics;
  const seeds = Object.freeze([17, 42, 83]);
  const modelVersion = '2.0';
  const format = 2;
  const metrics = stats.measure;
  const validConfig = (c) => Boolean(c && map.validInputs(c) && Object.hasOwn(policies, c.policy));

  // Evaluating and assigned are instantaneous transitions at the tick boundary.
  const transitions = {
    idle: ['evaluating', 'return', 'charge'],
    evaluating: ['assigned', 'idle'],
    assigned: ['travel', 'inspect'],
    travel: ['inspect', 'stranded'],
    inspect: ['idle', 'stranded'],
    return: ['charge', 'stranded'],
    charge: ['idle'],
    stranded: []
  };
  function enter(robot, mode) {
    if (!transitions[robot.mode].includes(mode))
      throw Error('Illegal transition ' + robot.mode + ' to ' + mode);
    robot.mode = mode;
  }

  function robotState(initial) {
    return {
      ...initial,
      mode: 'idle',
      path: [],
      task: null,
      trip: null,
      left: 0,
      seconds: { idle: 0, travel: 0, inspect: 0, return: 0, charge: 0, stranded: 0 }
    };
  }

  function initialState(input, policy) {
    const config = Object.freeze({ ...input.config, policy });
    if (!validConfig(config)) throw new RangeError('Invalid simulation parameters');
    return {
      scenario: input,
      config,
      robots: input.robots.map(robotState),
      time: 0,
      end: config.duration * 60,
      jobs: input.jobs,
      alerts: [],
      events: [],
      decisions: [],
      frames: [],
      energy: 0,
      firstFailure: null
    };
  }
  function admit(state) {
    while (state.jobs[state.alerts.length]?.time <= state.time) {
      const job = state.jobs[state.alerts.length];
      state.alerts.push({ ...job, status: 'waiting', owner: null });
    }
  }
  // Both live and historical views project ownership from the same transitions.
  function applyEvent(state, event) {
    if (event.alert === null) return;
    const job = state.alerts[event.alert - 1];
    if (event.kind === 'assigned') {
      if (job.status !== 'waiting') throw Error('Alert already owned or closed');
      job.owner = event.id;
      job.status = 'assigned';
    } else if (['confirmed', 'false', 'fault'].includes(event.kind)) {
      if (job.owner !== event.id) throw Error('Alert ownership mismatch');
      job.owner = null;
      job.status = event.kind === 'fault' ? 'waiting' : event.kind;
      if (event.kind !== 'fault') {
        job.finished = event.time;
        job.finishedBy = event.id;
      }
    }
  }
  function emit(state, robot, kind, text, relatedAlert = null) {
    const event = { time: state.time, id: robot.id, kind, text, alert: robot.task, relatedAlert };
    applyEvent(state, event);
    state.events.push(event);
  }

  function assign(robots, waiting, config, now, trace) {
    return rules.assign(
      robots,
      waiting,
      config.policy,
      config.reserve,
      now,
      (robot, alert) => quote(robot, alert, config),
      trace
    );
  }

  function commit(state, pair) {
    const robot = state.robots[pair.robot - 1];
    const job = state.alerts[pair.alert - 1];
    enter(robot, 'assigned');
    robot.task = job.id;
    robot.trip = { ...pair.trip, assignedAt: state.time, alert: job.id };
    robot.path = route(robot.cell, job.cell);
    robot.left = scanTime;
    emit(state, robot, 'assigned', 'Sent to ' + job.type.toLowerCase() + ' #' + job.id);
    enter(robot, robot.path.length ? 'travel' : 'inspect');
    if (robot.mode === 'inspect') emit(state, robot, 'scan', 'Inspecting #' + job.id);
  }

  function dispatch(state) {
    admit(state);
    const idle = state.robots.filter((r) => r.mode === 'idle');
    if (!idle.length) return;
    const waiting = state.alerts.filter((a) => a.status === 'waiting');
    const available = idle.filter((r) => r.battery > lowCharge);
    let matched = 0;
    if (waiting.length && available.length) {
      const rounds = [];
      const units = state.robots.map(({ id, mode, cell, battery }) => ({ id, mode, cell, battery }));
      for (const r of available) enter(r, 'evaluating');
      const pairs = assign(available, waiting, state.config, state.time, rounds);
      // Store the public context and actual bids once per decision, including refusals.
      state.decisions.push({ time: state.time, units, waiting: waiting.map((a) => a.id), rounds });
      for (const pair of pairs) commit(state, pair);
      matched = pairs.length;
    }
    const pending = waiting.length > matched;
    for (const r of idle) {
      if (r.mode === 'evaluating') enter(r, 'idle');
      if (r.task !== null || r.battery === capacity || (!pending && r.battery >= topUp)) continue;
      r.path = route(r.cell, dock(r.cell));
      enter(r, r.path.length ? 'return' : 'charge');
      const reason = pending && r.battery > lowCharge ? 'No feasible trip' : 'Low charge';
      emit(state, r, 'power', reason + ' · docking');
    }
  }

  function clearMission(r) {
    r.task = null;
    r.trip = null;
    r.left = 0;
    r.path = [];
  }

  function strand(state, r) {
    // An unpaid action consumes no energy. A failed return does not reopen a
    // completed job. Link that failure to the most recent award in the journal.
    const award = state.events.findLast((e) => e.id === r.id && e.kind === 'assigned');
    if (!state.firstFailure) {
      state.firstFailure = {
        robot: r.id,
        alert: award?.alert ?? null,
        start: award?.time ?? 0,
        end: state.time
      };
    }
    enter(r, 'stranded');
    emit(
      state,
      r,
      'fault',
      'Stranded at ' + x(r.cell) + ', ' + y(r.cell),
      r.task === null ? award?.alert : null
    );
    clearMission(r);
  }

  function advance(state, r) {
    const mode = r.mode;
    const cost =
      mode === 'inspect' ? scanDrain : mode === 'travel' || mode === 'return' ? state.config.drain : 0;
    if (cost > r.battery) {
      r.seconds.stranded++;
      strand(state, r);
      return;
    }
    r.seconds[mode]++;
    if (mode === 'stranded' || mode === 'idle') return;
    if (mode === 'charge') {
      r.battery = Math.min(capacity, points(r.battery + chargeRate));
      if (r.battery === capacity) {
        enter(r, 'idle');
        emit(state, r, 'power', 'Fully charged');
      }
      return;
    }
    r.battery = points(r.battery - cost);
    state.energy = points(state.energy + cost);
    if (mode === 'inspect') {
      const job = state.alerts[r.task - 1];
      if (job.cell !== r.cell) throw Error('Inspection away from alert');
      if (--r.left > 0) return;
      const outcome = job.real ? 'confirmed' : 'false';
      emit(state, r, outcome, job.type + ' #' + job.id + (job.real ? ' confirmed' : ' cleared'));
      clearMission(r);
      enter(r, 'idle');
    } else {
      r.cell = r.path[0];
      r.path = r.path.slice(1);
      if (r.path.length) return;
      const scanning = r.task !== null;
      enter(r, scanning ? 'inspect' : 'charge');
      emit(state, r, scanning ? 'scan' : 'power', scanning ? 'Inspecting #' + r.task : 'Charging');
    }
  }

  // Trip quotes and paths are replaced, never mutated. Copy just the changing fields.
  function snapshot(robots) {
    return robots.map((r) => ({ ...r, seconds: { ...r.seconds } }));
  }
  function checkpoint(state) {
    state.frames.push({ robots: snapshot(state.robots), energy: state.energy });
    return state;
  }
  function fromScenario(input, policy) {
    const state = initialState(input, policy);
    dispatch(state);
    return checkpoint(state);
  }
  function create(overrides = {}) {
    return fromScenario(
      scenario(overrides),
      overrides.policy === undefined ? defaults.policy : overrides.policy
    );
  }
  function step(state) {
    if (state.time >= state.end) return false;
    state.time++;
    for (const r of state.robots) advance(state, r);
    if (state.time < state.end) dispatch(state);
    checkpoint(state);
    return true;
  }
  function seek(state, target) {
    if (!Number.isInteger(target)) throw new TypeError('Expected an integer second');
    const until = Math.min(state.end, Math.max(0, target));
    if (until < state.time) state = fromScenario(state.scenario, state.config.policy);
    while (state.time < until) step(state);
    return state;
  }

  function record(state) {
    const { scenario: input, config, time, end, firstFailure, frames, events, decisions } = state;
    const data = structuredClone({
      format,
      modelVersion,
      policyVersion: policyVersions[config.policy],
      config,
      scenarioId: input.id,
      scenario: input,
      time,
      end,
      firstFailure,
      frames,
      events,
      decisions,
      metrics: metrics(state)
    });
    return { ...data, checksum: map.fingerprint(data) };
  }
  function supports(item) {
    return Boolean(
      item &&
        item.format === format &&
        item.modelVersion === modelVersion &&
        validConfig(item.config) &&
        // Bids and awards are recorded. The current policy never participates in playback.
        typeof item.policyVersion === 'string' &&
        item.policyVersion.length > 0 &&
        Number.isInteger(item.time) &&
        item.time >= 0 &&
        item.time <= item.end &&
        item.end === 60 * item.config.duration
    );
  }
  function policyChanged(item) {
    return Boolean(item?.policyVersion && item.policyVersion !== policyVersions[item.config.policy]);
  }
  function validateRecord(item) {
    if (!supports(item)) return false;
    // The store adds ID and wall-clock time after taking a simulation snapshot.
    const data = { ...item };
    delete data.id;
    delete data.createdAt;
    delete data.checksum;
    return (
      !!item.scenarioId &&
      item.scenario?.id === item.scenarioId &&
      Array.isArray(item.scenario.jobs) &&
      Array.isArray(item.scenario.robots) &&
      Array.isArray(item.frames) &&
      item.frames.length === item.time + 1 &&
      item.frames.every((f) => f?.robots?.length === item.config.fleet) &&
      Array.isArray(item.events) &&
      Array.isArray(item.decisions) &&
      item.checksum === map.fingerprint(data)
    );
  }
  // No generation, routing, policy evaluation or physics during historical playback.
  function replay(item, time = item.time) {
    if (!supports(item) || !Number.isInteger(time) || time < 0 || time > item.time)
      throw RangeError('Invalid recording or timestamp');
    // Freeze once on first access. Subsequent scrubs share read-only nested data.
    map.freeze(item);
    const state = initialState(item.scenario, item.config.policy);
    state.time = time;
    admit(state);
    state.events = item.events.filter((e) => e.time <= time);
    for (const event of state.events) applyEvent(state, event);
    state.decisions = item.decisions.filter((d) => d.time <= time);
    state.frames = item.frames.slice(0, time + 1);
    state.robots = snapshot(item.frames[time].robots);
    state.energy = item.frames[time].energy;
    if (item.firstFailure && item.firstFailure.end <= time) state.firstFailure = item.firstFailure;
    return state;
  }

  // One scenario stays in memory at a time. Yield between blocks of physics ticks
  // so a file-based browser without workers can give input and paint a turn.
  function* comparisonSteps(config = {}, runSeeds = seeds, order = rules.standardPolicies) {
    const results = Object.fromEntries(order.map((id) => [id, { runs: [] }]));
    let completed = 0;
    for (const seed of runSeeds) {
      const input = scenario({ ...config, seed });
      for (const policy of order) {
        const state = fromScenario(input, policy);
        while (step(state)) {
          if (state.time % 32 === 0) yield completed;
        }
        results[policy].runs.push({
          seed,
          scenarioId: input.id,
          metrics: metrics(state),
          firstFailure: state.firstFailure && { seed, ...state.firstFailure }
        });
      }
      yield ++completed;
    }
    for (const result of Object.values(results))
      result.total = stats.pool(result.runs.map((r) => r.metrics));
    return results;
  }
  function compare(config, runSeeds, order) {
    const steps = comparisonSteps(config, runSeeds, order);
    let stepResult = steps.next();
    while (!stepResult.done) stepResult = steps.next();
    return stepResult.value;
  }

  function evaluate(config = {}, runSeeds = seeds) {
    const policy = config.policy ?? defaults.policy;
    const { runs, total } = compare(config, runSeeds, [policy])[policy];
    return { ...total, firstFailure: runs.find((r) => r.firstFailure)?.firstFailure ?? null };
  }
  return {
    create,
    step,
    seek,
    scenario,
    fromScenario,
    metrics,
    assign,
    quote,
    compare,
    comparisonSteps,
    standardPolicies: rules.standardPolicies,
    auctionPolicies: rules.auctionPolicies,
    evaluate,
    record,
    supports,
    policyChanged,
    validateRecord,
    replay,
    seeds,
    policies,
    defaults,
    validConfig,
    modelVersion,
    policyVersions,
    x,
    y,
    distance: map.distance,
    dock,
    ...map.geometry,
    blocked: new Set(map.geometry.blocked),
    ...map.physics
  };
})();
if (typeof module !== 'undefined') module.exports = Sim;
