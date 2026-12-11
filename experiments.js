/* global Sim */
// A batch stores measurements for every seed. Full traces are kept separately
// when a live run is saved. The manifest pins what can be reconstructed.
const Experiments = (() => {
  const engine = typeof module === 'undefined' ? Sim : require('./sim.js');
  // Inline bundles have no sibling script. Use the cooperative path there.
  const scriptURL = typeof document !== 'undefined' && document.currentScript?.src;
  const format = 1;
  const maxSeeds = 250;
  // MurmurHash3's fmix32 permutation disperses adjacent inputs without
  // changing any seed's workload generator or consuming its random stream.
  function disperse(n) {
    n = Math.imul(n ^ (n >>> 16), 0x85ebca6b);
    n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
    return (n ^ (n >>> 16)) >>> 0;
  }
  function seeds({ list, first, count, dispersed = false }) {
    if (list !== undefined) {
      if (!/^\s*\d+(?:(?:\s*,\s*|\s+)\d+)*\s*$/.test(list))
        throw new Error('Enter whole seeds separated by commas or spaces.');
      return validateSeeds(
        list
          .trim()
          .split(/[,\s]+/)
          .map(Number)
      );
    }
    if (!Number.isInteger(count) || count < 1 || count > maxSeeds)
      throw RangeError('Choose 1–' + maxSeeds + ' scenarios.');
    const values = validateSeeds(Array.from({ length: count }, (_, i) => first + i));
    return dispersed ? values.map(disperse) : values;
  }
  function validateSeeds(values) {
    // The workload generator is 32-bit. A wrap or duplicate would silently
    // give one workload extra weight in the paired analysis.
    if (values.length < 1 || values.length > maxSeeds)
      throw RangeError('Choose 1–' + maxSeeds + ' scenarios.');
    if (!values.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff))
      throw RangeError('Seeds must be between 0 and 4,294,967,295.');
    if (new Set(values).size !== values.length) throw RangeError('Each seed must be unique.');
    return values;
  }
  function plan(config, seedList, policies, baseline) {
    const { fleet, rate, falseRate, drain, reserve, duration } = { ...engine.defaults, ...config };
    const inputs = { fleet, rate, falseRate, drain, reserve, duration };
    const ids = [...new Set(policies)];
    const sample = validateSeeds([...seedList]);
    if (!ids.length || !ids.every((id) => Object.hasOwn(engine.policies, id)))
      throw RangeError('Select at least one registered strategy.');
    if (!engine.validConfig({ ...inputs, seed: sample[0], policy: ids[0] }))
      throw RangeError('Invalid simulation parameters.');
    const versions = Object.fromEntries(ids.map((id) => [id, engine.policyVersions[id]]));
    return {
      format,
      modelVersion: engine.modelVersion,
      versions,
      config: inputs,
      seeds: sample,
      policies: ids,
      baseline: ids.includes(baseline) ? baseline : ids[0]
    };
  }
  function current(batch) {
    return (
      batch.format === format &&
      batch.modelVersion === engine.modelVersion &&
      batch.policies.every(
        (id) => Object.hasOwn(engine.policies, id) && batch.versions[id] === engine.policyVersions[id]
      )
    );
  }
  async function compute(spec, progress, signal) {
    if (!current(spec)) throw new Error('Simulation or policy version changed. Reload before running.');
    const steps = engine.comparisonSteps(spec.config, spec.seeds, spec.policies);
    let previous = 0;
    let deadline = performance.now() + 6;
    for (;;) {
      signal?.throwIfAborted();
      const next = steps.next();
      if (next.done) return next.value;
      if (next.value !== previous) {
        previous = next.value;
        progress(previous);
      }
      // Workers are canceled by termination. On file://, yield regularly even
      // halfway through a single expensive policy run.
      if (signal && performance.now() >= deadline) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        deadline = performance.now() + 6;
      }
    }
  }
  // Encode once for both worker transfer and IndexedDB. Cloning hundreds of
  // thousands of latency samples twice can stall the final UI frame.
  function runToJSON(spec, onProgress, signal) {
    const local = () => compute(spec, onProgress, signal).then(JSON.stringify);
    signal.throwIfAborted();
    if (!scriptURL || location.protocol === 'file:' || typeof Worker === 'undefined') return local();
    return new Promise((resolve, reject) => {
      let worker;
      try {
        worker = new Worker(new URL('experiment-worker.js', scriptURL));
      } catch {
        resolve(local());
        return;
      }
      function close() {
        worker.terminate();
        signal.removeEventListener('abort', abort);
      }
      function abort() {
        close();
        reject(signal.reason);
      }
      signal.addEventListener('abort', abort, { once: true });
      worker.onerror = (event) => {
        event.preventDefault();
        close();
        // A restrictive local server can block worker scripts.
        resolve(local());
      };
      worker.onmessage = ({ data }) => {
        if ('progress' in data) return onProgress(data.progress);
        close();
        if (data.error) reject(new Error(data.error));
        else resolve(data.json);
      };
      worker.postMessage(spec);
    });
  }
  return { format, maxSeeds, seeds, plan, current, compute, runToJSON };
})();
if (typeof module !== 'undefined') module.exports = Experiments;
