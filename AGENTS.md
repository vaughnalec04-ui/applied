# Project conventions

- Keep the interface light and sparse. Use olive and sand for structure, and reserve stronger colors for state.
- Keep the simulator independent of the browser. Use the same seeded workload for policy comparisons.
- Specify goals, constraints, and acceptance checks concisely. Avoid prescribing a reasoning process.
- Run `node --test` after changes. For UI changes, run both Chromium suites from the README against a local server and inspect the laptop layout.
