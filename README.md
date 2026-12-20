# Ngenic Tune

Control your Ngenic Tune heating system from Homey, use sensor readings in
Flows and monitor energy with Track HAN or Track Opto. The app requires
Homey firmware 12.3.0 or later.

## Getting started

1. Open the [Ngenic Developer Portal](https://developer.ngenic.se) and select
   **GET ACCESS TOKEN**.
2. Log in with your Ngenic account and select **GENERATE TOKEN**.
3. Paste the token into **Personal Access Token** in the Ngenic Tune app
   settings in Homey and tap **Save changes**. Keep the token private.
4. Add **Tune** in Homey to control the system and use the dashboard widget.
   Add individual indoor or outdoor sensors for separate Homey devices, Flows
   and local offsets. Add a Track device to monitor its meter.

## Temperature control and readings

Tune uses one target temperature for the whole house. Homey reads the target
from the first active room and applies changes to every room, including inactive
rooms. Selecting indoor sensors determines which readings Tune averages for
heating control.

The outdoor sensor represents the heat pump's outdoor sensor. Its appearance
depends on the heat pump model. Indoor and outdoor sensors support temperature
offsets from −5 to +5 °C. Indoor sensors also support humidity offsets from
−20 to +20 percentage points. Homey limits the result to 0–100% humidity.
Device settings and Flow actions apply offsets to the latest raw reading
without requesting a new measurement. These adjustments affect Homey readings
only. They leave Tune's heating regulation unchanged.

## Dashboard widget

Add **Ngenic Tune** to a Homey dashboard and select a paired Tune in the
widget settings. Each widget follows one system. The background photo changes
automatically with the local calendar. Winter starts in December, spring in
March, summer in June and autumn in September. The photo and shading stay
fixed across pages in both light and dark mode.

Swipe horizontally, tap a page indicator or use the left and right arrow
keys to change pages.
The page indicator and update time follow the page when it settles. Dot and
keyboard navigation respect the system's reduced-motion preference.

- **Climate** shows the indoor temperature and lets you adjust the whole-house
  target in 0.5 °C steps from 12 to 25 °C.
  The outdoor reading includes the local offset if an outdoor sensor is paired.
  If a Track is paired to this Tune, its power appears beside the outdoor reading.
- **Rooms** shows temperature and humidity for every room and lets you choose
  which rooms participate in heating regulation. At least one must remain
  active. A separately paired sensor shows its Homey readings with local
  offsets. Other rooms show raw Ngenic readings. A dash indicates a missing
  reading, even when a paired sensor has a raw value available.
- **Spot price control** enables price-based regulation and adjusts its
  influence from 0 to 100%. The page shows planning status and the next
  start when the schedule includes an unambiguous future time.
- **System** shows the controller's control temperature, setpoint, battery and
  signal strength. Expand **Indoor sensors** for battery and signal readings
  from all room sensors.
- **Energy** appears when a Track is paired to this Tune. If there are several,
  select one on this page. Both Climate and Energy show the selected device's
  power in watts. The selection lasts while the widget is open.

Track HAN shows net power, phase currents and signal strength. Positive power
means grid import and negative power means export. The table shows both
directions in kWh for today, this month and this year. Each phase bar uses
the same main fuse rating from Tune.
Green indicates less than 80% of the rating, orange indicates 80% through
100%, and red indicates a current above the rating. Without a valid fuse
rating, the page shows currents in amperes without bars.

Track Opto shows power, imported energy in kWh for the same three periods,
battery level and signal strength. Depending on the meter, it can monitor
electricity or district heating.

Visible widgets read the app's local state every 30 seconds. Opening several
widgets adds no periodic Ngenic requests. Available readings appear even
when the first update is incomplete. The four climate pages show the last
successful system update time, or a dash until the first one completes.
Climate readings are marked outdated after a failed turn or two missed
rotations. The refresh button requests one shared climate update or
joins an update already in progress. Removing a Tune makes its widget
unavailable until the selected system is paired again.

On Energy the footer shows the selected Track's last successful update.
The clock beside kWh shows the last complete update of the energy totals.
If a request fails partway through, some totals can be newer than that time.
Each time shows a dash until the corresponding update succeeds. Refresh on
Energy reads the latest published Homey values without polling Ngenic.

## Polling

The app groups Tune, indoor sensor and outdoor sensor devices by Tune system.
All climate devices in a system share one turn. The app recalculates the
rotation when devices are added or removed. It counts the requests needed by
each system, including shared measurements and less frequent status reads.
The full rotation is rounded up to 30-second increments. System starts are
evenly spaced at least one minute apart.

A single Tune with a controller is checked every 90 seconds, regardless of
how many indoor sensors are paired separately. Two such systems each update
every 150 seconds, with their starts 75 seconds apart. A single system with
only sensors updates every minute. A newly added device receives readings
on its system's next turn.

Tune reads rooms, control settings and schedules together. Indoor sensors
without a paired Tune use the rooms endpoint. One status request covers the
controller and indoor sensors on the first update and every five system turns
thereafter. Adding a Tune or indoor sensor makes status due on the next turn.
Homey keeps the last battery and signal readings between checks.

For a paired Tune, each turn uses one aggregate temperature request and one
aggregate humidity request. The app matches readings and status to the room
list even when no widget is open. Without a paired Tune, the app requests
each measurement type only for paired sensors and uses an aggregate request
when several nodes need that type. A poll can return the same reading as the
previous poll.
Tune and its outdoor sensor use the same raw controller temperature. The
outdoor sensor's offset affects only its own Homey reading.

Track devices share a separate 45-second rotation. Each Track device
requests status and energy on its first update and every 20 of its own turns
thereafter. With one Track this is every 15 minutes. With two, each updates
power every 90 seconds and totals every 30 minutes. Daily, monthly and yearly
totals use the start of each period in Homey's time zone.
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

Widget tests use simulated devices and HTTP responses. For visual checks,
open `widgets/tune/public/index.html` in a browser with a mock Homey bridge.
Call `onHomeyReady` with `ready`, `__` for the locale strings, `getSettings`
returning a selected system and `api` returning synthetic snapshots. Check
both languages and themes, the four seasonal images, long scrollable lists,
missing values and rejected commands. Compare Rooms and the expanded sensor
list with no indoor sensors paired, some paired and all paired. Check that
only paired sensors show local offsets. Check four pages without Track, then
add HAN and Opto snapshots for the same Tune. Switch Tracks and verify the
power on Climate, the phase scale on HAN and the independent times on Energy.
Verify that only explicit user actions send commands.

For navigation checks, use a touch screen or browser touch emulation. Drag
partway and pause to see both pages, then try short drags and fast swipes in
both directions. Check that the background and footer stay in place. Scroll
the room and status lists vertically, adjust the price slider and change
Tracks. Send a snapshot during a drag and check that scrolling continues.
Remove the last Track while viewing Energy and check that System appears.
Repeat dot and arrow navigation with reduced motion enabled.

`npm run validate` runs Homey Compose and publish-level validation. The CLI
can rebuild `.homeybuild/` without copying production dependencies during
validation. Run `npm run package` **after** validation to create a complete
local build and check its production dependency tree. Look for Luxon,
node-fetch and their dependencies. The CLI also supplies a `homey` module
that npm can list as extraneous. Neither command deploys the app.

The Homey app version is maintained in `.homeycompose/app.json`, with release
notes in `.homeychangelog.json`. Homey Compose generates the root `app.json`.

For API troubleshooting, follow the
[diagnostic script instructions](scripts/README-diagnostics.md).
`npm run diagnose` makes live, read-only requests and consumes API quota.
Reports in `diagnostics/` may contain personal data. Keep them private.
Git and the Homey package exclude this directory. The package also excludes
the diagnostic script, tests and developer documentation. `README.txt` is
the plain-text description for the Homey App Store.
