/* global Experiments, Sim, RunStore, Statistics */
// Own the batch form, outstanding work and saved reports. Opening a selected
// seed is the only operation that can change the simulator.
const ExperimentView = (() => {
  const $ = (id) => document.getElementById(id);
  const measures = [
    ['confirmed', 'Verified incidents'],
    ['coverage', 'Genuine coverage', '%'],
    ['weightedCoverage', 'Severity-weighted coverage', '%'],
    ['verifiedSevere', 'Severity 3 verified'],
    ['severeCoverage', 'Severity 3 coverage', '%'],
    ['mean', 'Mean verification', 's'],
    ['median', 'Median verification', 's'],
    ['p95', 'P95 verification', 's'],
    ['energy', 'Energy used', ' pts'],
    ['energyPerConfirmed', 'Energy / verified', ' pts'],
    ['stranded', 'Robots stranded'],
    ['anyStranded', 'Scenarios with stranding', '%'],
    ['utilization', 'Mission utilization', '%'],
    ['open', 'Open alerts']
  ];
  const rounded = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
  const fmt = (v, unit = '') => (Number.isFinite(v) ? rounded.format(v) + unit : '—');
  const signed = (v) => (v > 0 ? '+' + fmt(v) : fmt(v));
  function table(columns, rows) {
    $('batchTable').scrollTop = 0;
    $('batchTable').innerHTML =
      `<table><thead><tr>${columns.map((c) => '<th>' + c + '</th>').join('')}</tr></thead>
    <tbody>${rows.map(([name, ...values]) => `<tr><th scope="row">${name}</th>${values.map((v) => '<td>' + v + '</td>').join('')}</tr>`).join('')}</tbody></table>`;
  }
  function aggregate(batch, means) {
    const { policies, results, seeds } = batch;
    const rows = measures.map(([key, name, unit]) => [
      name,
      ...policies.map((policy) => {
        const result = results[policy];
        const m = result.total;
        if (means) {
          const s = Statistics.summary(result, key);
          const count = s.n === seeds.length ? '' : ` <small>n=${s.n}</small>`;
          return fmt(s.mean, unit) + '<small class=spread> ± ' + fmt(s.sd) + '</small>' + count;
        }
        if (key === 'anyStranded') {
          const stranded = result.runs.filter((r) => r.metrics.stranded > 0).length;
          return (
            fmt((100 * stranded) / seeds.length, '%') + ` <small>(${stranded}/${seeds.length})</small>`
          );
        }
        if (key === 'confirmed') return fmt(m.confirmed) + ' / ' + fmt(m.real);
        if (key === 'verifiedSevere') return fmt(m.verifiedSevere) + ' / ' + fmt(m.severe);
        return fmt(Statistics.value(m, key), unit);
      })
    ]);
    table([means ? 'Mean ± sample SD' : 'Pooled results', ...policies.map((id) => Sim.policies[id])], rows);
    $('method').textContent = means
      ? 'Each seed has equal weight. The second number is the sample standard deviation in the same units. Undefined values are excluded. A dash means insufficient data.'
      : 'Counts and energy are totals. Rates use pooled denominators. Verification times pool genuine confirmations only. Open includes work in progress. Stranding frequency counts seeds with at least one stranded robot.';
  }
  function latency(batch) {
    const totals = batch.policies.map((id) => batch.results[id].total);
    const cutoffs = [15, 30, 60, 90, 120, 180, 300].filter((t) => t < batch.config.duration * 60);
    const rows = cutoffs.map((seconds) => [
      'Within ' + seconds + 's',
      ...totals.map((m) => {
        const pct = Statistics.verifiedBy(m, seconds);
        if (pct === null) return '—';
        return `<span class="cdf" style="--share:${pct}%">${fmt(pct, '%')}</span>`;
      })
    ]);
    rows.push(
      ['Confirmed', ...totals.map((m) => fmt(m.confirmed))],
      ['Genuine unresolved', ...totals.map((m) => fmt(m.unresolvedReal))]
    );
    table(['Elapsed since report', ...batch.policies.map((id) => Sim.policies[id])], rows);
    $('method').textContent =
      'Cumulative share of genuine confirmations across all seeds. Each row includes earlier times. Unresolved incidents have no completion time and are counted separately.';
  }
  function paired(batch, key, base) {
    const unit = measures.find((m) => m[0] === key)[2];
    const rows = batch.policies
      .filter((id) => id !== base)
      .map((id) => {
        const s = Statistics.paired(batch.results[id], batch.results[base], key);
        return [
          Sim.policies[id],
          s.n,
          s.wins,
          s.ties,
          s.losses,
          signed(s.mean),
          fmt(s.sd),
          s.low === null ? '—' : fmt(s.low) + ' to ' + fmt(s.high)
        ];
      });
    table(['Strategy', 'Pairs', 'Wins', 'Ties', 'Losses', 'Mean Δ', 'SD', '95% interval'], rows);
    const lower = Statistics.lowerWins(key);
    $('method').textContent =
      `Each difference is strategy minus baseline${unit === '%' ? ' in percentage points' : ''}. ${lower ? 'Lower' : 'Higher'} wins. Undefined pairs are excluded. Approximate intervals assume independent seeds and require 30 pairs, 10 non-ties and positive variance. Treat consecutive and handpicked seeds descriptively.`;
  }
  function explore(batch, key, base) {
    const enabled = Experiments.current(batch);
    const unit = measures.find((m) => m[0] === key)[2];
    const { seeds, policies, results } = batch;
    const prefix = $('seedFilter').value.trim();
    const rows = seeds
      .map((seed, i) => {
        const values = policies.map((id) => Statistics.value(results[id].runs[i].metrics, key));
        const ref = values[policies.indexOf(base)];
        const gaps = values.filter(Number.isFinite).map((v) => Math.abs(v - ref));
        const gap = Number.isFinite(ref) && gaps.length ? Math.max(...gaps) : null;
        const cells = values.map((v, j) =>
          enabled
            ? `<button data-index="${i}" data-policy="${policies[j]}" aria-label="Open seed ${seed} with ${Sim.policies[policies[j]]}">${fmt(v, unit)}</button>`
            : fmt(v, unit)
        );
        return { gap, row: [seed, ...cells, fmt(gap, unit === '%' ? ' pp' : unit)] };
      })
      .filter(({ row }) => String(row[0]).startsWith(prefix));
    if ($('seedOrder').value === 'delta') rows.sort((a, b) => (b.gap ?? -1) - (a.gap ?? -1));
    table(
      ['Seed', ...policies.map((id) => Sim.policies[id]), 'Max |Δ|'],
      rows.map((r) => r.row)
    );
    $('method').textContent = !rows.length
      ? 'No matching seeds.'
      : (enabled
          ? 'Select a value to open that strategy and seed at 00:00 in the simulator. '
          : 'Stored values only. A model or policy revision has changed. ') +
        'Max |Δ| is the largest absolute difference from the selected baseline.';
  }

  function attach(fields, openScenario) {
    const dialog = $('experiment');
    let work = null,
      batch = null,
      tab = 'pool',
      request = 0;
    const policyBoxes = () =>
      [...$('policyChoices').querySelectorAll('input:checked')].map((el) => el.value);
    const policyOptions = (ids) => ids.map((id) => new Option(Sim.policies[id], id));
    function stage(id) {
      for (const name of ['batchSetup', 'batchProgress', 'batchReport']) $(name).hidden = name !== id;
      $('pastBatches').disabled = id === 'batchProgress' || $('pastBatches').options.length < 2;
      $('batchError').hidden = true;
      dialog.scrollTop = 0;
    }
    function message(msg) {
      $('batchError').textContent = msg;
      $('batchError').hidden = false;
    }
    function inputs() {
      const list = $('seedMode').value === 'list';
      return Experiments.seeds(
        list
          ? { list: $('seedList').value }
          : {
              first: $('firstSeed').valueAsNumber,
              dispersed: $('seedMode').value === 'dispersed',
              count: $('seedCount').valueAsNumber
            }
      );
    }
    function sync() {
      const list = $('seedMode').value === 'list';
      $('rangeInputs').hidden = list;
      $('firstLabel').textContent = $('seedMode').value === 'dispersed' ? 'Starting key' : 'Starting seed';
      $('seedHelp').textContent = list
        ? 'One unique 32-bit seed per scenario.'
        : 'Consecutive seeds can share early alert patterns. Use dispersed seeds to check sensitivity.';
      $('firstSeed').disabled = $('seedCount').disabled = list;
      $('listInput').hidden = !list;
      const ids = policyBoxes(),
        baseline = $('baseline').value;
      $('baseline').replaceChildren(...policyOptions(ids));
      if (ids.includes(baseline)) $('baseline').value = baseline;
      $('batchError').hidden = true;
      const n = list
        ? $('seedList')
            .value.trim()
            .split(/[\s,]+/)
            .filter(Boolean).length
        : $('seedCount').valueAsNumber;
      $('planSize').textContent =
        `${n || 0} scenarios × ${ids.length} strategies · ${(n || 0) * ids.length} runs`;
    }
    function setup(config, prior) {
      stage('batchSetup');
      const seeds = prior?.seeds;
      $('seedMode').value = prior?.seedMode ?? 'range';
      $('seedCount').max = Experiments.maxSeeds;
      $('firstSeed').value = prior?.first ?? seeds?.[0] ?? 101;
      $('seedCount').value = seeds?.length ?? 100;
      $('seedList').value = seeds?.join(', ') ?? '';
      $('batchFields').innerHTML = fields
        .map(
          ([key, label, min, max, step, unit]) =>
            `<label>${label} <span>${unit.trim()}</span><input id="batch-${key}" type="number" required min="${min}" max="${max}" step="${step}" value="${config[key]}"></label>`
        )
        .join('');
      const ids = prior?.policies ?? Sim.standardPolicies;
      const descriptions = {
        nearest: 'Distance',
        battery: 'Distance + reserve',
        priority: 'Priority · greedy',
        priorityAuction: 'Priority · bidding',
        marginCentral: 'Margin · greedy',
        auction: 'Margin · bidding'
      };
      $('policyChoices').innerHTML = Object.keys(descriptions)
        .map(
          (id) =>
            `<label><input type="checkbox" value="${id}" ${ids.includes(id) ? 'checked' : ''}>${Sim.policies[id]}<span>${descriptions[id]}</span></label>`
        )
        .join('');
      sync();
      $('baseline').value = prior?.baseline ?? 'battery';
    }
    function showTab(value) {
      tab = value;
      const inspect = value === 'inspect',
        pairedView = value === 'pairs';
      for (const b of $('batchTabs').children) b.setAttribute('aria-pressed', value === b.value);
      $('metricLabel').hidden = $('pairLabel').hidden = !(inspect || pairedView);
      $('filterLabel').hidden = $('orderLabel').hidden = !inspect;
      const key = $('pairMetric').value,
        base = $('pairBase').value;
      if (inspect) explore(batch, key, base);
      else if (pairedView) paired(batch, key, base);
      else if (value === 'latency') latency(batch);
      else aggregate(batch, value === 'means');
    }
    async function recent() {
      const version = request;
      const items = await RunStore.experiments();
      if (version !== request || !dialog.open) return;
      $('pastBatches').replaceChildren(
        new Option('Saved experiments', ''),
        ...items.map(
          (item) => new Option(new Date(item.createdAt).toLocaleString() + ' · ' + item.title, item.id)
        )
      );
      $('pastBatches').disabled = !items.length;
    }
    function present(item) {
      batch = item;
      stage('batchReport');
      const c = batch.config;
      const where = RunStore.persistent ? 'Saved locally' : 'Tab only';
      $('batchContext').textContent = `${batch.title} · ${fmt(batch.elapsedMs)} ms · ${where}`;
      const meta = document.createElement('small');
      meta.textContent = `${c.fleet} robots · ${c.duration} min · ${c.rate} alerts/min · ${c.falseRate}% false · ${c.drain} pts/cell · ${c.reserve}% reserve · Model ${batch.modelVersion}`;
      $('batchContext').append(meta);
      const current = Experiments.current(batch);
      if (!current) {
        const note = document.createElement('small');
        note.className = 'warning';
        const revisions = batch.policies.map((id) => (Sim.policies[id] ?? id) + ' v' + batch.versions[id]);
        note.textContent =
          'Archived results. Versions have changed. Recorded policies include ' +
          revisions.join(', ') +
          '.';
        $('batchContext').append(note);
      }
      $('editBatch').textContent = current ? 'Edit setup' : 'Set up new run';
      $('seedFilter').value = '';
      $('pairBase').replaceChildren(...policyOptions(batch.policies));
      $('pairBase').value = batch.baseline;
      $('batchTabs').querySelector('[value="pairs"]').disabled = batch.policies.length < 2;
      showTab('pool');
      recent();
    }

    $('pairMetric').replaceChildren(...measures.map(([key, name]) => new Option(name, key)));
    $('pairMetric').value = 'verifiedSevere';
    $('batchSetup').oninput = (e) => {
      if (e.target.id !== 'baseline') sync();
    };
    $('batchSetup').onsubmit = async (event) => {
      event.preventDefault();
      const config = Object.fromEntries(fields.map(([key]) => [key, $('batch-' + key).valueAsNumber]));
      const controller = new AbortController();
      let spec;
      try {
        spec = Experiments.plan(config, inputs(), policyBoxes(), $('baseline').value);
      } catch (error) {
        message(error.message);
        return;
      }
      const version = ++request;
      try {
        spec.seedMode = $('seedMode').value;
        if (spec.seedMode !== 'list') spec.first = $('firstSeed').valueAsNumber;
        work = controller;
        stage('batchProgress');
        $('progress').max = spec.seeds.length;
        const progress = (n) => {
          $('progress').value = n;
          $('progressLabel').textContent = `Completed ${n} of ${spec.seeds.length} scenarios`;
        };
        progress(0);
        const start = performance.now();
        const json = await Experiments.runToJSON(spec, progress, controller.signal);
        if (version !== request) return;
        $('cancelBatch').disabled = true;
        const item = await RunStore.saveExperiment(
          {
            ...spec,
            elapsedMs: performance.now() - start
          },
          json
        );
        if (version === request) present(item);
      } catch (error) {
        if (version !== request) return;
        stage('batchSetup');
        message(error.message);
      } finally {
        if (version === request) {
          work = null;
          $('cancelBatch').disabled = false;
        }
      }
    };
    function stop() {
      request++;
      work?.abort();
      work = null;
      $('cancelBatch').disabled = false;
    }
    dialog.addEventListener('close', stop);
    $('cancelBatch').onclick = () => {
      stop();
      stage('batchSetup');
    };
    $('pastBatches').onchange = async (e) => {
      const id = e.target.value;
      if (!id) return;
      const version = ++request;
      const item = await RunStore.loadExperiment(id);
      if (version !== request) return;
      if (item?.format === Experiments.format) present(item);
      else message('This experiment is unavailable or its format is unsupported.');
    };
    $('editBatch').onclick = () => {
      setup(batch.config, { ...batch, baseline: $('pairBase').value });
    };
    $('batchTabs').onclick = (e) => {
      if (e.target.value) showTab(e.target.value);
    };
    $('seedFilter').oninput = () => showTab(tab);
    $('pairMetric').onchange = $('pairBase').onchange = $('seedOrder').onchange = () => showTab(tab);
    $('saveJson').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(batch)], { type: 'application/json' }));
      a.download = 'dispatch-' + batch.id + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    $('batchTable').onclick = (e) => {
      const b = e.target.closest('[data-policy]');
      if (!b || !Experiments.current(batch)) return;
      const { index, policy } = b.dataset;
      const input = Sim.scenario({ ...batch.config, seed: batch.seeds[index] });
      if (input.id !== batch.results[policy].runs[index].scenarioId)
        return message('Scenario inputs no longer match this experiment.');
      openScenario(input, policy);
    };
    return (config) => {
      stop();
      setup(config);
      recent();
    };
  }
  return { attach };
})();
