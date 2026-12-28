# MyPlace Things discovery and control

## Discovery and validation

The Settings UI and runtime share the same capability rules. The pure `discoverThings` and `observeThings` projections perform no HTTP requests, commands, registration or configuration writes. The controller must have a valid identity before the plugin can classify missing data. A standalone system can report `aircons: {}` if consistent with its metadata. An omitted air conditioning collection fails validation.

Only numeric `channelDipState` selects a supported capability. Names, button labels and numeric strings cannot select services. The physical subtype remains undetermined.

| DIP | Capability | Service | Write endpoint | Raw values |
| --- | --- | --- | --- | --- |
| 1, 2 | Blind | WindowCovering | `/setThings` | 0 or 100 |
| 3, 10 | Garage door or gate | GarageDoorOpener | `/setThing` | 0 or 100 |
| 4 | Binary Things light | Lightbulb | `/setThings` | 0 or 100 |
| 5 | Dimmable Things light | Lightbulb | `/setThings` | Integer 0-100 |
| 8 | General-purpose relay | Switch | `/setThings` | 0 or 100 |
| 9 | Dedicated binary fan | Fan | `/setThings` | 0 or 100 |
| Other/malformed | Unknown | Not exposed | None | None |


In the unpublished Beta 5 baseline, only numeric `channelDipState` 9 identifies a dedicated fan. A DIP 8 relay remains a relay even if its name includes "fan" or Apple Home displays it as a fan.
A valid, complete collection is `present`, even when explicitly empty. Rejected or duplicate records make it `partial`, even if all records fail. Valid peers remain visible. A missing collection on an identified controller is `absent`, an invalid shape is `malformed`, and a failed observation or invalid identity is `unavailable`. None of these conditions alone permits removal.

## Identity and malformed data

Identity is a controller-scoped tuple using `system.mid` and the Thing's string
ID, independent of its display name. Discovery itself generates no HomeKit UUID. IDs must be
1–64 ASCII letters/digits/underscore/hyphen and match the collection key; this
conservative boundary mirrors native light IDs and may exclude undocumented IDs.
All occurrences of a repeated ID are quarantined, even if one has a mismatched
key. Other malformed entries are skipped individually. Duplicate names are fine.
Output is sorted by ID and detached/frozen; callers cannot mutate the snapshot.

Only bounded primitive values for `channelDipState`, `buttonType`, `dimPercent`
and `value` are retained as reported data, with no physical-state interpretation.
Malformed optional fields do not prevent discovery of an otherwise identified
Thing. Counts/status report invalid, duplicate and unknown records without
logging IDs or payloads. Missing controller identity gives unavailable discovery;
missing Things gives absent discovery, not confirmed removal of hardware.

The platform derives accessory UUIDs from `[AdvantageAir, MID, thing, ID]` or `[AdvantageAir, MID, light, ID]` for ordinary lights. IP, display name, inversion and exclusion do not affect identity. Changing collections does not migrate a cached accessory.

### Lighting overlap

`myLights.lights` and `myThings.things` are separate controller collections.
Home Assistant handles both; its implementation does not establish a universal
cross-collection physical identity mapping. The inspected historical fixtures
also do not establish such a mapping. LightManager retains ordinary identities and adds a separate Things projection.

The projection flags a Thing whose ID equals a light collection key or declared
light ID as ambiguous, even if that light's state is malformed. This is a possible
collision, **not** proof of equivalence or permission to merge identities. An
unreadable lighting collection or any record rejected by the existing light
validator also blocks automatic light/relay candidates, even with a valid
collection key. Missing lighting data is uncertain when system.hasLights is
true (or present but invalid); true with an empty collection is contradictory.
An explicit false with no collection is not ambiguous. Omitted capability
metadata retains candidate-only behaviour, not proof of physical separation.
Names are never used for deduplication. Different IDs do not prove different
physical equipment either. Unresolved lighting overlaps remain unavailable, including garage/gate ID collisions.

## Configuration overrides and UI

Save a new or changed controller address or port and reopen Settings. Discovery reads the saved destination. Garage/gate, blind and relay tabs offer Disable and Invert. Routine Things lights need no cards. Saved exceptions remain accessible offline. The UI can remove identified incompatible fields explicitly without silently rewriting unrelated records. Close discards a draft. Save applies the edited configuration on the affected bridge. An unsaved draft cannot grant command authority.

A positively identified dedicated fan is automatic. Settings shows no Things card for it. Matching saved records are preserved, but Disable, Invert and presentation overrides have no effect on that fan.

For identified blinds and relays, clearing the last meaningful exception removes its identity-only record. The editor can drop a newly created empty collection while retaining a pre-existing one. Offline editing preserves uncertain entries. Lighting does not support inversion.

### Internal override contract

Optional `devices[].things` is a sparse array of identity-bound exceptions,
not a saved inventory. The standard form omits the manual Things editor. Schema validation still applies. Users are not asked to enter
MIDs or IDs. Discovery obtains both automatically.
The example below documents the internal format, not a manual setup requirement:

```json
{
  "ipAddress": "192.0.2.1",
  "things": [
    { "controllerId": "synthetic-controller", "id": "t1", "type": "gate", "invert": true, "disabled": true },
    { "controllerId": "synthetic-controller", "id": "t2", "disabled": true }
  ]
}
```

Only `controllerId` and `id` are required within an override. Optional fields:

- `disabled: true`: explicit exclusion. Preserve the entire entry while disabled.
  False or omission restores default eligibility subject to capability and observation validity.
- `invert: true`: swap logical endpoints only. False or omission leaves them as
  reported. Toggling disabled must not discard inversion or type confirmation.
- `type: "garage-door" | "gate"`: optional presentation override (default garage-door), valid only for a
  reported garage/gate capability. There is no type/default requirement for
  blinds, lights or ordinary relays.

Omitting `things` or using an empty array leaves discovery active with no
exceptions. Discovery never writes defaults or candidate rows into saved config.
The schema adds no default values to override fields. Existing HVAC settings and
optional light exclusions are retained independently. The unmerged earlier
2A types `blind`, `relay-switch` and `relay-fan` are no longer accepted;
existing experimental entries are flagged, not silently converted or deleted.

Matching uses the exact controller MID and Thing ID tuple, never names or IPs.
An override for an old MID is retained as unavailable (or excluded) alongside
new-controller candidates. The same Thing ID on a replacement controller does
not inherit its settings. Mixed MIDs can therefore remain saved during a
replacement; no automatic reassignment occurs. Keep real identifiers private.

For configurable families, malformed values or duplicate overrides with identifiable MID/ID quarantine
that identity only. All duplicate occurrences are rejected, including identical
ones. An unidentifiable override might have been an exclusion of any configurable Thing, so
all configurable Things on that controller fail closed until corrected. This does
not affect HVAC, ordinary lighting, or separately configured controllers. Unsupported
properties and attempts to supply qualification/operational flags are rejected.
`invalidOverrides` counts structurally invalid/duplicate input entries;
capability conflicts additionally produce `configurationStatus: "invalid"`.

### Result and freshness contract

Results join current discovery with saved exceptions, preserving offline
exceptions without pretending there is a current observation:

| Status | Meaning |
| --- | --- |
| automatic-candidate | Known capability with no required user decision; runtime checks still apply |
| confirmed-candidate | Compatible optional garage/gate presentation |
| excluded | Explicitly disabled; settings retained, current reading only if available |
| unsupported | Unknown capability |
| unavailable | Saved identity without a current valid observation |
| invalid-override | Invalid, duplicate or capability-conflicting override |
| ambiguous-lighting | Possible collision or inadequate lighting identity evidence |

Configuration status is `default`, `valid` or `invalid`. The frozen result preserves reported and logical values separately with `physicalState: "unknown"`. Missing values are unavailable. Incompatible values are invalid. Controllers may report `dimPercent` as metadata. It does not establish position. A failed read invalidates command eligibility even when the last successful snapshot is retained.

## Command execution

| Endpoint | Target | Payload |
| --- | --- | --- |
| `/setAircon` | AC | Keyed JSON |
| `/setLight` | Ordinary lights | Historical object syntax |
| `/setThing` | Garage/gate | Single JSON record |
| `/setThings` | Things lights/blinds/relays/fans | Single keyed JSON record |

A bare coordinator denies Things commands until the platform supplies explicit runtime policies. The platform checks controller ownership, applicable saved settings, complete inventory and compatible service binding. Things planners require a finite timestamp no later than now and less than 90 seconds old. The coordinator serialises polling and commands per controller. Queued work expires after 60 seconds. Ordinary single-step work has a 100-second admission-relative limit including queueing, fresh preflight and confirmation. MyZone has separate limits.

At execution the plugin rechecks capability, identity and interpretation. The coordinator publishes eligible confirmation observations before matching them to a request. Where supported, it applies Invert once to commands and once to interpret observed endpoints. A local refusal before dispatch does not initiate delivery reconciliation or cancel unrelated work. Cancellation checks remain in effect during readback. It reads back ambiguous deliveries without automatically sending another write. Shutdown prevents new admission. A terminal callback may still log an already established result.

## Accessory behaviour

- Garage doors and gates show eligible current endpoints. Their target may reflect a pending request. Raw 0 and 100 mean Closed and Open before inversion. The required `ObstructionDetected: false` is a compatibility value. It cannot establish safe travel.
- Blinds accept only those endpoints. DIP 1 suppresses unchanged writes after fresh preflight. DIP 2 allows explicit repeats. An unchanged observation alone cannot confirm an ambiguous repeat. There is no Stop, travel estimate or intermediate position.
- Binary lights and relays use 0 for Off and 100 for On. Things dimmers use zero for Off and positive brightness for On. On from Off requests 100 unless a positive target is pending. On while lit preserves confirmed brightness. Compatible pending On and brightness requests coalesce. Off replaces an unsent positive target.
- A relay displays its latest eligible pending target despite older observations. Otherwise it follows controller readback. Rejection or missing confirmation faults the Switch until a valid observation restores availability. Apple Home Display As changes appearance only. No pulse, speed, dimming or independent electrical feedback is available. Physical maintained operation remains unverified.
- A dedicated fan exposes only Boolean On through a native Fan service. The latest pending target can appear before the controller reports it. The coordinator sends numeric 0 or 100 in one keyed `/setThings` record and confirms a dispatched request only on eligible matching readback. An ambiguous delivery triggers readback without automatic replay or singular fallback. Output feedback cannot prove motor rotation.

## Accessory lifecycle

One later eligible retry is possible for a proven local construction failure. Once submitted, a registration exception leaves ownership uncertain. The plugin quarantines that identity for the session without retry or speculative removal. Siblings continue. The public API supplies no authoritative attachment or durable cache receipt. A normal return or restore callback can precede an invisible host failure. See [registration diagnostics](diagnostics.md#accessory-registration-and-restoration).

Dedicated fans retain the controller-scoped Thing identity and have their own registration family. They do not participate in configuration-driven exclusion. An incompatible cached ownership marker or service layout blocks automatic conversion to a fan.

The four configurable Things families (lights, garages/gates, blinds and relays) share exclusion authority. An applied Disable setting denies
operation; unregistration additionally requires successful valid system data, a finite
non-future timestamp younger than 90 seconds, complete valid inventory, matching MID,
valid explicit saved exclusion, deterministic UUID and unambiguous compatible cached
markers and actual service. Platform controller ownership remains a separate gate.
When the record exists, its capability must match the cached family. An individually
absent record in an authoritative complete inventory may be explicitly excluded, as
may a compatible record with an invalid endpoint. Neither case independently grants
command eligibility. Uncertain exclusion retains the accessory unavailable until an
authoritative observation arrives, even when Disable remains continuously saved.

Blinds and Relays retain incompatible cached family ownership through capability
changes, Disable and re-enable. Mixed-service or conflicting-marker caches are
quarantined without conversion, replacement or ownership release. Removed objects'
callbacks cannot regain authority after same-UUID re-registration: callbacks must
belong to the current cache object. Existing garage/gate and Things-light callbacks
retain the same protection. Ordinary light and HVAC exclusion semantics are unchanged.

Relay identity is [AdvantageAir, MID, thing, ID], independent of address, name,
inversion or exclusion, and distinct from ordinary [AdvantageAir, MID, light, ID].
Failed reads, incomplete inventories and absence alone retain unavailable accessories.
Recovery uses valid observations. No default settings are persisted.

Re-enabling a deliberately excluded relay restores its Homebridge UUID. Apple Home
manages room and display preferences separately. During Extras commissioning,
General Relay 2 returned to the default room and its selected Fan display reverted
to Switch. Check these preferences after re-enabling a relay.

Disable affects this plugin only. It does not isolate equipment from other controls. The same UUID does not restore an old handler’s authority or guarantee room, scene or automation assignments.

## Qualification and history

The 4B registration correction protects current callback bindings. The terminal observer investigation found no additional controller operations. Combined 4C and installed 4D/4D.1 checks demonstrated simultaneous operation. Node 26 checks used synthetic controllers. See [lab evidence](developer-lab.md#combined-qualification), [API notes](advantage-air-api.md#myplace-things) and [hardware feedback](beta1-testing.md#hardware-feedback). Physical MyPlace and final release qualification remain outstanding.

## Historical appendix

The following [original incremental records](https://github.com/mitch7391/homebridge-advantageair/blob/bff6e374e379e2db0221138fd7df9341db7fdace/docs/myplace-things-discovery.md) describe the scope and pending gates at each stage. The current contract above supersedes earlier restrictions, plans and qualification status.

<details>
<summary>Research, fixtures, decisions and incremental qualification records</summary>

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

Physical Things-lighting and integrated Homebridge 1.x Things qualification remain
outstanding. Other accent themes and separate keyboard focus visibility have not
been independently commissioned.

### Native Things lighting (Increment 3C)

DIP 4 On/Off lights and DIP 5 dimmers are automatically exposed as Lightbulb
accessories when discovery, configuration and cross-collection identity checks pass.
DIP 4 accepts controller values 0 and 100 only. DIP 5 accepts integer percentages
0 through 100; positive brightness means On and zero means Off. Neither buttonType
nor dimPercent supplies additional operational feedback. This is implemented protocol
support based on Home Assistant, not completed physical Things-lighting qualification.

Things lighting uses a single-record keyed /setThings payload. Garage/gate commands
continue to use singular /setThing with endpoints 0/100; ordinary lights continue
using /setLight with independent state and brightness. Numeric 1 stays exactly 1.
There is no endpoint fallback or automatic retransmission after ambiguous delivery.

Unlike ordinary dimmers, changing Things brightness to a positive value turns On.
On from Off requests 100% unless a positive target is already pending. On while On
preserves its confirmed brightness. Compatible unsent On/Brightness callbacks share
one target in either order; Off replaces an unsent positive target. A dispatched
command is confirmed before subsequent work. No previous-brightness memory is added.

Disable is a sparse optional override. Lighting inversion is unsupported; existing
invert:true entries block operation and can be removed in the configuration UI.
Discovery never writes defaults or overrides. Runtime uses saved configuration,
not unsaved UI edits. Garage/gate inversion remains available; saved type overrides remain compatible without a normal type selector.

Ordinary UUIDs remain [AdvantageAir, MID, light, ID]; Things lighting uses
[AdvantageAir, MID, thing, ID]. Names and IP addresses are not identity inputs.
Same-controller cross-collection ID collisions remain ambiguous even when the
ordinary light is excluded. Names never deduplicate devices. There is no proven
physical cross-collection mapping or automatic migration. Missing data retains
cached accessories unavailable. Explicit Disable removes only the owning family's
accessory; re-enable derives the same UUID, without guaranteeing Apple Home room,
scene or automation retention. Cached garage/light or relay/dimmer capability
changes retain the old service unavailable, rather than attaching incompatible
handlers. A controller replacement MID has independent identities and overrides.

Simulator coverage is synthetic. Firmware endpoint support, DIP 4/5 readback timing,
percentage granularity and any real duplicate representation remain beta-test topics.
References: Home Assistant core 2026.11.0 advantage_air/light.py and entity.py;
Bre77/advantage_air c95838c17c7619b4eccb44d18b731752daa87316. The native integer
validator deliberately avoids the Python client's bool/int equality conversion.

### Native garage doors and gates (Increment 3B)

DIP 3 and DIP 10 Things with complete valid inventory and endpoint observations now
create native GarageDoorOpener accessories automatically. The default presentation
is garage-door; existing optional gate/garage-door overrides do not change UUID or service. The normal UI has no type selector.
No default override is saved. Disable removes the accessory; re-enable uses the same
composite MID/Thing-ID UUID but Apple Home assignments after removal are not guaranteed.

Raw 0 means Closed and raw 100 means Open. Invert reverses both command and reported
endpoint interpretation exactly once. Current state follows fresh controller reports;
target may show an accepted pending request. Confirmation establishes controller
readback only. No movement, position estimation or independent obstruction feedback
is available. ObstructionDetected=false is the legacy compatibility convention,
not proof of an unobstructed doorway. Failed communication is a HomeKit error.

Invalid, partial, missing or stale observations retain existing accessories unavailable.
Only authoritative explicit exclusions remove them. Numeric DIP 8 relays use
the separate native Switch implementation described below. Existing myLights behaviour is unchanged.
Production command admission uses saved settings, never the custom UI draft.
DIP 10 firmware behaviour and physical readback timing remain beta validation topics.
The foundation below remains shared by runtime eligibility and read-only UI discovery.

### MyPlace Things discovery foundation (unreleased)

This increment exposes `discoverThings(snapshot)` and `observeThings(pollState)`
from `src/discovery/discoverThings.ts`. It does not enable Things accessories.
The latter accepts the existing coordinator/poller snapshot and rejects failed
reads rather than presenting last-good data as fresh discovery. No manager is
registered and no automatic logging is added. A future consumer can invoke this
pure function from the existing snapshot update callback without another request.

## Evidence and conservative interpretation

- Native `validateSystemData` retains unknown fields including `myThings`.
- Legacy `ConfigCreator.sh` reads `myThings.things` IDs directly (around line 1788).
  The two historical MyPlace fixtures have string IDs and numeric DIP 3. They are
  reference material only; no private values were copied into new fixtures.
- Home Assistant's Advantage Air cover implementation maps numeric DIP 1/2 to
  blinds and 3/10 to garages:
  https://github.com/home-assistant/core/blob/dev/homeassistant/components/advantage_air/cover.py
  Inspected 7 November 2026. This is implementation evidence, not a firmware spec
  or physical qualification of every controller. In particular DIP 10 is backed
  by Home Assistant, not the inspected local hardware fixtures.
- The upstream Python client also reads `/getSystemData` and requires an aircons
  key: https://github.com/Bre77/advantage_air/blob/master/advantage_air/__init__.py

Numeric 1/2 are `blind-capable`; numeric 3/10 are `garage-gate-capable`;
numeric 4 is `on-off-light-capable`; numeric 5 is `dimmable-light-capable`;
numeric 8 is `relay-capable`. DIP 4/5 are supported by Home Assistant's
[Things light implementation](https://github.com/home-assistant/core/blob/dev/homeassistant/components/advantage_air/light.py),
inspected 9 November 2026. Lighting categories now support the bounded contract above. DIP 8 is supported by Home Assistant's
[relay switch implementation](https://github.com/home-assistant/core/blob/dev/homeassistant/components/advantage_air/switch.py),
inspected 8 November 2026. It does not identify the connected load as a fan.
Everything else is `unknown`, including numeric strings: the inspected evidence
supports numbers, not string coercion. Physical subtype always remains
`undetermined`. Names never establish capability. No output means garage versus
gate, fractional positioning, direction, speed, obstruction detection or a
confirmed physical state. Relay fan classification is deliberately not inferred.

## Existing architecture boundaries

The API client parses JSON then validates structure; the coordinator caches
cloned snapshots and sends updates to platform managers. Lighting still uses
`observeLights` unchanged; LightManager now also projects eligible Things lighting. The discovery helper imports types
only; it cannot call HTTP, timers, controller commands or Homebridge APIs.

Things-only data is usable through native validation when `system` and
`aircons: {}` exist and the controller does not report missing aircons. Omitting
`aircons` still fails native validation. This increment does not relax that safety
rule. Response-size limits, polling intervals, ownership checks and latency
behaviour also remain unchanged.

Historical dumps contain location fields and device identifiers. A separate
fixture-privacy review is recommended; this work neither reproduces raw values
nor cleans up historical files. New tests use small synthetic data, plus a
synthetic 5,000-record collection.

## Increment 2A revision: discovery with sparse exceptions

Automatic discovery and sparse exceptions are shared by runtime and configuration UI.
The pure configureThings helper reports supported DIP 1/2 blinds, garage/gate and DIP 4/5 lighting capabilities with operational
eligibility for complete valid capability-specific observations. Runtime additionally validates
freshness, command faults and saved configuration. Other unsupported capabilities remain unqualified
and non-operational. UI discovery never sends commands or saves configuration.

| Numeric DIP | Capability | Policy |
| --- | --- | --- |
| 1, 2 | Blind-capable | Native endpoint-only WindowCovering |
| 3, 10 | Garage/gate-capable | Automatic GarageDoorOpener; optional garage/gate presentation |
| 4 | On/Off light-capable | Automatic, subject to lighting identity resolution |
| 5 | Dimmable light-capable | Automatic, subject to dimming and lighting identity qualification |
| 8 | General relay-capable | Native Switch with maintained binary controller endpoints; physical behaviour unqualified |
| Other/malformed | Unknown | Diagnostics only; no automatic exposure |

DIP 8 does not distinguish momentary from maintained operation or identify the
connected appliance. No relay type selection, Fan, Light or Outlet presentation
is provided. Device names never establish capability, wiring or identity.

## Next review gate: hybrid discovery interface

Keep the existing controller settings and controller tabs. Within each controller,
MyPlace Things automatically presents named, naturally wrapping configuration tabs
for discovered garage/gate, blind and general relay candidates, subject to existing
identity, ambiguity and invalid-override safeguards. Users may edit supported
options or leave defaults unchanged; no advanced selector or manual JSON entry
is required for these capabilities. Only the selected Thing card is displayed.

DIP 4 and DIP 5 Things receive cards only for saved exceptions; ordinary myLights records are not
duplicated into the Things UI. Unknown or unsupported discoveries remain diagnostic only.
Existing identifiable saved overrides remain accessible, including lights and
unavailable identities, and are preserved even when editing is unsafe.

Automatic UI presentation does not authorise commands. Only valid garage/gate, blind, relay and lighting Things
are operational through the saved runtime configuration. No new capabilities or override fields
are introduced. Discovery, rendering and selection never create saved entries;
only explicit user edits create or change sparse overrides.

Keep saved exceptions discoverable offline. Disabling/re-enabling must update
only the disabled flag and preserve other overrides. Do not silently save every
discovered device or remove entries on failed/partial reads.

The custom UI uses bounded read-only discovery with saved/draft separation.
In 3E.3 each identified relay has a Relay card for its generic Apple Home Switch.
Disable Thing excludes it from operation when the saved configuration is applied.
Invert reverses both logical On/Off requests and controller-reported feedback.
Neither option identifies the connected equipment or verifies operation physically.

Like blinds, relays store only enabled exceptions. Clearing a setting on an identified
relay removes the field and redundant false defaults from that edited override.
Clearing its last setting removes an identity-only record. A collection created
by the current draft disappears when empty. Pre-existing arrays and untouched
records remain intact. Unavailable identities keep the conservative generic editing
rules. Homebridge Save applies the draft to configuration, while Cancel discards it.
Discovery never sends a control request or creates settings.

## Inventory completeness contract

Controller identity is checked before absence: missing/invalid system.mid gives
`unavailable`, even without myThings. A valid identified controller without
myThings gives `absent`; an invalid collection shape gives `malformed`.

`present` means every inventory record was accepted, including an explicitly
empty collection. `partial` means at least one malformed or duplicate record was
quarantined; valid peers remain available. All-rejected collections are partial,
not complete empty inventories. Structurally valid unknown hardware remains a
complete discovery record. Failed reads always give unavailable with no Things.

Future consumers must not remove cached accessories based on partial, malformed,
absent or unavailable results. Even a complete snapshot is only inventory evidence,
not physical removal confirmation; lifecycle policy remains a separate increment.

## Increment 3A: synthetic command foundation (historical transport design)

This section records the original singular-endpoint foundation. Increment 3C above
extends the same queue with a separate plural-endpoint lighting planner; lighting
has no inversion and DIP 5 accepts percentages.

That historical foundation used a strictly validated singular endpoint transport.
Increment 3E.1 replaces its synthetic relay path with a dedicated plural `/setThings`
boundary; the singular `/setThing` planner is now exclusively garage/gate capable.
The coordinator admits explicitly qualified synthetic maintained-relay targets through its existing
queue, fresh preflight and bounded readback path. An acknowledgement is not
confirmation: success means the same controller/Thing reports the planned raw
endpoint, not that electrical output or physical equipment state was verified.
Ambiguous delivery is read back and never automatically resent.

A bare coordinator denies Thing commands. The production platform explicitly supplies
saved sparse overrides, the garage/gate policy and explicit Things-lighting eligibility. Relay tests require both
an internal `relays: true` policy and an identity-specific `qualifies` callback. Neither is user configuration.
The feature runtime enables blinds through a separate endpoint-only planner. Relay
activation was disabled in 3E.1; 3E.2B adds the ownership policy described below.

The relay foundation accepts only numeric DIP 8 and numeric raw endpoints 0/100.
Its logical Boolean target is mapped through saved inversion exactly once, retained
at admission and revalidated before dispatch and during readback. Fresh same-state
requests are suppressed only after execution preflight. One keyed record is sent
through the existing client queue; there is no endpoint fallback or write retry.
At the 3E.1 qualification boundary, shared relay discovery remained non-operational,
with no relay accessory, manager, UI activation or simulator extension. Maintained binary relay behaviour is
an unverified hardware assumption, not evidence of electrical feedback, equipment
function, pulse/toggle support or physical completion. PR #164 was a provisional
dependency during 3E.1. It has since merged; baseline reconciliation preserved all
accepted relay source bytes against the identical merged source tree.

The planner requires a non-failed snapshot younger than 90 seconds, consistent
system data, a complete unambiguous Things inventory, the exact composite
identity, supported capability, valid endpoint, allowed overrides and no lighting
ambiguity. Missing timestamps and future timestamps fail closed. It rechecks
eligibility at admission, preflight, dispatch and confirmation. Inversion maps
the logical target once; readback compares the raw endpoint and rejects changes
to inversion during execution. Last-good failed reads never authorize writes.

DIP 8 physical qualification remains outstanding. Pulses, movement estimation,
obstruction sensing and physical position confirmation remain out of scope.

Review hardening: Thing intentions retain their admitted raw endpoint. Planning
(including no-write outcomes) and final pre-dispatch validation reject changed
interpretation. Final local validation runs before dispatch/unresolved flags;
local refusal does not trigger delivery reconciliation or cancel unrelated work.
Fresh structurally valid Thing confirmation snapshots are published before the
Thing matcher, with cancellation checks before and after publication. A failed
matcher then faults the command without discarding valid controller communication.
Non-Thing observation ordering remains unchanged. Queued intentions expire after
60 seconds; selection instead starts the existing bounded preflight/execution
phases, still subject to the existing admission-relative overall deadline.

## Native blinds (Increment 3D)

Numeric DIP 1 and DIP 2 automatically produce native WindowCovering accessories.
Disable Thing and Invert are sparse saved exceptions. Only numeric raw endpoints
0 (closed) and 100 (open) are supported. Invert reverses logical commands and
feedback once; controller endpoint readback is not measured physical position.
DIP 1 avoids unchanged-target writes. DIP 2 permits one explicit repeated endpoint
request; ambiguous repeated delivery is not confirmed by unchanged readback alone.
There is no Stop, percentage positioning, travel estimation or independent movement,
obstruction or physical completion feedback. Physical hardware qualification remains outstanding.

Shared qualification describes implemented protocol support. Runtime command policy,
freshness, ownership and complete-inventory checks remain separate. Uncertain records
retain cached blinds unavailable; explicit removal requires fresh, valid and complete
controller evidence. Re-enable uses the same UUID, but removed Apple Home room,
scene and automation associations are not guaranteed to return.

Things exclusion authority was corrected for garage/gate and Things lights in
3E.2A, and unified with Blinds and Relays in 3E.2B, including continuous saved
exclusion recovery. Combined integration remains outstanding. Retain the shared
confirmation observer-ordering observation for targeted final integration review;
distinguish intermediate and final evidence fingerprints.
Node 26 qualification and the packaged-runtime filesystem-write audit remain later
Homebridge Verified readiness work, not completed qualification.

## Native general relays (Increment 3E.2B)

Eligible numeric DIP 8 Things now create native Switch accessories with a Boolean
On characteristic in this unreleased candidate. Only numeric raw endpoints 0 (Off)
and 100 (On) are supported. Saved Invert reverses command and controller readback
interpretation exactly once through the accepted relay planner. Names and button
labels do not select equipment types. No Fan, Lightbulb, Outlet, pulse duration or
arbitrary numerical control is inferred. The maintained binary model remains an
unverified physical-hardware assumption: readback is controller-reported state,
not independent electrical feedback, equipment safety or completion evidence.

The shared projection reports implemented protocol support without granting command
authority. The platform supplies an explicit relay policy linked to its RelayManager.
The manager independently checks fresh protocol eligibility, exact controller-scoped
Thing identity and current ownership of the compatible cached Switch object. This
avoids a registration/qualification cycle. A bare coordinator still denies relay
commands. Saved overrides and unsaved UI drafts cannot create ownership. The shared
coordinator retains admission, fresh execution preflight, dispatch and confirmation
checks, including inversion revalidation. Same-state suppression follows preflight;
ambiguous delivery is read back without automatic retransmission.

While a request remains pending and eligible, the native Switch displays its
latest accepted logical On/Off target. This keeps older observations during
preflight and readback from reversing the displayed request. Without a pending
request the Switch follows the observed logical endpoint. The coordinator keeps
observations separate and confirms a dispatched command only on fresh, eligible
readback matching the requested raw endpoint. Neither the displayed request nor
a transport acknowledgement confirms operation.

Rejected or unconfirmed commands fault the Switch. A subsequent valid observation
restores availability and reports the controller state. No independent physical
equipment feedback is available.

The [Extras lab results](developer-lab.md#general-relay-commissioning) cover
automated and owner-led simulator checks. Physical Blind and Relay qualification,
combined Beta 4 integration and release qualification remain outstanding.

</details>
