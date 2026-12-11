/* global Sim, RunStore, Floor, View */
const $ = (id) => document.getElementById(id);
const { clock, two, icon, modes, setRange } = View;
let state;
let activity = false;
let selected = null,
  playing = false,
  fraction = 0,
  previous = 0;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function render() {
  View.render(state, selected, activity, playing, reduced.matches ? 0 : fraction);
}

function playback(run) {
  const done = state.time === state.end;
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
    while (fraction >= 1 && state.time < state.end) {
      Sim.step(state);
      fraction--;
    }
    if (state.time === state.end) {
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
  activity = false;
  $('notice').textContent = '';
  $('context').textContent = [
    config.fleet + (config.fleet === 1 ? ' robot' : ' robots'),
    config.rate + ' alerts/min',
    config.falseRate + '% false alarms',
    config.policy === 'nearest' ? 'No return check' : config.reserve + '% reserve'
  ].join('  ·  ');
  fraction = 0;
  selected = null;
  $('log').scrollTop = 0;
  $('total').textContent = clock(state.end);
  $('seek').max = state.end;
  $('policy').value = state.config.policy;
  for (const b of $('seeds').children)
    b.setAttribute('aria-pressed', Number(b.value) === state.config.seed);
  playback(run);
  render();
}

function seek(target) {
  state = Sim.seek(state, target);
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
  if (state.time === state.end) restart(state.config);
  else playback(!playing);
};
$('reset').onclick = () => restart(state.config, false);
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
$('seeds').innerHTML = Sim.seeds.map((n) => `<button value="${n}">${n}</button>`).join('');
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
  dialog.onclose = () => playback(resume);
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

function compare(all) {
  const seeds = all ? Sim.seeds : [state.config.seed];
  $('scope').innerHTML =
    `<button aria-pressed="${!all}">Seed ${state.config.seed}</button><button aria-pressed="${all}">All 3 seeds</button>`;
  $('scope').firstChild.onclick = () => compare(false);
  $('scope').lastChild.onclick = () => compare(true);
  let failure;
  const rows = Object.entries(Sim.policies).map(([policy, name]) => {
    const t = Sim.evaluate({ ...state.config, policy }, seeds);
    if (!all && policy === 'nearest') failure = t.firstFailure;
    const mean = t.mean === null ? '—' : Math.round(t.mean) + 's';
    return `<tr><td>${name}</td><td><strong>${t.confirmed} / ${t.real}</strong></td><td>${t.falseAlarms}</td>
      <td>${t.open}</td><td class="${t.stranded ? 'danger' : ''}">${t.stranded}</td>
      <td>${mean}</td><td>${t.energy.toLocaleString('en-US')}</td></tr>`;
  });
  $('failure').hidden = !failure;
  if (failure) {
    $('failure').innerHTML = `<span>Nearest stranded R${two(failure.robot)} at ${clock(failure.end)}.</span>
      <button>View assignment at ${clock(failure.start)}</button>`;
    $('failure').querySelector('button').onclick = () => {
      $('comparison').onclose = null;
      $('comparison').close();
      if (document.body.classList.contains('focus')) $('expand').click();
      restart({ ...state.config, policy: 'nearest' }, false);
      seek(failure.start);
      selectRobot(failure.robot);
    };
  }
  $('results').innerHTML =
    `<p>${seeds.length} run${all ? 's' : ''} per policy · ${state.config.fleet} robots per run · ${state.config.duration} min each</p>
    <table><thead><tr><th>Policy</th><th>Confirmed / real</th><th>False</th><th>Open</th><th>Stranded</th><th>Mean time</th><th>Energy</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table>`;
}
$('compare').onclick = () => {
  modal('comparison');
  compare(false);
};
// Store a compact experiment record on completion or at a manual checkpoint.
async function saveRun() {
  const run = state;
  const item = await RunStore.save(run);
  if (run !== state) return;
  $('notice').textContent = RunStore.persistent ? 'Saved at ' + clock(item.time) : 'Saved in this tab only';
}
$('save').onclick = saveRun;
$('runs').onclick = async () => {
  modal('archive');
  $('saved').textContent = 'Loading…';
  const records = await RunStore.list();
  $('storageNote').textContent = RunStore.persistent
    ? 'Completed runs save automatically in this browser. Save a checkpoint at any time. Showing the latest 50.'
    : 'Browser storage is unavailable. Runs are kept only while this tab stays open.';
  $('saved').textContent = records.length ? '' : 'No runs saved yet.';
  for (const item of records) {
    const row = document.createElement('div'),
      c = item.config,
      m = item.metrics;
    const current = RunStore.compatible(item);
    row.className = 'saved';
    row.innerHTML = `<div><strong>${Sim.policies[c.policy]} v${item.policyVersion} · Seed ${c.seed}</strong>
      <small>${new Date(item.createdAt).toLocaleString()} · ${c.fleet} robots<br>
      ${m.confirmed} confirmed · ${m.open} open · ${m.stranded} stranded</small></div>
      <time>${clock(item.time)} / ${clock(item.end)}</time>
      <button ${current ? '' : 'disabled'}>${current ? 'Open' : 'Older version'}</button>`;
    row.querySelector('button').onclick = () => {
      $('archive').onclose = null;
      $('archive').close();
      restart(c, false);
      seek(item.time);
      $('notice').textContent = 'Restored at ' + clock(item.time);
    };
    $('saved').append(row);
  }
};
RunStore.init();
restart(Sim.defaults, !reduced.matches);
requestAnimationFrame(frame);
