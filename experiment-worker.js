/* global importScripts, Experiments */
importScripts('dispatch.js', 'scenario.js', 'metrics.js', 'sim.js', 'experiments.js');
self.onmessage = async ({ data }) => {
  try {
    const results = await Experiments.compute(data, (progress) => self.postMessage({ progress }));
    self.postMessage({ json: JSON.stringify(results) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
