# Contributing

Small, focused changes are easiest to review. For anything larger, open an issue first.

## Set up and check

You need Node.js 22.18 or newer, and Chrome for the browser tests. Port 4173 must be free.

```cmd
npm ci
npm run check
```

| Command | What it does |
| --- | --- |
| `npm run check` | Builds, then runs everything below |
| `npm run contracts` | Checks that the 8 shared contract files are unchanged |
| `npm run notices -- --check` | Checks the library notices. After changing a dependency, run `npm run notices` |
| `npm run typecheck` | Type-checks the core without browser types, then everything |
| `npm run lint` | Lints; also bans React, clocks and `Math.random` in the core |
| `npm test` | Unit tests |
| `npm run test:oracle` | Compares simulations with queueing theory (M/M/1) |
| `npm run test:browser` | Builds, then tests the page in Chrome |

`npm run check -- --edge` adds Edge. `npm run check -- --all-browsers` also needs Firefox and
`npx playwright install firefox webkit`.

In browser tests, pass file contents with `upload()`, not a path. On Windows, Playwright's WebKit often cannot read files whose modification time is a whole second,
which is every file from a ZIP.

## Rules

- **Do not edit `contracts/`.** [InfraForge](https://github.com/duc256/infraforge) uses the same files.
- **Do not change the numbers in `models/`.** A different model is a new profile with a new ID.
- **A change to the engine changes results.** Say so in the pull request, raise `ENGINE_VERSION`, and record the expected results again with
  `node scripts/record-predictions.ts`.
- **Every measured report in the tests must be synthetic and say so.** Do not add real measurements.
- Label predictions and measurements, and do not claim accuracy that was not measured.
- `src/domain/generated/validators.js` is generated. After changing a schema, run `npm run generate`.

## Where things are

| Folder | Contents |
| --- | --- |
| `contracts/` | Experiment and report formats shared with InfraForge |
| `models/` | Model profiles and their schema |
| `examples/` | Experiments, and a synthetic report under `import/` |
| `src/domain/` | Types, strict JSON, validation, random streams, comparison rules |
| `src/engine/` | The simulation. No browser or React code |
| `src/worker/` | Runs the engine in the background, with cancel and timeout |
| `src/workspace/` | Scenarios, undo, files, replay |
| `src/app/` | The page |
| `src/edition/` | What this edition supplies: the calibrated profile, known measurements (none), the sample |
| `tests/` | Unit, analytical and browser tests |

By contributing, you agree that your contribution is available under the [MIT license](LICENSE).
