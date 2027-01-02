# Installation and compatibility

The stable 4.0.0 candidate uses the published 4.0.0-beta.4 runtime.
Wait for the maintainer's release announcement and check the exact version
offered by Homebridge. A branch, badge or distribution tag alone does not
establish release status.

## Before installing

1. Download a full Homebridge backup including configuration, accessories and
   pairing/storage. Keep it outside the Homebridge host. Record plugin, Cmd4,
   Homebridge, Node and OS versions and the exact installed package source.
2. Save custom legacy scripts and record their paths. Keep existing Cmd4 entries,
   dependencies, bridge identity and pairing data. A backup is not complete until
   you know how to restore it using your installation's supported procedure.
3. Check Node/Homebridge compatibility and other plugins before changing Node.
   Do not combine a platform upgrade with the plugin change if avoidable.
4. Cancel active legacy timers and disable legacy timer polling during native
   Timer use. File-backed timer state may survive disabling Cmd4.
5. Keep the working controller tablet or app available for recovery.

Record bridge identity, rooms, service types, zone settings, scenes and automation
actions separately. A Homebridge backup cannot guarantee their recovery in Apple
Home. Keep installer limits and manufacturer protections in force.

## New native installation

Search the Homebridge web UI for **homebridge-advantageair**. After the stable
announcement, select **4.0.0** explicitly and verify the installed version after
restart. If unavailable, wait or use your host's documented package manager.
Only for a global npm-managed host, after release and backup, use
`npm install -g homebridge-advantageair@4.0.0`. Do not mix install prefixes.

Add the AdvantageAir platform in Settings, save the controller address and
restart the child bridge or Homebridge. Check discovery and controller readback
before creating automations. Pair a new bridge only if required. Native control
needs no Cmd4, Bash, curl or jq.

## Upgrade from published Beta 4

Keep the same package, bridge identity, configuration, cache, pairing data and
zone layout. Back up first, select 4.0.0 after announcement and restart.
Compare accessories, Timer settings, readings and automations with your records.
Stop on missing or duplicate accessories. Do not reset pairing or clear caches.

## Optional migration from Cmd4

Keep homebridge-cmd4-advantageair, its AdvAir.sh path and its dependencies
intact. The native package is separate. Follow the [migration guide](v3-migration.md)
to transfer rooms and automations manually. Disable competing operations and
legacy Timer polling before enabling native control. Check file-backed timers
even after disabling Cmd4.

**Existing native development installs under the old package name:** do not
follow the fresh-install path below or pair a replacement bridge. First follow
[the offline cache-owner transition](native-package-transition.md), stopping
Homebridge/children and retaining backups, bridge settings, persist and caches.
Disposable cache tests do not prove real Home pairing, rooms or automations.
Ordinary v3 users must not apply that helper to their Cmd4 cache records.

## Supported scope and evidence

Use Node.js 22.10.0 or later in the 22.x series, 24.x or 26.x. Homebridge 1.8.5 runs with Node.js 22. For Homebridge 2.x, check that the selected release and all its dependencies support your Node version. Development tools may require a newer patch than the installed plugin. Node 26.0.0 with Homebridge 2.4.0 and Node 26.15.0 with Homebridge 2.5.1 passed installed-package checks using simulated controllers.

- Air conditioning includes Off/Heat/Cool, linked fan speed, Ventilation and Dry, temperature and percentage zones, optional linked temperatures, MyZone where supported and a native countdown Timer. Choose your [zone layout](v3-migration.md#zone-layout-options) before arranging accessories.
- MyPlace includes ordinary binary and dimmable lights, Things lights, garage doors, gates, endpoint-only blinds and maintained relay Switches. A standalone controller can report `aircons: {}`. Omitted air conditioning data remains unsupported. Save controller addresses and reopen Settings for read-only discovery. Use Disable and supported Invert settings only where needed.

- Earlier package checks covered selected host versions. The
  standalone 128-file package then passed Linux Homebridge 2.4.0 / Node 24.21.0
  and Homebridge 1.8.5 / Node 22.23.3 coexistence, restart and cache-owner migration
  with genuine v3 3.12.2; twelve native accessory identities and Timer duration survived. Node 22/24 CI
  passed on the published source commit
  95c41ca771cb159cde0d2decee23f6f1d5df1018; that campaign excluded Node 26.
- Hardware evidence is mainly the maintainer's e-zone AC. MyZone, percentage
  zones and MyPlace lights have simulator/HAP coverage; four simulated lights
  also passed manual Apple Home checks. Physical MyPlace lights still need physical
  verification. Sensorless HAP tests do not prove every physical system.

These results cover specific combinations only. Verify your controller model,
firmware, tablet app and API support. Physical garage, gate, blind and relay
behaviour still needs device-specific confirmation. Simulated readback cannot
prove safe movement. See the [October 2026 e-zone trials](https://github.com/mitch7391/homebridge-advantageair/blob/cb1c465bafdb51c175ca9eb5b4b6acb09be261a2/docs/beta1-testing.md#L137-L175) for room
retention and loss of automation actions after deliberate layout changes.
Stable accessory UUIDs alone cannot preserve service references.

## Hardware feedback

For each trial record the exact plugin/Homebridge/Node version, controller model
and firmware, sensor layout and whether Cmd4/native operation overlapped. Use
one command at a time first. Report requested value, controller/app readback,
physical response and elapsed time separately; an accepted HomeKit write is
not a guarantee of completed physical action.

- Sensorless: current temperature should equal the observed AC setpoint, not
  ambient temperature. Check Heat/Cool/Off, a target change, fan and a percentage
  zone while retaining the installer's normal safe airflow configuration.
- Sensor-equipped: compare the selected MyZone/constant sensor with the tablet.
  Real sensor faults must remain visible; do not create faults deliberately.
- MyZone: verify open/select/target order and refusal to close the active zone.
  Select another reference zone explicitly before closing it.
- Lights: relay On/Off; dimmer On/Off and brightness; external tablet updates;
  retained brightness while off; restart without duplicate accessories.
- On an ordinary MyPlace dimmer try 1%, 5%, 9%, 10% and 11%. For each record requested HomeKit
  value, physical response and subsequent getSystemData brightness: accepted,
  clamped, quantised or rejected. The older API notes say 10–100; Beta 1 deliberately
  keeps 0–100 / minStep 1, without clamping or 5%/10% rounding. Test 0 separately;
  normal Off must use state:off, not an assumption that value:0 is equivalent.

- Things dimmers use zero for Off and a positive value for On. Compare power, brightness, external changes and restart for both lighting families.
- For garage doors and gates use only normal, safe Open and Close operations. Never obstruct travel or interfere with manufacturer protection. Check external changes and use Invert only if required.
- For blinds compare the two endpoints with actual position. Stop and intermediate positions are unsupported. For relays report the connected equipment if known. Only try normal On/Off operation with known compatible equipment. Check external changes and inversion. The controller cannot independently confirm movement, obstruction, position or electrical output.
- Record Home settings before trying Disable on a non-essential accessory. Removal may wait for valid discovery. Disable prevents plugin operation only. Re-enabling can require room, display, scene or automation changes.

- Timer: check native duration, start/cancel and countdown readback with legacy
  Timer polling disabled. Apple Home's picker may impose its own minimum.

- Large homes: the historical 98-output stress run demonstrated bounded work. The coordinator currently tracks up to 64 distinct pending keys and expires queued requests after 60 seconds. Check actual readback after scenes or Siri commands.

Controller-managed constant zones are documented, but simulator tests do not
prove pressure relief or response timing on a particular firmware. Preserve
installer settings. Any minimum-airflow verification needs installer/manufacturer
confirmation or a qualified supervised procedure; do not deliberately close all
outlets on a running system as an experiment. Report existing observations of
controller overrides with model/firmware and readback, not guessed guarantees.

## Reporting

- Share compatibility observations in [Discussions](https://github.com/mitch7391/homebridge-advantageair/discussions).
- Reproducible software bugs: [GitHub Issues](https://github.com/mitch7391/homebridge-advantageair/issues).
- General setup or support questions: [Q&A Discussions](https://github.com/mitch7391/homebridge-advantageair/discussions/categories/q-a).

Include the controller model, firmware, tablet app, connected AC and MyPlace device types. Successful reports are welcome too. State native v4 or legacy Cmd4 (or both). Include reproduction steps, expected
and observed outcomes, exact versions, and sanitised debug logs around one
failure. Plugin Detailed debug logging does not require Homebridge -D.
For light issues include relay/dimmer capability and sanitised ID/readback; for
AC include sensor/percentage layout and selected MyZone/constant information.
Remove addresses, controller UIDs, names, locations, PINs and notification tokens.
Do not post full raw controller dumps or Homebridge backups publicly.

Unsupported features include motorised windows, Things motion sensors, plugin-managed groups and scenes, individual zone thermostats, legacy mode-specific timers and automatic migration of Home arrangements. Siri may confuse linked fan-speed requests with other Fan services. This alone does not establish a controller transport failure.

## Rollback

Stop native activity and allow pending commands to settle. For a return from
4.0.0 to published Beta 4, use the Homebridge alternate-version selector for
**homebridge-advantageair@4.0.0-beta.4** in the same installation. For global
npm-managed hosts only, use `npm install -g homebridge-advantageair@4.0.0-beta.4`.
Keep legacy control disabled. Restart, verify the exact installed version,
configuration, accessories, Timer and readback, and check automations before
resuming operation. Complete this rollback before returning to legacy control.

Stop native control and disable the native platform/child bridge before restoring
exclusive Cmd4 operation. Preserve its storage if you may resume native control later.
Allow in-flight activity to settle and check old file-backed timer state before
reactivating Cmd4. The independently installed v3 backend continues serving Cmd4. Native v4
rollback does not require downgrading one package into the other.

For ordinary v3 users, disable/remove the separate native platform and, if desired,
uninstall only homebridge-advantageair using the same package manager. Keep v3
and Cmd4 at the recorded versions and paths. For existing native development
users rolling back the identity transition, restore the matching old native
package, configuration and pre-transition cache together while stopped; follow
the dedicated transition guide rather than installing v3 in place of native v4.
Restore the saved configuration
and pairing/storage through the supported backup procedure if required. Never
clear shared caches, delete pairing, or restore another bridge's identity as a
shortcut. Recheck the legacy state_cmd path and dependencies. Keep both the
original backup and any later Home arrangement changes until rollback is accepted.
