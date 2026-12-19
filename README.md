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

The app updates one Tune, indoor sensor or outdoor sensor per minute in turn.
Track devices take turns every 45 seconds. Each Track device requests status
and energy on its first update and every 20 turns thereafter. Ngenic limits
requests per minute and per hour. A poll can return the same reading as the
previous poll.

When Ngenic reports a missing measurement, Homey clears that reading and
continues updating independent values. A measured zero remains valid. Track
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
