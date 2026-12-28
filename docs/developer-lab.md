# Maintainer simulator lab (Windows 11)

**Developer/test tooling only.** This is not a plugin setting, production runtime
feature, installer or Windows service. Do not point it at a real controller or
production Homebridge storage. Node 24 and this checkout's installed dependencies
and compiled `dist` are required. No new dependencies are introduced.

The standalone build uses the `homebridge-advantageair` plugin allowlist.
Existing persistent lab installations must follow
[the offline cache/allowlist transition](native-package-transition.md) first.
Do not delete their storage or generate a new bridge identity just for this rename.

## Final Things configuration presentation (Increment 3C.4)

Automatically discovered DIP 4/5 lights require no routine configuration cards.
Saved lighting exceptions remain accessible, including offline records and explicit
removal of incompatible type/inversion fields. Discovery never writes defaults.
Garage/gate cards offer exclusion and inversion, without a type selector; existing
valid type overrides remain compatible and untouched. Names and muted type labels
are separate; tabs sort by name with identity ties, without changing configuration order.
The lights-only message requires successful, supported discovery without exceptions.
The eight-accessory Extras fixture was commissioned through Apple Home using
the managed simulator. The disposable configuration UI was subsequently accepted
in light and dark modes using the Deep Purple theme, including mixed and
lights-only inventories, offline retention of compatible saved settings, atomic
removal of incompatible settings, and native Save and Close behaviour.

Recognised lighting Things with invalid or unavailable controller values receive
a diagnostic warning without additional configuration cards. This uses the saved
backend operational verdict and does not alter runtime qualification.

Physical Things lighting remains unverified. The UI session did not cover every accent theme or separate keyboard focus visibility. The disposable discovery mapping used for lab checks is excluded from the shipped plugin.

## Everyday commands

Open PowerShell in your Windows lab checkout. The following is an example
location; use the checkout containing the reviewed native v4 build:

```powershell
Set-Location (Join-Path $env:USERPROFILE "GitHub\homebridge-advantageair")
```

| Operation | Windows command | npm equivalent |
| --- | --- | --- |
| Start everything | `.\lab.cmd start` | `npm run lab:start` |
| Stop everything | `.\lab.cmd stop` | `npm run lab:stop` |
| Status | `.\lab.cmd status` | `npm run lab:status` |
| Start simulator | `.\lab.cmd simulator start` | `npm run simulator:start` |
| Stop simulator | `.\lab.cmd simulator stop` | `npm run simulator:stop` |
| Simulator status | `.\lab.cmd simulator status` | `npm run simulator:status` |
| Start Homebridge | `.\lab.cmd homebridge start` | `npm run lab:homebridge:start` |
| Stop Homebridge | `.\lab.cmd homebridge stop` | `npm run lab:homebridge:stop` |
| Homebridge status | `.\lab.cmd homebridge status` | `npm run lab:homebridge:status` |
| Follow Homebridge log | `.\lab.cmd logs` | `npm run lab:logs` |
| Follow Homebridge explicitly | `.\lab.cmd logs homebridge` | `npm run lab:logs:homebridge` |
| Follow simulator log | `.\lab.cmd logs simulator` | `npm run lab:logs:simulator` |

The Windows shortcut uses Node on PATH, or the existing bundled Node installation
on this laptop. It does not need npm or a running Codex session. The underlying
command is `node dev/lab/lab.mjs start` (and likewise stop/status).

Start-all starts the simulator first; stop-all stops Homebridge first. Repeating
start does not launch duplicates or reload the fixture. A running status confirms
the managed process, not that an iPhone has reached it. An individual simulator
stop leaves Homebridge running with unavailable simulated accessories.

After spawning a worker, the manager retries transient control/status timeouts
within one 30-second startup deadline. Authentication and process-identity errors
still fail immediately. If startup expires, inspect status and logs: a worker may
finish later. The manager does not kill that worker or another process on timeout.

## Components and data flow

Apple Home → isolated Homebridge/HAP → v4 accessory/coordinator → HTTP
`/setAircon`, `/setLight`, `/setThing` or `/setThings` → existing AirConServer simulator → `/getSystemData` → confirmation.

- `dev/lab/AirConServer.cjs`: copy of the existing v3 simulator, with v4 JSON
  parsing, local dependency resolution, loopback-only binding and an exported
  server-ready promise for safe lifecycle control. Original source
  blob: `14e04491e99e312899a2c2a9b48c86e9ca9d0083`. Its legacy style is excluded
  individually from ESLint; the new control scripts are linted normally.
- `dev/lab/fixtures/percentage.json`: default startup fixture, derived from the historical
  single-system fixture's existing type-zero z06. It starts **Percentage Test Zone
  On at 40%**. The worker loads it on every fresh default-profile simulator start.
- `dev/lab/fixtures/myzone.json`: explicitly selected MyZone scenario with Living
  and Bedroom reference zones plus the percentage zone. Select it using
  `dev/lab/myzone.ps1 -Action Reset`, as described below.
- `dev/lab/lab.mjs`, `worker.mjs`, `paths.mjs`: local start/stop/status controls.
- `dev/lab/diagnostics.mjs`: development-process-only HAP write, admission, payload
  and readback diagnostics. No plugin source or production logging changes.
- Plugin loaded from this checkout's `dist`, dependencies from `node_modules`.

The simulator keeps edits and the loaded fixture queue in memory. Every fresh
default-profile simulator start loads the percentage fixture; Homebridge-only restarts
leave the current scenario and its state alone. Start does not save live edits
back to fixture files. The load endpoint appends fixtures rather than replacing
them, so explicit scenario selection must reset the queue before loading and
verifying the chosen fixture. The MyZone helper performs that sequence without
changing the worker's default fixture path. The explicit `myplace-extras` startup
profile selects its own fixture as described below; it does not switch a running
simulator or replace the existing MyZone reset/load procedure.

## Persistent storage and ports

Choose a persistent runtime outside the repository using ignored
`dev/lab/local.json` (see `local.example.json`) or `AA_LAB_HOME`.
Preserve the runtime directory already used by an existing paired lab bridge;
do not move or regenerate its files. The runtime contains:

- `storage/config.json`: isolated Homebridge configuration.
- `storage/persist/`: existing Apple Home pairing and identifiers - preserve it.
- `storage/accessories/`: existing accessory cache - preserve it.
- `simulator.log`, `simulator-error.log`: appended simulator output/errors.
- `homebridge.log`, `homebridge-error.log`: appended managed Homebridge output/errors.
- `*-control.json`: private management token/PID records; not HomeKit pairing data.

`AA_LAB_HOME` can override the runtime directory. Without an override/local.json,
the default is `../advantage-air-lab`, outside the repository. The default profile requires
an existing isolated `storage/config.json` and preserves its bridge identity.
The explicit Extras profile creates a separate identity/storage once, as described
below. Keep the base runtime setting consistent across launch/stop commands.
Never commit runtime storage, pairing files, management tokens or local.json.

| Purpose | Address / port |
| --- | --- |
| Simulator | `127.0.0.1:52025` (laptop only) |
| Simulator management | `127.0.0.1:52026` (authenticated) |
| Homebridge management | `127.0.0.1:52027` (authenticated) |
| Isolated HomeKit bridge | Laptop LAN address configured in `storage/config.json`, port `51889` |
| HomeKit discovery | mDNS, UDP 5353, ciao advertiser |

The bridge name, username/PIN and network binding are in the preserved
runtime's `storage/config.json`. If already paired, **do not add it again**. Restarting uses the same identity and preserves room
assignments; accessories require their matching scenario to become responsive. Keep the
laptop awake and on the same LAN as the iPhone. If its IP changes, update only
the isolated config's `bridge.bind`; preserve username, PIN and storage. No
production configuration changes are needed for scenario selection.

## Inspect and troubleshoot

Run in the Windows PowerShell lab checkout:

```powershell
.\lab.cmd status
.\lab.cmd logs
# Ctrl+C stops log viewing, not the lab.
.\lab.cmd logs simulator
```

Log viewing prints the last 40 available lines and follows new lines. It also
works while a component is stopped if its log exists. Missing logs produce a
clear error. It does not start, stop or acquire management control of the lab.

HAP diagnostics use `[AA HOME TRIAL]`: `HAP_WRITE`, `DESIRED_ADMITTED`,
`HAP_ACCEPTED`, `SET_PAYLOAD`, `SIMULATOR_READ`. Existing plugin confirmation logs
complete the trace. The default percentage fixture has no usable temperature-reference
zone, so its simulated thermostat's current temperature is unavailable; that is unrelated
to percentage testing. The MyZone fixture adds temperature-reference zones. Interpret
accessory availability against the selected scenario, not the default fixture alone.

Stop-all is the safe shutdown command. Homebridge runs its own SIGINT teardown
inside its process; the simulator closes its own server instance. Neither command kills
a process by PID. A per-run secret and matching component/runtime identity are
required before shutdown. Unmanaged listeners or identity/authentication mismatch
produce an error and are left alone. Do not work around this by killing all Node
processes. Inspect the indicated logs instead. Start failures are reported; use
status and stop for any component that did start.

When stopped, Home will eventually mark test accessories unavailable. Start the
lab later without re-pairing; select MyZone explicitly if that is the scenario you
need, because a fresh default-profile simulator starts with percentage.json. Physical Advantage Air firmware
percentage retention is still not established by this simulated environment.

## Selecting the MyZone scenario

See [MyZone operator procedure](myzone-presentation.md) for the guarded scenario reset
and the separate Homebridge-only persistence test. `dev/lab/myzone.ps1 -Action Reset`
ensures the managed simulator is running before HTTP calls, clears the fixture queue
with `/reInit`, loads MyZone and verifies consecutive reads before starting Homebridge.
The simulator's load endpoint appends fixtures; loading MyZone after the worker's
default percentage fixture without resetting does not immediately replace it.

`-Action RestartHomebridge` preserves simulator memory and fails if the simulator is
missing or its PID changes. A full lab restart reloads the default percentage fixture
and cannot establish persistence of the prior simulated state. Keep all pairing data.

Homebridge warnings use stderr and are in `homebridge-error.log`; `lab.cmd logs`
currently follows `homebridge.log` (stdout) only. Check both when diagnosing a refusal.

The linked MyZone procedure invokes `.ps1` files through `powershell.exe -NoProfile
-ExecutionPolicy Bypass -File ...` and checks the exit code. This permits the script
for that process without changing permanent machine/user policy. Enforced Group Policy
can still prevent execution; stop if blocked rather than changing policy globally.

## MyPlace Extras-only profile

Run in the **Windows terminal, from the lab checkout** (with its existing compiled
native v4 build and dependencies):

```powershell
.\lab.cmd stop --profile percentage
if ($LASTEXITCODE -ne 0) { throw 'Stop failed; inspect the output.' }
.\lab.cmd start --profile myplace-extras
```

The synthetic `myplace-extras` profile uses controller MID `lab-myplace-extras` and explicit `aircons: {}`. With no saved exclusions a fresh simulator exposes these twelve accessories through the managed bridge. A Homebridge-only restart preserves the running simulator’s values.

| Accessory | ID | Capability | Initial state |
| --- | --- | --- | --- |
| Porch Light | relay1 | Ordinary binary | Off |
| Utility Light | relay2 | Ordinary binary | Off |
| Living Light | dimmer1 | Ordinary dimmer | Off, 50% |
| Bedroom Light | dimmer2 | Ordinary dimmer | Off, 75% |
| Garage Door | garage1 | DIP 3 | Closed |
| Driveway Gate | gate1 | DIP 10 | Open |
| Garden Light | thingLight | DIP 4 | Off |
| Patio Dimmer | thingDimmer | DIP 5 | On, 40% |
| Bedroom Blind | blind1 | DIP 1 | Closed |
| Living Room Blind | blind2 | DIP 2 | Open |
| General Relay 1 | thingRelay1 | DIP 8 | Off |
| General Relay 2 | thingRelay2 | DIP 8 | On |

The profile creates `myplace-extras/storage` beneath the existing lab runtime
on first start. It copies only the lab bridge's network settings/PIN into a new
configuration with a new bridge username; it never copies AC accessories or
pairing data. Pair **MyPlace Extras Lab** once in Apple Home, using the PIN in
`myplace-extras/storage/config.json` beneath the base runtime. Subsequent starts preserve that profile's identity.
The original AC lab storage and any real Homebridge installation remain unchanged.
Existing AC test accessories from the original bridge may still appear in Home
as unavailable while that bridge is stopped; this profile exposes lights, garage/gate accessories, blinds and generic switches.

Use the same profile on management commands. Run in the **Windows terminal**:

```powershell
.\lab.cmd status --profile myplace-extras
.\lab.cmd logs --profile myplace-extras
.\lab.cmd stop --profile myplace-extras
```

The profiles share the established lab ports and cannot run simultaneously.
Stop the active profile before starting another. A Homebridge-only restart
preserves simulator state; a fresh simulator start reloads the selected fixture.
Without `--profile`, the existing percentage/MyZone workflow is unchanged.

## Garage/gate acceptance (not yet physically beta validated)

Use the existing myplace-extras profile and ownership checks above. Do not start it
alongside another profile: ports are shared. Preserve its existing storage and pairing.
The fixture has no air conditioners. Confirm four ordinary lights, two Things
lights and two GarageDoorOpener accessories, then exercise Open/Close and compare simulator logs for one /setThing
request per accepted command. Current state must follow readback, not movement timing.

For an external simulated change, after verifying ownership of the loopback simulator,
use PowerShell: Invoke-WebRequest -UseBasicParsing -Uri
'http://127.0.0.1:52025/setThing?json=%7B%22id%22%3A%22garage1%22%2C%22value%22%3A100%7D'.
Use value 0 for Closed; use gate1 to change only the gate. Never substitute a real IP.

In isolated saved devices[0].things, an optional entry is
{ "controllerId": "lab-myplace-extras", "id": "garage1", "invert": true }.
Use type "gate" or disabled true as separate scenarios; preserve unrelated fields.
Save/restart only the managed lab Homebridge. Verify inversion, disable/re-enable,
stable UUIDs, rename, rapid opposing targets, external operation and outage/recovery.
Homebridge-only restart must preserve simulator state and cached identities.
Do not infer obstruction or intermediate movement from this simulator.

For mixed HVAC coverage, load a disposable composition of the existing myzone.json
fixture and the Extras myLights/myThings collections through the same fixture loader,
after the documented queue reset. Keep the chosen system MID stable and scoped overrides
consistent. Do not replace the established fixtures or paired storage during acceptance.
No simulator process was launched for implementation. Functional commissioning is separate.

## Things lighting (Increment 3C, simulator commissioning accepted)

The existing myplace-extras fixture now also includes Garden Light (DIP 4,
initially Off) and Patio Dimmer (DIP 5, initially 40%), with independent IDs
thingLight and thingDimmer. Its four ordinary lights, garage, gate and zero-aircon
topology remain. Use the existing managed lab and ownership procedure above;
this implementation task does not start or change persistent lab storage.

The simulator validates single-record keyed JSON on GET /setThings, ID equality,
lighting capability and integer range. DIP 4 accepts endpoints only; DIP 5 accepts
0-100. Invalid commands return HTTP 400 without changes. Existing /setThing and
/setLight remain separate. This is an explicit synthetic contract, not hardware evidence.

After separate functional-lab approval:
1. Start the existing Extras profile with the reviewed candidate and verify twelve
   accessories including four ordinary lights, two Things lights, garage and gate, two blinds and two relays.
2. In Apple Home, exercise On/Off and 1%, 65%, 100% and zero brightness. On from Off
   should request 100%; On while positive must not reset its level. Verify both
   On/Brightness callback orders and rapid Off/brightness changes against logs.
3. Compare ordinary dimmer brightness changes while Off: their separate state is
   preserved. Verify garage/gate writes still use /setThing.
4. For an external simulated change, GET the verified simulator loopback port's
   /setThings endpoint with URL-encoded json={"thingDimmer":{"id":"thingDimmer","value":65}}.
   Confirm polling updates Apple Home without a HomeKit setter.
5. Test Disable/re-enable, cache restart, communication interruption/recovery,
   and mixed HVAC composition using the existing fixture loader. Never target a
   physical address for simulator acceptance. Do not reset existing paired storage.

Cross-collection collisions in tests are defensive synthetic scenarios, not proof
of dual physical representation. The historical compatibility job retains its original Things-free fixture. Separate combined tests now cover Things on both Homebridge generations. Physical DIP 4/5 behaviour remains unverified.

<a id="blind-commissioning-preparation-not-yet-commissioned"></a>

### Blind simulator commissioning

The ten-accessory Blinds baseline retained its controller MID and zero-aircon topology.
It contained four ordinary lights, two Things lights, garage and gate, plus Bedroom
Blind (blind1, DIP 1, initially closed endpoint) and Living Room Blind (blind2,
DIP 2, initially open endpoint): ten native accessories. Earlier eight-accessory
commissioning records above describe the earlier fixture, not blind qualification.

Use the existing managed lab procedure only in a separately authorised session.
Verify its actual loopback listener before sending any synthetic request. For an
external endpoint change, use that verified http://127.0.0.1:<port>/setThings URL
with URL-encoded JSON {"blind1":{"id":"blind1","value":100}}. Never substitute
a physical controller address. Repeated blind2 endpoint requests are traced
individually and do not simulate Stop or mechanical motion. The simulator receives
raw endpoints; inversion belongs only to the plugin.

The owner commissioned the ten-accessory simulator profile before the relay extension. For repeat checks compare discovery, Open/Close, inversion, exclusion, re-enable, external readback, repeated DIP 2 requests and restored identities. Automated endpoint rejection and recovery checks do not establish physical movement or firmware behaviour.

### General relay coverage (3E.3)

The expanded Extras fixture retains those ten identities, MID `lab-myplace-extras`
and zero aircons. General Relay 1 (`thingRelay1`, initially 0) and General Relay 2
(`thingRelay2`, initially 100) add two DIP 8 Switch accessories. The ordinary
light IDs `relay1` and `relay2` are separate. No saved exceptions are required.

Use a single URL-encoded JSON record such as
`{"thingRelay1":{"id":"thingRelay1","value":100}}` with GET `/setThings`.
The simulator maintains each raw 0 or 100 until another valid write. The same
route can supply a synthetic external change. Read back through `/getSystemData`.
Multi-record requests fail without mutation. Singular `/setThing` is for garage
and gate only. Inversion belongs to the plugin.

Automated loopback tests exercise the native Switch path, serialised writes,
readback, inversion, external updates and Disable/re-enable with the original UUID.
The managed-worker check requires a built checkout and unused lab ports. These
tests do not establish physical feedback, electrical behaviour or release readiness.

### General relay commissioning

In the paired Extras lab, Apple Home showed both relays as Switches. Normal and
rapid commands passed after the pending-state correction. The owner saw no
further reversals. Both switches followed independent external changes without
redundant writes in the observed traces. Inverted readback and both inverted
command directions worked. Exclusion and re-enablement preserved both UUIDs,
though Apple Home reset Relay 2's room and display preferences.

The disposable settings UI used a read-only discovery mapping confined to its
plugin copy. Both relays appeared automatically. Disable and Invert persisted
independently after Save and reopen. Deep Purple worked in light and dark modes.
Cancel and detailed sparse cleanup have automated coverage only for this session.

Homebridge stayed running through a simulator outage. Apple Home briefly showed
stale state after recovery, then matched fresh observations without a restart
or corrective command. Recovery latency was not measured and the owner did not
observe No Response. Both relays subsequently accepted commands.

The mixed-family check was exploratory. All six prescribed commands reached
the simulator. Additional deliberate operations invalidated the final 10/12
comparison. The 12 active accessories shared a cache with ten historical HVAC
entries. Physical relay and blind behaviour remains unverified.

## Combined qualification

The later combined fixture actually presented HVAC and MyPlace together. Increments 4C, 4D and 4D.1 used two controllers, 22 accessories, 26 functional services and three links. MyZone opened the zone, selected the reference and set its target before queued local Things work proceeded. The other controller progressed independently. The tests also covered communication loss, cancellation without replay, fresh operation, exclusion, inversion, registration containment and cache restoration. These checks do not change the earlier exploratory result.

The Node 26 installed-host campaign used loopback HAP and synthetic controllers on Homebridge 2.4.0 and 2.5.1. It did not migrate a real Apple Home pairing. Physical MyPlace and final release qualification remain separate. See [Things discovery](myplace-things-discovery.md).

### Beta 5 development overlays

The [dedicated fan simulator cases](../test/api/fanSimulator.test.mjs) add synthetic numeric DIP 9 Things to disposable copies of the MyPlace Extras fixture. The [zone motion simulator cases](../test/api/zoneMotionSimulator.test.mjs) overlay motion capability and observations on the MyZone fixture. These overlays introduce no managed lab profiles. The default inventories, including the twelve-accessory MyPlace Extras profile, are unchanged.

See [adaptive polling](../test/api/adaptivePolling.test.mjs) and [motion accessory behaviour](../test/accessories/zoneMotion.test.mjs) for focused examples. Combined qualification covered mixed HVAC and MyPlace command ordering, adaptive polling, motion expiry during fan confirmation, ambiguous delivery, isolation between controllers and registration failure containment. An isolated installed host also exercised direct migration from published Beta 4, restart with continuous storage and shutdown cleanup.

These synthetic checks cannot establish physical motor operation, genuine controller motion enumeration or sustained physical controller tolerance of faster polling.
