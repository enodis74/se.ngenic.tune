# Project guide

## Git workflow

- The user manages all operations that modify Git state. Never run commands
  that change the index, commits, refs, branches, tags, stash or Git configuration.
  This includes `git add`, `commit`, `push`, `pull`, `fetch`, `merge`, `rebase`,
  `reset`, `restore`, `stash`, `checkout` and `switch`.
- Always work on the currently checked-out branch. Use only read-only Git
  commands such as `git status`, `git diff`, `git log`, `git show` and
  `git branch --show-current`. Ask the user to perform any required Git change.
- Leave all implementation changes unstaged and uncommitted.

## Structure

- This Homey SDK v3 app uses strict TypeScript with CommonJS entry points.
- `app.ts` manages settings, climate system registration, the separate climate
  and Track rotations and app-level Flow actions.
- `lib/ClimateSystem.ts` shares reads within a climate poll and retains selected
  metadata, raw readings, source timestamps and node status per Tune UUID.
- `lib/polling.ts` defines the operating budgets, calculates the cost of the
  global Track rotation and rounds the full climate rotation before staggering
  system starts. The hourly API allowance is a planning assumption.
- `drivers/*/device.ts` updates capabilities and `driver.ts` handles pairing.
- `widgets/tune/api.ts` exposes the selected Tune's snapshot and controls.
  The frontend in `widgets/tune/public/` uses Homey translations from `locales/`.
  Edit the widget definition in `widgets/tune/widget.compose.json`.
- `lib/NgenicTunesClient.ts` is the shared API client. `lib/ngenic.ts` describes
  Ngenic responses and `lib/devices.d.ts` defines Homey device and callback types.
- Keep ES2021 output and Node16 module handling for older supported firmware.
  Preserve the native dynamic import of the ESM-only `node-fetch` package.
- Edit manifest sources in `.homeycompose/` and `drivers/*/*.compose.json`.
  The Homey CLI generates the root `app.json`; do not edit it directly.
- The Homey release version lives in `.homeycompose/app.json`, with release notes
  in `.homeychangelog.json`. The npm package version is separate.
- `README.txt` is the English, plain-text Homey App Store description. Keep setup
  and usage instructions there. Use `README.md` for architecture and repeatable
  development and testing procedures.

## Verification

- Use Node.js 22 for local development and `npm ci` to install locked dependencies.
- `npm run typecheck` runs strict type checking without emitting files.
- `npm run build` compiles the runtime to `.homeybuild/`. The Homey CLI also
  calls this script during packaging. Keep it free of cleanup and CLI calls.
- `npm test` runs all offline tests. `npm run test:tune` runs the Tune subset.
  Both compile first and load the emitted JavaScript. Use fake credentials
  and simulated responses. Tune tests require a loopback HTTP port.
- `npm run test:diagnostics` checks the standalone JavaScript diagnostic script
  with simulated responses. `npm run diagnose` contacts Ngenic and uses API quota.
- For packaging, run `npm run validate` for publish-level Homey CLI validation,
  then `npm run package` to build and check the production dependency tree.
  Validation alone can leave `.homeybuild/` without runtime dependencies.
  Inspect the generated app, all driver and device modules, shared libraries
  and packaged dependencies before deployment. Check the widget API, public
  files, seasonal photographs and light and dark previews in the build.
  Verify that `README.txt` is present and repository-only files are excluded.

## API and device behavior

- Tune uses one target temperature for the whole house. Read the target from
  the first active room and set it on every room, including inactive rooms.
  Sensor participation determines which readings contribute to the average
  used for heating regulation. Preserve this verified behavior even where the
  API documentation describes a `roomToControlUuid` override.
- HTTP 204 has no JSON body. The client signals it with `NGENIC_NO_CONTENT`;
  callers that support missing data must handle that code explicitly.
- Missing measurements and `hasValue: false` map to `null`, never zero.
  A numeric zero is valid. Continue updating independent measurements when
  one is absent, and allow the value to recover on a later poll.
- Match aggregate readings by UUID and measurement type. A missing row is a
  missing reading. Do not retry individual nodes for an empty result.
- Keep the climate request estimate aligned with the actual reads and reuse
  node status between checks. Run the timer and cooldown tests with `npm test`.
- Widget selection and snapshot reads use local state. A climate refresh
  starts or joins a shared poll. Energy refresh reads published Track values.
  Keep the last successful climate, Track and energy update times separate.
- For a paired Tune, retain aggregate measurements and status for all room
  nodes. Use published Homey readings for paired sensors, including missing
  values and local offsets. Use raw readings only for unpaired room sensors.
- Match Track devices by stored `tuneId`. Preserve the 45-second shared rotation,
  status and energy reads every 20 device turns, and the first returned energy
  value per period. HAN net power is import minus production. Opto uses the raw
  battery reading when there is no positive maximum.
- The shared client honors `Retry-After` on HTTP 429. Its presence on a
  successful response alone does not indicate throttling.
- Apply offsets in the device using the raw reading. Use fresh room data for
  control commands, since the polling state omits fields needed for writes.
- Do not infer available data solely from `/types`: a listed type can lack values.
- Preserve capability IDs, Flow card IDs and stored device data compatibility.
- Preserve API polling limits; avoid introducing extra per-poll discovery calls.

## Diagnostics and packaging

- Extended API diagnostics belong in `scripts/diagnose-ngenic.js`; see its README.
- Do not log tokens, Authorization headers or raw response bodies in the app.
  JSON parser error messages can contain response data; use metadata-only errors.
- Never commit real credentials, customer identifiers in examples, or diagnostic
  reports. Keep test data synthetic and real reports under ignored `diagnostics/`.
- Use `.homeyignore` to exclude scripts, tests, reports, contributor documentation,
  the npm lockfile and workspace files from the Homey package. Keep reusable
  scripts, tests and the lockfile in version control.
