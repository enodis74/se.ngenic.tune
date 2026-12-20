# Ngenic Tune

Control your Ngenic Tune system from within Homey.

Integrate the Ngenic Tune sensors into Homey and use in automation flows.

To get started, you need to get an access token from the Ngenic Developer Portal (developer.ngenic.se).
 - Click on "GET ACCESS TOKEN"
 - Login with your Ngenic user account
 - Click on "GENERATE TOKEN"
 - Copy the generated access token and paste it into the Ngenic Tune Homey app settings
 - Tap "Save changes"

## Temperature control and readings

Tune uses one target temperature for the whole house. Homey reads the target
from the first active room and applies changes to every room, including inactive
rooms. Selecting indoor sensors determines which readings Tune averages for
heating control.

The outdoor sensor represents the heat pump's outdoor sensor. Its appearance
depends on the heat pump model. Temperature and humidity offsets adjust the
readings in Homey only. Settings and Flow actions apply offsets to the latest
raw reading without requesting a new measurement.

## Polling

The app groups Tune, indoor sensor and outdoor sensor devices by Tune system.
All climate devices in a system share one turn. The app recalculates the
rotation when devices are added or removed. It counts the requests needed by
each system, including shared measurements and less frequent status reads.
The full rotation is rounded up to 30-second increments. System starts are
evenly spaced at least one minute apart.

A single Tune is checked every minute. A Tune with indoor sensors is checked
every 90 seconds, whether it has one sensor or ten. Two such systems each
update every 150 seconds, with their starts 75 seconds apart. A newly added
device receives readings on its system's next turn.

Tune reads rooms, control settings and schedules together. Indoor sensors
without a paired Tune use the rooms endpoint. One status request covers the
controller and indoor sensors on the first update and every five system turns
thereafter. Adding a Tune or indoor sensor makes status due on the next turn.
Homey keeps the last battery and signal readings between checks.

When several nodes need the same temperature or humidity measurement, the
app requests that type once for all nodes. A poll can return the same reading
as the previous poll.
Tune and its outdoor sensor use the same raw controller temperature. The
outdoor sensor's offset affects only its own Homey reading.

Track devices take turns independently every 45 seconds. Each Track device
requests status and energy on its first update and every 20 turns thereafter.
The first climate turn normally follows a one-second registration window.
With multiple Track devices, the app allows an extra minute for their initial
energy reads before starting the climate rotation.

The confirmed Ngenic limit is 40 requests per minute. The app assumes
1,000 requests per hour for planning. The actual hourly limit is unknown.
The app budgets up to 800 requests per hour for continuous polling. Climate
polling can use up to 320 of those requests, subject to the capacity remaining
after estimated Track traffic. These averages exclude startup, commands,
pairing and other clients. Multiple Track devices can still cause short bursts.

After HTTP 429, the app pauses Ngenic requests for the duration indicated
by `Retry-After`. It falls back to the reset timestamp or a one-minute wait.
A response reporting zero requests remaining and a reset time also pauses
requests until reset. Polling resumes on the next scheduled turn. Commands
issued during the pause fail without being queued or retried.

When Ngenic reports a missing measurement, Homey clears that reading and
continues updating independent values. A measured zero remains valid.
A failed request leaves the previous reading in place until a later update. Track
HAN needs both import and production readings to calculate net power.

## Development

Use Node.js 22 for local development and install the Homey CLI for validation
and packaging. The app, drivers and shared libraries are written in strict
TypeScript. The compiler targets ES2021 with Node16 module handling so that
older supported Homey firmware can load CommonJS entry points and use native
`import('node-fetch')` for the ESM-only HTTP client.

```sh
npm ci
npm run typecheck
npm test
npm run validate
npm run package
```

`npm run typecheck` checks types without writing files. `npm run build` emits
JavaScript and source maps in `.homeybuild/`. Both `npm test` and
`npm run test:tune` compile first and exercise that JavaScript. The tests use
Node's test runner and simulated responses. The Tune tests listen on loopback.
The polling tests exercise the app timers with simulated devices and check
the requested endpoints, published readings and cleanup after device removal.
No Homey or access token is required. `npm run test:diagnostics` tests the
standalone JavaScript diagnostic script.

`npm run validate` runs Homey Compose and publish-level validation. The CLI
can rebuild `.homeybuild/` without copying production dependencies during
validation. Run `npm run package` **after** validation to create a complete
local build and check its production dependency tree. Look for Luxon,
node-fetch and their dependencies. The CLI also supplies a `homey` module
that npm can list as extraneous. Neither command deploys the app.

The Homey app version is maintained in `.homeycompose/app.json`, with release
notes in `.homeychangelog.json`. Homey Compose generates the root `app.json`.

For API troubleshooting, use `npm run diagnose` and follow the
[diagnostic script instructions](scripts/README-diagnostics.md). Reports are
stored locally in `diagnostics/` and excluded from Git and the Homey app package.
The diagnostic script, tests and agent instructions are also excluded from the
Homey app package.
