const test = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const Sim = require('./sim.js');

const workload = { fleet: 3, duration: 5, rate: 23, falseRate: 35, drain: 1.5, reserve: 10 };
const pairs = [
  ['priority', 'priorityAuction'],
  ['marginCentral', 'auction']
];

test('each bid equals the corresponding greedy score, including the exact reserve boundary', () => {
  const { robots, jobs } = Sim.scenario(workload);
  for (const [central, auction] of pairs) {
    for (const robot of robots) {
      for (const job of jobs.slice(0, 5)) {
        const threshold = Sim.quote(robot, job, workload).cost + workload.reserve;
        for (const battery of [threshold - 0.5, threshold, robot.battery]) {
          const run = (policy) => Sim.assign([{ ...robot, battery }], [job], { ...workload, policy }, 19);
          const greedy = run(central);
          const bids = run(auction);
          assert.equal(greedy.length, Number(battery >= threshold));
          assert.equal(bids.length, greedy.length);
          if (greedy.length) assert.equal(bids[0].trip.bid, greedy[0].score);
        }
      }
    }
  }
});

test('both mechanisms break tied preferences by report ID and tied bids by robot ID', () => {
  const { robots, jobs } = Sim.scenario(workload);
  const units = [2, 1].map((id) => ({ ...robots[0], id }));
  const reports = [2, 1].map((id) => ({ ...jobs[0], id }));
  for (const policy of pairs.flat()) {
    const awards = Sim.assign(units, reports, { ...workload, policy }, 0);
    assert.deepEqual(
      awards.map((w) => [w.robot, w.alert]),
      [
        [1, 1],
        [2, 2]
      ]
    );
  }
});

test('an early round can award another robot’s second choice before it can rebid', () => {
  const input = Sim.scenario({ ...workload, seed: 139 });
  const greedy = Sim.fromScenario(input, 'priority');
  const bidding = Sim.fromScenario(input, 'priorityAuction');
  const [first, second] = bidding.decisions[0].rounds;
  assert.deepEqual(
    first.offers.map((o) => [o.robot, o.alert]),
    [
      [1, 3],
      [2, 4],
      [3, 3]
    ]
  );
  assert.deepEqual(first.winners, [
    { robot: 1, alert: 3 },
    { robot: 2, alert: 4 }
  ]);
  assert.deepEqual(second.winners, [{ robot: 3, alert: 5 }]);
  const fallback = greedy.decisions[0].rounds[0].winners.find((w) => w.alert === 4);
  assert.equal(fallback.robot, 3);
  assert.ok(fallback.score > first.offers.find((o) => o.robot === 2).bid);
});

// Award order within a second and round metadata can differ for identical assignments.
function assignments(input, policy) {
  const run = Sim.fromScenario(input, policy);
  Sim.seek(run, run.end);
  return run.events
    .filter((e) => e.kind === 'assigned')
    .sort((a, b) => a.time - b.time || a.id - b.id)
    .map((e) => [e.time, e.id, e.alert]);
}

test('paired assignment histories isolate the coordination effect over 100 high-demand scenarios', () => {
  const changed = [[], []];
  for (let seed = 101; seed <= 200; seed++) {
    const input = Sim.scenario({ ...workload, seed });
    for (const [index, [central, auction]] of pairs.entries()) {
      const greedy = assignments(input, central),
        bids = assignments(input, auction);
      if (!isDeepStrictEqual(greedy, bids)) changed[index].push(seed);
    }
  }
  assert.deepEqual(changed, [
    [139, 143],
    [139, 174]
  ]);
});
