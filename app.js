const $ = (id) => document.getElementById(id);
const two = (n) => String(n).padStart(2, '0');
const clock = (t) => two(Math.floor(t / 60)) + ':' + two(t % 60);
const icons = {
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2',
  save: 'M5 3h14v18l-7-5-7 5z',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 11v5M12 7v.3',
  chart: 'M3 19h18M6 15V9M12 15V4M18 15v-3',
  sliders: 'M3 7h9m4 0h5M3 17h4m4 0h10M12 4v6M8 14v6',
  reset: 'M3 4v6h6M3.4 10a9 9 0 1 1 1.4 8',
  pause: 'M7 5h3v14H7zM15 5h3v14h-3z',
  play: 'M6 4l13 8-13 8z',
  step: 'M5 5l10 7-10 7zM19 5v14',
  bolt: 'M13 2L4 14h7l-1 8 10-13h-8z',
  expand: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  shrink: 'M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4',
  close: 'M6 6l12 12M6 18L18 6',
  confirmed: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M7.5 12l3 3 6-6',
  falseAlarms: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M5 19L19 5',
  open: 'M12 2L2 20h20zM12 9v4M12 16v.3',
  stranded: 'M8 2h8l6 6v8l-6 6H8l-6-6V8zM8 12h8',
  energy: 'M4 6h15v12H4zM22 10v4M8 10v4M12 10v4'
};
function icon(name) {
  const solid = ['pause', 'play', 'bolt'].includes(name);
  return `<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="${solid ? 'currentColor' : 'none'}"><path d="${icons[name]}"/></svg>`;
}
document.querySelectorAll('[data-icon]').forEach((i) => (i.outerHTML = icon(i.dataset.icon)));

const modes = {
  idle: 'Idle',
  travel: 'En route',
  inspect: 'Inspecting',
  return: 'To charger',
  charge: 'Charging',
  stranded: 'Stranded'
};
const stats = [
  ['confirmed', 'Confirmed', 'var(--lime)'],
  ['falseAlarms', 'False alarms', 'var(--muted)'],
  ['open', 'Open alerts', 'var(--gold)'],
  ['stranded', 'Stranded', 'var(--red)'],
  ['energy', 'Energy used', 'var(--mint)']
];
let state;
let activity = false;
let selected = null,
  playing = false,
  fraction = 0,
  previous = 0;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function renderFleet() {
  const robots = state.robots;
  const active = robots.filter((r) => r.task !== null).length;
  $('count').textContent = active + ' / ' + robots.length + ' assigned';
  if ($('rows').children.length !== robots.length) {
    $('rows').innerHTML = robots.map((r) => `<button class="robot" data-id="${r.id}"></button>`).join('');
  }
  for (const r of robots) {
    const row = $('rows').children[r.id - 1];
    const color = r.battery <= 25 ? 'var(--red)' : r.battery < 45 ? 'var(--gold)' : 'var(--lime)';
    const bars = Array.from(
      { length: 5 },
      (_, i) => `<i class="${r.battery > i * 20 ? 'filled' : ''}"></i>`
    ).join('');
    row.setAttribute('aria-pressed', selected === r.id);
    row.innerHTML = `<strong>R${two(r.id)}</strong>
      <span>${modes[r.mode]}${r.task ? '<em>#' + r.task + '</em>' : ''}</span>
      <small><b class="meter" style="--level:${color}">${bars}</b>${Math.floor(r.battery)}%</small>`;
  }
}

function describe(r) {
  if (state.time === state.end && r.mode !== 'stranded')
    return 'Run complete. This is the final robot state.';
  const job = state.alerts[r.task - 1];
  if (job) {
    const trip = r.trip;
    const budget =
      trip.remaining < 0
        ? 'Short by ' + -trip.remaining + ' points'
        : trip.remaining + '% projected at dock';
    return `<strong>${job.type} #${job.id} · ${r.path.length + r.left}s to finish</strong>
      ${
        trip.bid === undefined
          ? 'Severity ' + job.severity + '/3 · ' + job.confidence + '% sensor score'
          : 'Bid ' + trip.bid.toFixed(2) + ' · ' + trip.competingBids + ' competing · round ' + trip.round
      }<br>
      ${trip.steps} out + ${trip.back} back · ${trip.cost} pts incl. scan<br>
      <span class="${trip.feasible ? '' : 'warning'}">${budget}</span> · ${state.config.reserve}% reserve`;
  }
  if (r.mode === 'charge') return Math.ceil((100 - r.battery) / Sim.chargeRate) + 's to full charge.';
  if (r.mode === 'return') {
    const left = r.battery - r.path.length * state.config.drain;
    return (
      r.path.length +
      ' cells to the charger · ' +
      (left >= 0
        ? left + '% projected on arrival'
        : '<span class="warning">short by ' + -left + ' points</span>')
    );
  }
  if (r.mode === 'stranded')
    return 'Insufficient energy for the next action. Unfinished work goes back in the queue.';
  return state.alerts.some((a) => a.status === 'waiting')
    ? 'No waiting trip fits this robot’s charge budget.'
    : 'Available for the next alert.';
}

function renderLog() {
  const robot = state.robots.find((r) => r.id === selected);
  $('logTitle').textContent = robot
    ? 'R' + two(robot.id) + ' · ' + modes[robot.mode]
    : activity
      ? 'Activity'
      : 'Run summary';
  $('toggleLog').hidden = Boolean(robot);
  $('toggleLog').textContent = activity ? 'Summary' : 'Activity';
  $('stats').hidden = Boolean(robot) || activity;
  $('log').hidden = !$('stats').hidden;
  $('detail').hidden = $('clear').hidden = !robot;
  if ($('log').hidden) return;
  if (robot) $('detail').innerHTML = describe(robot);
  const events = robot ? state.log.filter((e) => e.id === selected) : state.log;
  const log = $('log');
  if (playing && log.scrollTop > 0) return;
  log.innerHTML =
    events
      .slice(0, 60)
      .map(
        (e) => `<div class="event ${e.kind}">
    <time>${clock(e.time)}</time><b>R${two(e.id)}</b><span>${e.text}</span></div>`
      )
      .join('') || '<p class="empty">No activity yet.</p>';
}

function setRange(el) {
  el.style.setProperty('--pos', ((el.value - el.min) / (el.max - el.min)) * 100 + '%');
}
function render() {
  const m = Sim.metrics(state);
  $('tip').hidden = true;
  $('stats').innerHTML = stats
    .map(
      ([key, label, color]) => `<div class="stat" style="--accent:${color}">
    <span>${icon(key)}${label}</span><b>${m[key].toLocaleString('en-US')}</b></div>`
    )
    .join('');
  $('clock').textContent = clock(state.time);
  $('seek').value = state.time;
  setRange($('seek'));
  renderFleet();
  renderLog();
  Floor.drawAlerts(state);
  Floor.drawRobots(state, selected);
  Floor.move(state, reduced.matches ? 0 : fraction);
}

function playback(run) {
  const done = state.time === state.end;
  playing = run && !done;
  previous = performance.now();
  $('step').disabled = done;
  $('status').textContent = done ? 'Complete' : playing ? 'Running' : 'Paused';
  $('status').classList.toggle('live', playing);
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
    config.fleet + ' robots',
    config.rate + ' alerts/min',
    config.falseRate + '% false alarms',
    config.reserve + '% reserve'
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
  if (target < state.time) state = Sim.create(state.config);
  while (state.time < target && Sim.step(state)) {}
  fraction = 0;
  $('log').scrollTop = 0;
  playback(false);
  render();
}
$('seek').oninput = (e) => seek(Number(e.target.value));
$('step').onclick = () => seek(state.time + 1);
$('play').onclick = () => (state.time === state.end ? restart(state.config) : playback(!playing));
$('reset').onclick = () => restart(state.config, false);
$('policy').innerHTML = Object.entries(Sim.policies)
  .map(([k, v]) => `<option value="${k}">${v}</option>`)
  .join('');
$('policy').onchange = (e) => {
  // Compare a counterfactual at exactly the same timestamp and robot selection.
  const { config, time } = state,
    resume = playing;
  state = Sim.create({ ...config, policy: e.target.value });
  seek(time);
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
  renderLog();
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
