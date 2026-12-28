# Advantage Air API notes

## Sources and scope

These notes summarise Advantage Air forum documentation supplied by the
maintainer: Aircon API (2017), additional-device API (2020), and Lights API
(2020).

Aircon source:
https://advantageair.proboards.com/thread/2/sticky-aircon-api-document

The documents describe MyAir5 and later systems with suitable tablet app
versions. They do not establish compatibility with every older controller.
Saved v3 fixtures and future device testing supplement this documentation.

Home Assistant’s [cover, light and switch implementations](myplace-things-discovery.md#evidence-and-conservative-interpretation) were inspected on 7, 9 and 8 November 2026 respectively. See also the [Bre77 client](https://github.com/Bre77/advantage_air/tree/c95838c17c7619b4eccb44d18b731752daa87316). These sources describe software behaviour. Physical MyPlace testing remains outstanding.

## Shared reads

- HTTP GET /getSystemData, normally on port 2025.
- The response includes aircons, myLights, myThings and system metadata.
- Controller addresses are configured; no IP discovery method is documented.
- No polling interval or rate limit is documented.
- Use one coordinated polling loop per controller.
- Multiple callers must share an in-flight read.

In the unpublished Beta 5 baseline, one serial coordinator per controller shares observations across all zone motion sensors and schedules ordinary polls after work completes. The delay is five seconds with established zone motion capability and 30 seconds otherwise. Commands, confirmation and recovery can extend the gap between samples. There is no guaranteed sampling period.

Incomplete discovery and communication failures preserve established capability. Only complete, authoritative discovery showing no equipped zones returns that controller to the 30-second delay.

## Air conditioning

- One controller can manage up to four air conditioners.
- Discover air conditioner and zone identifiers from returned data.
- Zone type 0 uses percentage control; other types use temperature control.
- Documented percentage commands: 5–100, in increments of 5.
- Documented temperature commands: 16–32 degrees Celsius.
- Constant zones are managed by the controller to protect airflow.
- A selected myZone has a temperature sensor and cannot be closed.
- Commands use /setAircon?json=... and target one air conditioner.
- Multiple settings for that air conditioner may be combined.

The document mentions empty {} responses while hardware confirms a change,
potentially taking up to four seconds. Which responses this affects is
ambiguous and requires testing.

### MyAir zone motion (Beta 5 development)

For each identified zone, evaluate `motionConfig` independently of temperature or percentage control. The plugin accepts numeric values without coercion.

| Field | Value | Interpretation |
| --- | --- | --- |
| `motionConfig` | Integer 0 or 1 | Not equipped |
| `motionConfig` | Integer 2 or greater | Equipped |
| `motionConfig` | Missing, malformed, fractional or negative | Unknown |
| `motion` | 20 | Detected |
| `motion` | 21 or 22 | Clear |
| `motion` | 0, any other value, missing or malformed | Unavailable |

This bounded mapping draws on Home Assistant's [binary sensor implementation](https://github.com/home-assistant/core/blob/73b9391670c460927679c621831bd4832c08941a/homeassistant/components/advantage_air/binary_sensor.py), [fixture](https://github.com/home-assistant/core/blob/73b9391670c460927679c621831bd4832c08941a/tests/components/advantage_air/fixtures/getSystemData.json) and [regression test](https://github.com/home-assistant/core/blob/73b9391670c460927679c621831bd4832c08941a/tests/components/advantage_air/test_binary_sensor.py) at the same pinned revision. The test explicitly checks 21 as clear. The evidence for 22 is weaker and comes from the fixture and comparison logic. The manufacturer has not confirmed a complete enumeration or physical state duration.

The plugin only reads motion. It sends no motion commands, configures no sensor hardware, implements no temperature setback and never infers occupancy or synthesises a reset. See [motion availability](diagnostics.md#zone-motion-availability).

<a id="additional-devices"></a>

## MyPlace Things

| DIP | Capability | Service | Write endpoint | Raw values |
| --- | --- | --- | --- | --- |
| 1, 2 | Blind | WindowCovering | `/setThings` | 0 or 100 |
| 3, 10 | Garage door or gate | GarageDoorOpener | `/setThing` | 0 or 100 |
| 4 | Binary Things light | Lightbulb | `/setThings` | 0 or 100 |
| 5 | Dimmable Things light | Lightbulb | `/setThings` | Integer 0-100 |
| 8 | General-purpose relay | Switch | `/setThings` | 0 or 100 |
| 9 | Dedicated binary fan | Fan | `/setThings` | 0 or 100 |
| Other/malformed | Unknown | Not exposed | None | None |

Discover individual devices under `myThings.things`. The numeric `channelDipState` identifies the supported device capability. The `buttonType` describes the controller's displayed control but does not independently establish operational capability or physical feedback. Unrecognised and unsupported capabilities are not exposed as operational accessories.

The manufacturer's API identifies DIP 9 as a fan. The Beta 5 implementation sends one keyed record with numeric 0 (Off) or 100 (On). Physical acceptance of this plural command format on DIP 9 hardware remains unverified. Eligible matching readback confirms the requested controller output, not motor rotation.

Garage doors and gates use the singular `/setThing` endpoint: `{"id":"THING_ID","value":100}`. Things lights, blinds, general-purpose relays and dedicated fans use the plural `/setThings` endpoint with a single keyed record: `{"THING_ID":{"id":"THING_ID","value":100}}`. Both endpoints use HTTP GET with a URL-encoded `json` query parameter. The original additional-device API documentation describes singular commands with values 0 and 100. The plural implementation is informed by Home Assistant and its Advantage Air client. Despite its plural name, native v4 sends only one Thing record per request. The plugin does not automatically fall back to another endpoint or retransmit an ambiguously delivered command.

For garage doors, gates and blinds raw 0 represents Closed and raw 100 represents Open. For binary lights and general-purpose relays raw 0 represents Off and raw 100 represents On. Where supported, saved Invert reverses both command mapping and controller-state interpretation. A successful HTTP response is not sufficient to confirm a command. Dispatched commands require subsequent eligible readback matching the requested raw value, subject to the special DIP 2 repeated-command ambiguity rule.

Unlike ordinary MyPlace dimmable lights, Things dimmers represent power and brightness through a single numerical value. Zero represents Off; positive values represent On at the corresponding brightness. Turning On from Off requests 100%, unless a positive brightness target is already pending. Turning On while already On preserves confirmed brightness. No separate previous-brightness memory is maintained. Brightness is exposed at integer steps from 0 to 100; controller-specific limits and physical behaviour remain subject to qualification.

| Endpoint | Target | Payload |
| --- | --- | --- |
| `/setAircon` | AC | Keyed JSON |
| `/setLight` | Ordinary lights | Historical object syntax |
| `/setThing` | Garage/gate | Single JSON record |
| `/setThings` | Things lights/blinds/relays/fans | Single keyed JSON record |

<a id="lights"></a>

## Ordinary MyPlace lights

- Discover lights under myLights.lights.
- relay: true identifies an on/off-only light.
- Documented dimming range: 10–100.
- Switching off uses state: "off", not brightness 0.
- Commands use /setLight?json=... and target one light.
- The API notes allow state and brightness together; Beta 1 deliberately sends
  separate On and Brightness intentions through the shared controller queue.
- Preserve the historical light command syntax before URL encoding:
  `{id:"LIGHT_ID",state:on}`, `{id:"LIGHT_ID",state:off}`, or
  `{id:"LIGHT_ID",value:37}`. The `json` query parameter name does not make
  these legacy payloads strict JSON.

### Beta 1 brightness decision and hardware validation

Keep HomeKit Brightness at 0–100 with `minStep: 1`. Do not clamp or round
light brightness to a 10% minimum, 5% steps or another increment. Normal
On/Off continues to use the separate On characteristic and `state:on|off`.
This is an intentional Beta 1 decision, not proof of every controller's range.

Evidence considered in the maintainer-approved decision:

- The retained Lights API notes document 10–100 dimming and `state:"off"`.
- Historical v3 forwarded requested light brightness directly to `/setLight`;
  its explicit 5% rounding applied to AC zone percentages, not lights.
- The reviewed homebridge-myplace behaviour exposes 1% brightness steps and
  does not enforce a 10% minimum.
- Historical controller snapshots contain insufficient low-brightness examples
  to establish the real controller minimum.

Treat the documented 10% lower bound as a known but unverified hardware/firmware
limitation for Beta 1. Keeping requests permissive allows testers to establish
whether modern controllers support lower values rather than hiding that
behaviour behind plugin-side clamping.

On a real dimmable MyPlace light, test **1%, 5%, 9%, 10% and 11%**. For each,
record the requested HomeKit value, physical light response, subsequent
`/getSystemData` brightness value, and whether the controller accepts, clamps,
quantises or rejects the request. Record the controller/tablet firmware version
alongside the observations where available.

Treat **0% separately from Off**. Normal Off remains `state:off`; do not redesign
the plugin around `value:0` unless later real-hardware evidence requires it.
These are pending beta hardware checks, not simulator-confirmed capabilities.
No implementation change or new validation run is required by this decision.

## Implementation rules

- Keep exact protocol field names, including myZone, myLights and myThings.
- Use Advantage Air naming for plugin branding and new implementation names.
- Generate and URL-encode the established per-endpoint payload: strict JSON for
  native AC commands, and the historical syntax above for `/setLight`.
- Preserve last valid state when a read fails or returns incomplete data.
- Track freshness separately so retained data is not presented as a new reading.
- Never remove accessories solely because of a failed or incomplete read.
- Validate light entries independently so incomplete light observations cannot
  inherit freshness from healthy AC data. Explicit `aircons: {}` is supported
  when the controller does not report missing AC systems; omitted `aircons`
  remains unproven and is rejected. Retain empty/busy and malformed-response guards.
- Do not log entire responses: they can contain location information,
  identifiers, notification tokens and PINs.
- Sanitise fixtures before adding or updating captured controller data.

## Current implementation

One client and coordinator per controller share polling, serial command execution, deadlines and readback confirmation across air conditioning, ordinary lights and Things. The controller MID, collection and device ID distinguish lights from Things. Use `excludedLightIds` only for ordinary lights and sparse `devices[].things` exceptions for configurable Things.

Commands require fresh observations, a compatible capability and the current accessory binding. The plugin rechecks applicable saved inversion before dispatch. It retains established accessories as unavailable when observations are incomplete or incompatible. Shutdown cancels queued work. A Boolean `false` explicitly rejects a write. The plural Things endpoint also recognises `{"ack":false}`. The singular and ordinary light endpoints do not apply that object rule.

Use Apple Home scenes and automations with the exposed accessories. The plugin does not manage controller groups or scenes, dedicated motorised window presentation or standalone MyMonitors accessories. The maintainer tested e-zone AC on hardware. Combined Homebridge 1 and 2 tests used simulated controllers. See [hardware feedback](beta1-testing.md#hardware-feedback) and [Things discovery](myplace-things-discovery.md).
