const test = require('node:test');
const assert = require('node:assert/strict');
const { assign, policies } = require('./dispatch.js');

// An isolated, straight aisle with a dock at zero. Two points per cell, three per inspection.
const reserve = 10;
const robot = (id, battery = 100, cell = 0) => ({ id, cell, battery });
const job = (id, cell, severity = 3, confidence = 100, time = 0) => ({
  id,
  cell,
  time,
  type: 'Spill',
  severity,
  confidence
});
function quote(r, a) {
  const steps = Math.abs(r.cell - a.cell);
  const back = a.cell;
  const cost = (steps + back) * 2 + 3;
  const remaining = r.battery - cost;
  return { steps, back, cost, remaining, feasible: remaining >= reserve };
}

test('nearest can afford the inspection but not the return. Other policies choose the farther robot', () => {
  const robots = [robot(1, 30, 4), robot(2)];
  const jobs = [job(1, 13)];
  // R1 needs 18 + 3 to inspect, 26 to return, plus 10 reserve.
  for (const policy of Object.keys(policies)) {
    const [winner] = assign(robots, jobs, policy, reserve, 0, quote);
    assert.equal(winner.robot, policy === 'nearest' ? 1 : 2);
    assert.equal(winner.trip.feasible, policy !== 'nearest');
  }
});

test('one-half point below, at and above the return budget', () => {
  for (const policy of ['battery', 'priority', 'auction']) {
    for (const battery of [56.5, 57, 57.5]) {
      const pairs = assign([robot(1, battery, 4)], [job(1, 13)], policy, reserve, 0, quote);
      assert.equal(pairs.length, Number(battery >= 57));
    }
  }
});

test('even nearest must decline a job without an outbound route', () => {
  const unreachable = job(1, Infinity);
  for (const policy of Object.keys(policies)) {
    assert.deepEqual(assign([robot(1)], [unreachable], policy, reserve, 0, quote), []);
  }
});

test('priority rewards severity and confidence, but an older low-score report can overtake new work', () => {
  const robots = [robot(1)];
  const nearby = job(1, 1, 1, 20);
  const urgent = job(2, 8);
  const pick = (policy, jobs, now = 0) => assign(robots, jobs, policy, reserve, now, quote)[0].alert;
  assert.equal(pick('battery', [nearby, urgent]), 1);
  assert.equal(pick('priority', [nearby, urgent]), 2);
  assert.equal(pick('priority', [nearby, { ...urgent, time: 90 }], 90), 1);
  assert.equal(pick('priority', [job(1, 1, 2, 10), job(2, 1, 2, 90)]), 2);
});

test('auction favors a larger charge margin even when the priority score favors the closer robot', () => {
  const robots = [robot(1, 60, 4), robot(2, 100, 3)];
  const jobs = [job(1, 7)];
  assert.equal(assign(robots, jobs, 'priority', reserve, 0, quote)[0].robot, 1);
  const trace = [];
  const winners = assign(robots, jobs, 'auction', reserve, 0, quote, trace);
  assert.equal(winners.length, 1);
  assert.equal(winners[0].robot, 2);
  assert.deepEqual(trace[0].winners, [{ robot: 2, alert: 1 }]);
  assert.deepEqual(
    trace[0].offers.map((o) => o.bid),
    [(3 * 1.27) / 1.375, (3 * 1.65) / 1.5]
  );
});

test('each bidder submits one preference. Ties use the lowest ID and only losers can rebid', () => {
  const robots = [robot(3, 60), robot(2), robot(1), robot(4, 26)];
  const jobs = [job(2, 7), job(1, 7), job(3, 25)]; // Third job exceeds every return budget.
  const trace = [];
  const winners = assign(robots, jobs, 'auction', reserve, 0, quote, trace);
  assert.deepEqual(
    trace.map((r) => r.winners),
    [[{ robot: 1, alert: 1 }], [{ robot: 2, alert: 2 }]]
  );
  assert.deepEqual(
    trace.map((r) => r.offers.map((o) => o.robot).sort()),
    [
      [1, 2, 3],
      [2, 3]
    ]
  );
  for (const { round, offers } of trace) assert.ok(offers.every((o) => o.alert === round));
  assert.deepEqual(
    winners.map((w) => w.trip.competingBids),
    [2, 1]
  );
  assert.deepEqual(
    winners,
    assign([...robots].reverse(), [...jobs].reverse(), 'auction', reserve, 0, quote)
  );
});

test('no feasible bids leave work available for the next call, without inventing bids', () => {
  const jobs = Object.freeze([Object.freeze(job(1, 13))]);
  const trace = [];
  assert.deepEqual(assign([robot(1, 30)], jobs, 'auction', reserve, 0, quote, trace), []);
  assert.deepEqual(trace, [{ round: 1, offers: [], winners: [] }]);
  assert.equal(assign([robot(1)], jobs, 'auction', reserve, 20, quote)[0].alert, 1);
});

test('centralized matching records winners in ranking order, with no auction bids', () => {
  const trace = [];
  const matched = assign([robot(1), robot(2)], [job(1, 8), job(2, 1)], 'battery', reserve, 0, quote, trace);
  assert.deepEqual(trace, [
    {
      round: 1,
      offers: [],
      winners: [
        { robot: 1, alert: 2, score: -1 },
        { robot: 2, alert: 1, score: -8 }
      ]
    }
  ]);
  assert.deepEqual(
    matched.map((p) => p.alert),
    [2, 1]
  );
});

test('policy and quote inputs exclude private fields and future arrivals', () => {
  const visible = job(1, 8);
  const future = job(2, 1, 3, 100, 9);
  const robots = [Object.freeze({ ...robot(1), history: ['private'] })];
  for (const policy of Object.keys(policies)) {
    const run = (real) => {
      const trace = [];
      const source = Object.freeze({ ...visible, real });
      const pairs = assign(
        robots,
        [source, future],
        policy,
        reserve,
        0,
        (r, a) => {
          assert.notEqual(r, robots[0]);
          assert.notEqual(a, source);
          assert.deepEqual(r, robot(1));
          assert.deepEqual(a, visible);
          return quote(r, a);
        },
        trace
      );
      assert.equal(pairs[0].alert, 1);
      return { pairs, trace };
    };
    assert.deepEqual(run(true), run(false));
  }
});

test('unregistered policies cannot silently fall back to battery-aware dispatch', () => {
  assert.throws(() => assign([], [], 'typo', reserve, 0, quote), RangeError);
});
