/* global Sim, RunStore, Floor, View, Reports, ExperimentView */
const $ = (id) => document.getElementById(id);
const { clock, two, icon, modes, setRange } = View;
let state;
let recording = null;
let live = null;
const limit = () => recording?.time ?? state.end;

let activity = false;
let selected = null,
  playing = false,
  fraction = 0,
  previous = 0;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

const completed = new WeakSet();
function render() {
  $('save').disabled = completed.has(state);
  View.render(state, selected, activity, playing, reduced.matches ? 0 : fraction);
}

function playback(run) {
  const done = state.time === limit();
  $('play').disabled = limit() === 0;
  playing = run && !done;
  previous = performance.now();
  $('step').disabled = done;
  $('status').textContent = done ? 'Complete' : playing ? 'Running' : 'Paused';
  $('play').innerHTML = playing ? icon('pause') + 'Pause' : icon('play') + (done ? 'Replay' : 'Play');
}

// Simulation time only advances in integer steps. Frame rate affects drawing alone.
function frame(now) {
  if (playing && !document.hidden) {
    fraction += (Math.max(0, Math.min(now - previous, 250)) * Number($('speed').value)) / 1000;
    const changed = fraction >= 1;
    const target = Math.min(state.time + Math.floor(fraction), limit());
    if (changed) {
      fraction -= target - state.time;
      advanceTo(target);
    }
    if (state.time === limit()) {
      fraction = 0;
      playback(false);
      saveRun();
    }
    if (changed) render();
    else if (!reduced.matches) Floor.move(state, fraction);
  }
  previous = now;
  requestAnimationFrame(frame);
}

function restart(config, run = true) {
  state = Sim.create(config);
  configure(run);
}
function configure(run) {
  const config = state.config;
  activity = false;
  $('replayBar').hidden = !recording;
  $('save').hidden = Boolean(recording);
  const shown = Sim.seeds.includes(config.seed) ? Sim.seeds : [config.seed, ...Sim.seeds];
  $('seeds').innerHTML = shown.map((n) => `<button value="${n}">${n}</button>`).join('');
  for (const button of [$('settings'), $('compare'), $('policy'), ...$('seeds').children])
    button.disabled = Boolean(recording);
  $('notice').textContent = '';
  $('context').textContent = [
    config.fleet + (config.fleet === 1 ? ' robot' : ' robots'),
    config.rate + ' alerts/min',
    config.drain + ' pts/cell',
    config.falseRate + '% false alarms',
    Sim.policyChanged(recording)
      ? config.reserve + '% configured reserve'
      : config.policy === 'nearest'
        ? 'No return check'
        : config.reserve + '% reserve'
  ].join('  ·  ');
  fraction = 0;
  selected = null;
  $('log').scrollTop = 0;
  $('total').textContent = clock(limit());
  $('seek').max = limit();
  $('policy').value = state.config.policy;
  for (const b of $('seeds').children)
    b.setAttribute('aria-pressed', Number(b.value) === state.config.seed);
  playback(run);
  render();
}

function advanceTo(target) {
  state = recording ? Sim.replay(recording, target) : Sim.seek(state, target);
}
function seek(target) {
  advanceTo(target);
  fraction = 0;
  $('log').scrollTop = 0;
  playback(false);
  render();
}
$('seek').oninput = (e) => seek(Number(e.target.value));
// Save only on release. Scrubbing through frames must not create a trail of checkpoints.
$('seek').onchange = () => {
  if (state.time === state.end) saveRun();
};
$('step').onclick = () => {
  seek(state.time + 1);
  if (state.time === state.end) saveRun();
};
$('play').onclick = () => {
  if (state.time === limit()) {
    if (recording) seek(0);
    else restart(state.config, false);
  }
  playback(!playing);
};
$('reset').onclick = () => (recording ? seek(0) : restart(state.config, false));
$('policy').innerHTML = Object.entries(Sim.policies)
  .map(([k, v]) => `<option value="${k}">${v}</option>`)
  .join('');
$('policy').onchange = (e) => {
  // Compare a counterfactual at exactly the same timestamp and robot selection.
  const { config, time } = state,
    resume = playing;
  const robot = selected;
  restart({ ...config, policy: e.target.value }, false);
  selected = robot;
  seek(time);
  if (state.time === state.end) saveRun();
  playback(resume);
};
$('seeds').onclick = (e) => {
  if (e.target.value) restart({ ...state.config, seed: Number(e.target.value) }, playing);
};

function selectRobot(id) {
  selected = id === selected ? null : id;
  $('log').scrollTop = 0;
  render();
}
$('rows').onclick = $('robots').onpointerdown = (e) => {
  const unit = e.target.closest('[data-id]');
  if (unit) selectRobot(Number(unit.dataset.id));
};
$('clear').onclick = () => selectRobot(null);
$('toggleLog').onclick = () => {
  activity = !activity;
  $('log').scrollTop = 0;
  render();
};
$('map').onpointermove = (e) => {
  const target = e.target.closest('[data-alert], [data-id]');
  const tip = $('tip');
  tip.hidden = !target;
  if (!target) return;
  const a = state.alerts[target.dataset.alert - 1],
    r = state.robots[target.dataset.id - 1];
  tip.textContent = a
    ? `#${a.id} · ${a.type} · ${a.status}`
    : `R${two(r.id)} · ${modes[r.mode]} · ${r.battery}%`;
  const rect = $('map').getBoundingClientRect();
  tip.style.left =
    Math.max(0, Math.min(e.clientX - rect.left + 14, rect.width - tip.offsetWidth - 5)) + 'px';
  tip.style.top = Math.max(0, e.clientY - rect.top - 39) + 'px';
};
$('map').onpointerleave = () => ($('tip').hidden = true);
$('expand').onclick = () => {
  const focus = document.body.classList.toggle('focus');
  $('expand').innerHTML = icon(focus ? 'shrink' : 'expand');
  $('expand').title = focus ? 'Restore layout' : 'Expand map';
  $('expand').setAttribute('aria-label', $('expand').title);
};
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') {
    if (document.body.classList.contains('focus')) $('expand').click();
    else selectRobot(null);
  }
  if (e.code === 'Space' && e.target === document.body) {
    e.preventDefault();
    $('play').click();
  }
});

const fields = [
  ['fleet', 'Robots', 1, 8, 1, ''],
  ['rate', 'Alert rate', 0, 24, 1, ' / min'],
  ['falseRate', 'False alarms', 0, 100, 5, '%'],
  ['drain', 'Travel cost', 0.5, 3, 0.5, '% per cell'],
  ['reserve', 'Return reserve', 0, 30, 5, '%'],
  ['duration', 'Run length', 1, 15, 1, ' min']
];
function showFields(c) {
  $('fields').innerHTML = '';
  for (const [key, label, min, max, step, unit] of fields) {
    const div = document.createElement('div');
    div.className = 'field';
    div.innerHTML = `<label for="${key}">${label}<output></output></label>
      <input id="${key}" type="range" min="${min}" max="${max}" step="${step}" value="${c[key]}">`;
    $('fields').append(div);
    $(key).oninput = () => {
      div.querySelector('output').textContent = $(key).value + unit;
      setRange($(key));
    };
    $(key).oninput();
  }
}
function modal(id) {
  const dialog = $(id),
    resume = playing;
  playback(false);
  dialog.onclose = () => {
    if (!document.querySelector('dialog[open]')) playback(resume);
  };
  dialog.scrollTop = 0;
  dialog.showModal();
}
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
$('about').onclick = () => modal('notes');
$('settings').onclick = () => {
  showFields(state.config);
  modal('parameters');
};
$('defaults').onclick = () => showFields(Sim.defaults);
$('params').onsubmit = (e) => {
  e.preventDefault();
  const config = { ...state.config };
  for (const [key] of fields) config[key] = Number($(key).value);
  $('parameters').onclose = null;
  $('parameters').close();
  restart(config);
};

function compareTraces(runs, id = 1) {
  modal('investigate');
  Reports.across(runs, id);
}
// History passes completed traces directly to compareTraces. Only live
// comparisons can generate a workload or launch a new simulation.
function bindComparisons() {
  function scenarioFor(seed) {
    return seed === state.config.seed ? state.scenario : Sim.scenario({ ...state.config, seed });
  }
  function compareAlert(seed, id = 1) {
    const input = scenarioFor(seed);
    const runs = Object.keys(Sim.policies).map((policy) => {
      const sample = Sim.fromScenario(input, policy);
      return Sim.seek(sample, sample.end);
    });
    compareTraces(runs, id);
  }
  function inspectAlert(id) {
    modal('inspection');
    $('crossAlert').hidden = Boolean(recording);
    Reports.alerts(state, id, Sim.policyChanged(recording));
  }
  $('crossAlert').onclick = () => compareAlert(state.config.seed, Number($('alertChoice').value));
  $('inspectAlerts').onclick = () =>
    inspectAlert(state.robots.find((r) => r.id === selected)?.task ?? state.alerts.at(-1).id);
  $('alerts').onpointerdown =
    $('detail').onclick =
    $('log').onclick =
      (event) => {
        const mark = event.target.closest('[data-alert]');
        if (mark) inspectAlert(Number(mark.dataset.alert));
      };

  function openScenario(input, policy) {
    for (const id of ['experiment', 'comparison']) {
      if (!$(id).open) continue;
      $(id).onclose = null;
      $(id).close();
    }
    if (document.body.classList.contains('focus')) $('expand').click();
    state = Sim.fromScenario(input, policy);
    configure(false);
  }
  function openFailure(failure) {
    openScenario(scenarioFor(failure.seed), 'nearest');
    seek(failure.start);
    selectRobot(failure.robot);
  }
  $('compare').onclick = () => {
    modal('comparison');
    const { config } = state;
    const seeds = Sim.seeds.includes(config.seed) ? Sim.seeds : [...Sim.seeds, config.seed];
    const order = Sim.standardPolicies.includes(config.policy)
      ? Sim.standardPolicies
      : Object.keys(Sim.policies);
    Reports.benchmark(config, Sim.compare(config, seeds, order), openFailure, compareAlert);
  };
  const openExperiment = ExperimentView.attach(fields, openScenario);
  $('batchOpen').onclick = () => {
    modal('experiment');
    openExperiment(state.config);
  };
}
bindComparisons();

async function saveRun() {
  const run = state;
  if (recording || completed.has(run)) return;
  if (run.time === run.end) {
    completed.add(run);
    $('save').disabled = true;
  }
  $('notice').textContent = 'Saving…';
  const item = await RunStore.save(run);
  if (run !== state) return;
  $('notice').textContent = RunStore.persistent ? 'Saved at ' + clock(item.time) : 'Saved in this tab only';
}
$('save').onclick = saveRun;

function openReplay(item) {
  const snapshot = Sim.replay(item);
  live ??= {
    state,
    selected,
    activity,
    fraction,
    speed: $('speed').value,
    notice: $('notice').textContent
  };
  recording = item;
  state = snapshot;
  $('archive').onclose = null;
  $('archive').close();
  $('recordLabel').textContent =
    `Recorded ${item.time === item.end ? 'run' : 'checkpoint'} · ${item.id.slice(0, 6)} · ${Sim.policies[item.config.policy]} v${item.policyVersion} · Seed ${item.config.seed}`;
  configure(false);
}
$('exitReplay').onclick = () => {
  recording = null;
  state = live.state;
  $('speed').value = live.speed;
  configure(false);
  ({ selected, activity, fraction } = live);
  $('notice').textContent = live.notice;
  live = null;
  render();
};

// Ignore asynchronous reads from an archive that has been closed or reopened.
let archiveVersion = 0;
$('runs').onclick = async () => {
  const version = ++archiveVersion;
  const current = () => $('archive').open && version === archiveVersion;
  modal('archive');
  $('saved').textContent = 'Loading…';
  $('compareSaved').disabled = true;
  const records = await RunStore.list();
  if (!current()) return;
  $('storageNote').textContent = RunStore.persistent
    ? 'Completed runs save automatically in this browser. The latest 50 runs and checkpoints appear here.'
    : 'Storage unavailable. New saves last only while this tab stays open.';
  $('saved').textContent = records.length ? '' : 'No runs saved yet.';
  const checked = () => [...$('saved').querySelectorAll('input:checked')];
  $('saved').onchange = () => {
    const count = checked().length;
    $('compareSaved').disabled = count !== 2;
    for (const box of $('saved').querySelectorAll('input:not(:checked)')) box.disabled = count === 2;
  };
  async function load(ids, display) {
    const items = await Promise.all(ids.map((id) => RunStore.load(id)));
    if (!current()) return;
    if (items.includes(null)) {
      $('storageNote').textContent =
        'Recording unavailable or incompatible. Its summary is still available.';
      return;
    }
    display(items);
  }
  $('compareSaved').onclick = () =>
    load(
      checked().map((box) => box.value),
      (items) => {
        Reports.saved(items, compareTraces);
        modal('comparison');
      }
    );
  for (const item of records) {
    const row = document.createElement('div');
    const c = item.config,
      m = item.metrics;
    const compatible = RunStore.compatible(item);
    const name = Sim.policies[c.policy] + ' v' + item.policyVersion + ' · Seed ' + c.seed;
    row.className = 'saved';
    row.innerHTML = `${compatible && item.time === item.end ? `<input type="checkbox" value="${item.id}" aria-label="Compare ${name}">` : '<span class="spacer"></span>'}
      <div><strong>${name}</strong>
      <small>${new Date(item.createdAt).toLocaleString()} · ${c.fleet} robots · Engine ${item.modelVersion}<br>
      ${m.confirmed} confirmed · ${m.open} open · ${m.stranded} stranded</small></div>
      <time>${clock(item.time)} / ${clock(item.end)}</time>
      <button ${compatible ? '' : 'disabled'}>${compatible ? 'Open' : 'Summary only'}</button>`;
    row.querySelector('button').onclick = () => load([item.id], ([record]) => openReplay(record));
    $('saved').append(row);
  }
};
RunStore.init();
restart(Sim.defaults, !reduced.matches);
requestAnimationFrame(frame);
