<a id="native-v4-beta-opt-in-installation-and-hardware-feedback"></a>

# Native v4 beta: installation and hardware feedback

This guide covers installation and hardware feedback for native v4 betas.
A version in this guide is not a publication announcement.
Check the maintainer's release announcement for the currently available version.
Stable v3 is homebridge-cmd4-advantageair@latest; native v4 is a separate
homebridge-advantageair package. At Beta 1 publication, its beta and latest npm
tags both identified 4.0.0-beta.1; no separate latest-promotion command was
executed. Tags can change with later releases. Latest is the default installation tag, not a
guarantee of stability. This software
is under active development; bugs and incomplete hardware qualification remain.
Do not install an unbuilt GitHub branch.

<a id="before-installing--homebridge-web-ui"></a>

## Before installing - Homebridge web UI

1. Download a full Homebridge backup including configuration, accessories and
   pairing/storage. Keep it outside the Homebridge host. Record plugin, Cmd4,
   Homebridge, Node and OS versions and the exact installed package source.
2. Save custom legacy scripts and record their paths. Keep existing Cmd4 entries,
   dependencies, bridge identity and pairing data. A backup is not complete until
   you know how to restore it using your installation's supported procedure.
3. Check Node/Homebridge compatibility and other plugins before changing Node.
   Do not combine a platform upgrade with first beta testing if avoidable.
4. Cancel active legacy timers and disable legacy timer polling during native
   Timer testing. File-backed timer state may survive disabling Cmd4.
5. Keep the working controller tablet/app available for normal recovery.

<a id="install-deliberately--homebridge-web-ui"></a>

## Install deliberately - Homebridge web UI

Add **homebridge-advantageair**, selecting the precise announced version
(for example, 4.0.0-beta.4 only once its release is announced). Do not select the v3 package's update action.
Homebridge plugin search has been verified to discover the standalone package.
Search by exact package name and check the selected version before installing;
alternate-version selection allows an explicit version. Do not change registry
tags to troubleshoot installation.

If the UI cannot select the new package, use your host's supported npm install
workflow with an explicit announced version, such as
homebridge-advantageair@4.0.0-beta.4 once announced. For a
standard global npm-managed Homebridge installation only, the command below
targets that same prefix. UI/container/local-prefix installations must use their
documented package-management route; do not mix locations or add sudo blindly.

**Run in the Homebridge host terminal, only for the global npm-managed case,
after backup and only after Beta 4 publication is announced:**

```sh
npm install -g homebridge-advantageair@4.0.0-beta.4
```

Both latest and beta can move after separate release approval. Normal updates
may offer subsequent beta versions; inspect release notes and preserve backups.
Use the exact announced version for repeatable trials. Preserve the
separately installed v3 package and its existing AdvAir.sh path. Native v4 does
not supply that script and requires no Cmd4, Bash, curl or jq.

**Existing native development installs under the old package name:** do not
follow the fresh-install path below or pair a replacement bridge. First follow
[the offline cache-owner transition](native-package-transition.md), stopping
Homebridge/children and retaining backups, bridge settings, persist and caches.
Disposable cache tests do not prove real Home pairing, rooms or automations.
Ordinary v3 users must not apply that helper to their Cmd4 cache records.

Add a separate native AdvantageAir platform and controller address through the
plugin settings. Preserve the old Cmd4 configuration. Pair a new child bridge
only when required; never copy another bridge's identity or clear caches to
make the new accessories appear. Native accessories have new identities.
Follow [the migration guide](v3-migration.md) to transfer your Home arrangement
manually while retaining the old accessories as a reference.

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
  also passed manual Apple Home checks. Physical MyPlace lights remain a beta
  tester responsibility. Sensorless HAP tests do not prove every physical system.

### Unpublished Beta 5 development baseline

Dedicated MyPlace fans and separate read-only MyAir zone motion sensors are discovered automatically. These additions are unavailable in published Beta 4. For a future upgrade, back up Homebridge configuration and storage first and keep the existing bridge identity and cache.

A controlled upgrade from published Beta 4 on Homebridge 2.4.0 with a synthetic fixture retained all 22 compatible accessories, 46 existing service records and 208 existing characteristic records. One fan and two motion sensors brought the total to 25 after upgrade and again after restart. Configuration stayed unchanged and the inactive timer retained its prepared 60-minute duration. No unexpected controller writes occurred.

Inventories vary by installation. This check established server-side identity continuity. Apple Home automation retention remains unverified.

## Hardware feedback

For each trial record the exact plugin/Homebridge/Node version, controller model
and firmware, sensor layout and whether Cmd4/native operation overlapped. Use
one command at a time first. Report requested value, controller/app readback,
physical response and elapsed time separately; an accepted HomeKit write is
not a guarantee of completed physical action.

For future Beta 5 feedback, include the controller model and firmware. Report dedicated fan discovery, command acceptance and changes made outside HomeKit. For zone motion, describe detection duration, reset, repeated movement and behaviour with the zone closed or HVAC off. Include controller responsiveness during sustained faster polling and any observations from Apple Home, Eve or Siri.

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
outlets on a running system to test this beta. Report existing observations of
controller overrides with model/firmware and readback, not guessed guarantees.

<a id="zone-layout-hardware-acceptance--26-october-2026"></a>

## Zone layout hardware acceptance - 26 October 2026

Install only a version announced by the maintainer. See the [configuration and migration guidance](v3-migration.md#zone-layout-options-development-not-included-in-published-beta-2)
for Switch / Light, Lights, Fans and optional **Link Zone Temperatures**. Defaults
retain the existing layout. Save settings and restart the Advantage Air child
bridge (or Homebridge if not using a child bridge) to apply a deliberate change.

The maintainer tested the conditional temperature-subtype reconciliation candidate
on a Raspberry Pi with Homebridge 2.4.0, Node.js 24.22.0 and a real e-zone controller
with six temperature-equipped zones, retaining pairing and cached accessories:

- Enabling linked temperatures with Switch controls passed as a baseline check.
- Switches → Lights and Lights → Fans passed with temperatures kept linked
  throughout. After each normal child-bridge restart, Apple Home showed the
  selected controls, working single-tap On/Off and accessible temperatures.
  Original room assignments were retained.
- A scene and automation created for the current layout survived an additional
  restart with no layout or temperature-linking change.

**Observed limitation:** deliberate control-type changes removed or cleared
affected automation actions, deleted scenes containing only affected zones, and
removed affected zone actions from mixed scenes. Layout or temperature-linking
changes can change HomeKit service identities even though zone accessory UUIDs
remain stable. Record scenes and automations beforehand and expect to recreate
affected ones; neither the plugin nor a switch back repairs them automatically.

An earlier already-paired disposable HomeKit experiment independently confirmed
temperature-service identity repair, corrected Fan quick-toggle presentation,
retained pairing/room assignment and stable identifiers on a subsequent restart.
It is separate evidence from the actual plugin settings-UI trial above.

**Additional acceptance - 29 October 2026:** Subsequent maintainer testing on Homebridge 2.4.0 / Node 24 with the real e-zone controller confirmed deliberate Switches → Fans → Switches transitions. Disabling temperature linking when returning to Switches restored all six separate temperature accessories. Pairing, accessory identities and room assignments were preserved.

The corrected single-controller settings form displayed populated values, supported an unchanged Save and presented the compact migration warning correctly. Controller-indexed logs accurately reported layout changes, temperature reconciliation and HomeKit identity warnings.

**Remaining hardware qualification:** Not all six directed layout transitions, other controller models, percentage-controlled real hardware or every scene/automation combination have been physically tested. Automated tests provide broader coverage of layouts, accessory identities, sensor faults and recovery, but do not replace hardware acceptance.

These options do not add individual zone thermostats or alter controller airflow safeguards. Do not deliberately induce hardware faults or unsafe airflow to test layouts.

## Reporting

- Successful installations and controller compatibility feedback: [Beta 1 feedback](https://github.com/mitch7391/homebridge-advantageair/discussions/143).
- Reproducible software bugs: [GitHub Issues](https://github.com/mitch7391/homebridge-advantageair/issues).
- General setup or support questions: [Q&A Discussions](https://github.com/mitch7391/homebridge-advantageair/discussions/categories/q-a).

Include the controller model, firmware, tablet app, connected AC and MyPlace device types. Successful reports are welcome too. State native v4 or legacy Cmd4 (or both). Include reproduction steps, expected
and observed outcomes, exact versions, and sanitised debug logs around one
failure. Plugin Detailed debug logging does not require Homebridge -D.
For light issues include relay/dimmer capability and sanitised ID/readback; for
AC include sensor/percentage layout and selected MyZone/constant information.
Remove addresses, controller UIDs, names, locations, PINs and notification tokens.
Do not post full raw controller dumps or Homebridge backups publicly.

Unsupported features include dedicated motorised window presentation, standalone MyMonitors accessories, plugin-managed groups and scenes, individual zone thermostats, legacy mode-specific timers and automatic migration of Home arrangements. Siri may confuse linked fan-speed requests with other Fan services. This alone does not establish a controller transport failure.

<a id="rollback--homebridge-web-ui"></a>

## Rollback - Homebridge web UI

Stop native control and disable the native platform/child bridge before restoring
exclusive Cmd4 operation. Preserve its storage if you may resume the beta later.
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
pre-beta backup and any later Home arrangement changes until rollback is accepted.
