# Project conventions

- Keep the interface light and sparse. Use olive and sand for structure, and reserve stronger colors for state.
- Keep the simulator independent of the browser. Use the same seeded workload for policy comparisons.
- Specify goals, constraints, and acceptance checks concisely. Avoid prescribing a reasoning process.
- Run `node --test sim.test.js` after changes. For UI changes, also verify playback, parameter changes, comparison and saved-run replay in a browser.
