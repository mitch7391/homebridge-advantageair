# Migrating from v3 to native v4

This guide describes two independently installed packages: existing v3
`homebridge-cmd4-advantageair` and native v4 `homebridge-advantageair`.
Follow [Installation and rollback](installation-and-compatibility.md) when installing a
version announced by the maintainer; do not substitute an unbuilt GitHub branch.

## What remains with v3

v3 HomeKit accessories belong to `homebridge-cmd4`. Their configured
`state_cmd` continues calling the independently installed v3 package's `AdvAir.sh`.
Keep that package, installation prefix and configured path unchanged. Native v4
does not supply this backend and does not replace v3 when installed.

The frozen source is v3 commit
`d65be40f736e4814c261c1470275f2405df20c94`, Git blob
`c8b6e7d12530dd3d4bb27b71bfa3d063139fcf53`, mode `100755`.
It remains in the repository as historical parity reference, excluded from the
native npm package. Its whitespace and acknowledgements remain preserved.

Cmd4, its existing polling/queue configuration, Bash, curl, jq and a writable
temporary directory remain required for legacy accessories only. Existing
older Cmd4 installations may have a queue patch previously installed by the
v3 configuration creator; this package neither installs nor replaces it.

Only the separate v3 package registers `cmd4AdvantageAir`. Native v4 registers
only `AdvantageAir`, avoiding ambiguous legacy configuration. Existing v3 setup
tools remain with v3; native v4 does not provide them.

Native v4 uses platform `AdvantageAir`. New native users need none of this
legacy setup.

## Before adding native v4

- Back up Homebridge configuration and pairing/storage, including the existing
  Cmd4 entries and any local script customisations. Record rooms, names, scenes and automations.
- Check the actual `state_cmd` path. A changed npm prefix, container or
  Homebridge installation can invalidate it. Installing native v4 must not
  remove or overwrite that v3 backend or local customisations.
- Before upgrading from Node 18/20, check Homebridge, Cmd4 and other plugins against Node.js 22.10.0 or later in the 22.x series, 24.x or 26.x. See the [compatibility guidance](installation-and-compatibility.md#supported-scope-and-evidence).
  The standalone package passed Linux Homebridge 1.8.5/Node 22.23.3 and
  2.4.0/Node 24.21.0 coexistence/cache campaigns with genuine v3 installed.
  This is unpaired simulator evidence, not real Home room/automation retention.
- Know how to stop/disable the Advantage Air entries or their dedicated Cmd4
  bridge. Do not disable unrelated Cmd4 accessories unnecessarily.
- Check whether you use v3 features absent from native v4, such as light groups/scenes or mode-specific legacy timers.

## MyPlace accessories

Discovery uses the controller MID and separate light and Thing identities. No legacy settings or accessory IDs are imported. Use `excludedLightIds` for ordinary lights. Use Disable Thing for Things lights, garage doors, gates, blinds and relays. Ordinary dimmers retain independent power and brightness. Things dimmers switch Off at zero.

Garage doors, gates and blinds support Open and Close. Blinds have no Stop or intermediate position control. Invert reverses commands and reported endpoints for these accessories and maintained binary relays. Apple Home can display a relay Switch as a Light or Fan without adding brightness or speed. Controller readback cannot establish physical operation. Re-enabling derives the same UUID but Home may lose room, display or automation settings.

## Transition

1. Keep v3 and Cmd4 installed. Add the reviewed standalone native package
   separately. If you already ran native development v4 under the old package
   name, first follow [the cache-transition procedure](native-package-transition.md).
2. Add a **separate** native `AdvantageAir` platform configuration with each controller address and port using the
   Homebridge plugin settings. Do not overwrite the existing Cmd4 configuration
   or repurpose the old helper entry.
   For the same naming convention, manually enter the base **Name** you configured
   in v3 (historically defaulting to `Aircon`) into native v4's Name field.
   This is saved separately as `homeName`; the retained legacy configuration
   stays untouched. Additional aircons use Name 2, Name 3, etc. Arbitrary Cmd4
   accessory renames made after ConfigCreator ran are not reconstructed.
   The existing v3/Cmd4 accessories remain available as a reference during migration.
3. Choose the zone layout and temperature linking before arranging your Home. Save and restart the affected bridge as prompted. Use Homebridge child-bridge controls if desired. Never copy pairing data or reset an existing bridge to migrate.
4. Compare both sets and check exclusions and inversion. Arrange native accessories, then update scenes and automations without driving both sets.
5. Cancel legacy timers and disable legacy Advantage Air control and Timer polling before normal native commissioning. Verify native operation with the old configuration and dependencies available for rollback.
6. Retire obsolete Advantage Air Cmd4 entries and the helper only when satisfied. Keep unrelated Cmd4 accessories intact.

Existing Cmd4 identities, rooms and automations remain with the original
accessories when configuration, dependencies and pairing/storage are preserved.
Native accessories have separate identities; arrange them and transfer your
Home setup manually. There is no automatic transfer of rooms or automations.
Both accessory sets may remain paired temporarily; inactive accessories can
show unavailable. No cache clearing or re-pairing is required merely to retain
the legacy backend.

<a id="zone-layout-options-development-not-included-in-published-beta-2"></a>

## Zone Layout Options

In each controller's plugin settings, **Zone Control Type** selects the zone
presentation. The default, **Switch / Light**, preserves the existing presentation.

| Zone Control Type | Temperature-controlled zone | Sensorless percentage-controlled zone |
| --- | --- | --- |
| Switch / Light | Switch: On/Off | Lightbulb: On/Off and Brightness |
| Lights | Lightbulb: On/Off only | Lightbulb: On/Off and Brightness |
| Fans | Fan: On/Off only | Fan: On/Off and Rotation Speed |

For sensorless zones, Brightness or Rotation Speed represents damper opening,
not lighting or AC fan speed. Opening values retain the existing 5% normalisation;
zero closes the zone without writing a zero opening value. Sensor-controlled
zones do not expose an opening slider. Controller rules and MyZone protection
are unchanged.

**Link Zone Temperatures** is independent of the control type and
defaults to off. Off keeps separate temperature accessories. On places each
temperature sensor within its corresponding sensor-equipped zone control and
removes the separate copy after valid controller discovery. Sensorless zones
do not gain temperature sensors. Apple Home decides how linked services appear
in its interface.

JSON settings are `zoneControlType` (`switch-light`, `lights` or `fans`) and
`linkZoneTemperatures` (boolean) on each `devices` entry. They apply to every AC
reported by that configured controller; there are no per-AC or per-zone overrides.
Save and restart Homebridge or the child bridge to apply a change. Layout changes
wait for a valid response identifying the affected zones. An outage or failed
sensor does not request a different layout.

**Back up Homebridge and record affected Apple Home scenes and automations with
screenshots or notes before changing an existing layout.** A Homebridge backup
protects Homebridge configuration and pairing/storage data; it does not back up
or guarantee restoration of Apple Home room assignments, scenes or automations.
Default upgrades retain the existing accessory identities
and services. Changing control type or temperature linking can remove affected
scene and automation actions. In e-zone testing, control-type changes cleared or
removed affected automation actions, deleted zone-only scenes, and removed zone
actions from mixed scenes. Recreate affected scenes and automations as needed;
switching back does not automatically restore them.

Native zone accessory UUIDs are retained. Room assignments and pairing were
preserved during the physically tested linked Switches → Lights → Fans sequence.
A scene and automation also survived an unchanged child-bridge restart. These
results do not establish every controller or transition; see the
[hardware acceptance record](https://github.com/mitch7391/homebridge-advantageair/blob/cb1c465bafdb51c175ca9eb5b4b6acb09be261a2/docs/installation-and-compatibility.md#L137-L175).
Do not clear the whole accessory cache or remove/re-pair the bridge for this change.
Restoring a v3-like layout does not transfer Cmd4 accessory identities or rooms.
Native v4 and legacy v3 remain separate plugins, and v3 migration is optional.

The grouped MyZone switches, main thermostat, Ventilation/Dry Fans and native
countdown Timer keep their existing presentation. RotationDirection-based MyZone
selection and legacy mode timers are not restored by these settings.

## Temporary overlap and Timer precautions

Temporary concurrent v3/v4 operation is acceptable for migration/comparison,
not recommended as a permanent configuration. Each integration has its own
queue and cached state. Additional traffic and overlapping commands can cause
transient contention, delayed updates or unconfirmed requests. Avoid deliberately
issuing simultaneous/conflicting commands; no cross-plugin ordering is promised.

Ordinary comparisons should allow one operation to settle before the next.
Use one active integration for timing-sensitive fault finding. Different bridges
do not isolate traffic when both address the same controller.

**Legacy Timer reads are not always observational.** Native Timer polling in
v3 can clear countdown fields after observing a matching power state.
File-backed Fan/Cool/Heat timer polling can issue power/mode commands at expiry.

Cancel active legacy timers before validating the v4 native Timer, and disable
legacy Timer polling while doing that validation. Simply avoiding the old tile
does not stop polling. Disabling Cmd4 does not necessarily erase pending
file-backed timer state; check it before reactivation.

## Rollback and retirement

Stop/disable native v4 and let outstanding work finish before reactivating the
old integration for exclusive operation. Check retained legacy timer state.
Keep the existing Cmd4 configuration, pairing and dependencies until the
transition is accepted. Do not erase shared temporary directories or pairing
data as a rollback shortcut.

The independently retained v3 backend lets you return to the configured legacy
integration without replacing native v4 with v3. If v3 itself was changed, restore
its recorded exact version/configuration backup. Keep native storage if planning
to resume v4 later. Neither npm package owns or removes the other package.
