# Advantage Air logging

Normal logs report controller startup, first valid data, communication failure
and recovery, newly registered accessories, refused or failed commands, and
successful command confirmation. Restored accessories retain their existing
identities and produce the existing debug cache-loading message.

## Command messages

`Controller Bedroom Zone Controller confirmed: Closed` means a fresh controller
response matched the requested state after a write. It is not a claim that a
physical damper position has been independently measured. Accepting a request
in HomeKit does not produce this success message.

During a rapid reversal, confirmation of the earlier command is debug-only and
labelled `Earlier command confirmed`. The final confirmed request is logged at
info level. A request already satisfied by fresh preflight data sends no write
and produces only an `Already in requested state` debug message.

An accepted HomeKit request may temporarily display the requested target while the controller command is pending. This presentation is not confirmation that the controller or connected equipment has completed the requested action. Command confirmation is based on eligible controller readback matching the requested state. Controller-reported endpoints for garage doors, gates, blinds and general-purpose relays do not establish independent physical position, movement, obstruction detection or electrical output. An explicitly rejected or unconfirmed command may leave the affected accessory temporarily unavailable. Subsequent valid observations allow recovery to the reported controller state. Ambiguous command delivery is reconciled through bounded readback rather than automatic retransmission.

## Debug diagnostics

Enable **Detailed debug logging** for a controller in plugin settings, or
**Detailed debug logging for all controllers**. Selected diagnostics are emitted
at info level with a `[Debug]` prefix; Homebridge Debug Mode (`-D`) is not required.

`Controller read` summaries appear once per valid observed response. Pending
switch updates do not produce extra read messages. Empty busy replies and
invalid responses are not counted as valid reads.

`AA timing` events describe actual HTTP dispatch, response headers, completed
JSON bodies, and transport/JSON failures. Each event has a per-client request
ID, endpoint path, and elapsed milliseconds since dispatch. The Homebridge log
timestamp and configured controller name provide context. Queue waiting is not
included in that duration.

Body events report only the JSON shape, such as `object` or `empty-object`. A Boolean false response to a write is marked `rejected: true`. The plural `/setThings` command handler also recognises an object containing `ack: false` as an explicit rejection, although its HTTP body diagnostic reports only the JSON shape. The absence of a rejection marker in an HTTP timing event does not establish command acceptance or successful confirmation. Review the corresponding command outcome messages.

Error reasons are fixed categories: connect, http, body, json, timeout, or
cancelled. Requests cancelled before dispatch have no HTTP timing events.

Diagnostics exclude controller addresses, URL query strings, command payloads,
raw response contents, and underlying exception text. Normal accessory logs
include configured controller and zone names. Diagnostic observer exceptions
are ignored so they cannot change request outcomes or interrupt discovery.

Do not use the old `zone-trial-timing.mjs` preload with native diagnostics;
otherwise both layers emit timing logs. Keeping that untracked helper on disk
does not activate it.

### Shutdown behaviour

Shutdown stops command admission and cancels outstanding queued work. A terminal confirmation or failure message may still be emitted if its outcome was established immediately before shutdown, including when shutdown occurs during publication of the final controller state. Such a message reports an already established outcome. It does not indicate that another command was dispatched or that normal controller operation continued after shutdown.

Normal accessory and registration messages may include configured names and accessory UUIDs. Before sharing diagnostic logs publicly, remove personal names, locations and other identifying information. Include the relevant command and surrounding controller communication messages rather than publishing complete Homebridge logs or controller responses.

## Scope and validation

Diagnostics do not alter scheduling. Normal polling remains at 30 seconds;
confirmation retries busy or unchanged responses after one second and eligible
transient read failures after two seconds. See the
[coordinator timing policy](zone-control-design.md#rapid-changes-and-bounded-work)
for the separate queue, preflight and confirmation deadlines. Slower-controller
hardware qualification remains distinct from automated simulator evidence.

Automated tests cover timing sanitisation and failure categories, body-wait
duration, observer exceptions, default-off logging, accessory creation and
cache restoration, one summary per observed read, and accurate confirmation
messages during reversals, unchanged requests, rejection, and expiry.

The coordinator was tested on the maintainer's e-zone controller, including
rapid and multiple zone requests. Completed live debug/UI acceptance is recorded
in [package readiness](package-readiness.md#remaining-release-gates); it is no
longer a pending pre-merge check. These observations do not establish compatibility
with all Advantage Air controllers.

## Accessory registration and restoration

If Homebridge reports an accessory as unavailable during registration, look for
its family, name and UUID in the log. A failure while preparing a new accessory
locally allows one retry on a later eligible observation. If the registration
call throws, Homebridge may already have kept the accessory. The plugin blocks
that identity for the rest of the session and continues with its neighbours.
It also blocks conflicting restored objects and incompatible cached services.

Check the surrounding Homebridge errors, resolve the underlying problem and
restart the affected child bridge (or Homebridge if it runs there). Check that
the accessory appears once and responds. A successful controller poll alone
cannot confirm registration. If the problem persists, retain the diagnostic
and surrounding log lines for support. Leave the cache and pairing intact.

Handlers can operate only for the current plugin-owned accessory and binding.
Homebridge's public API supplies no confirmation of attachment to the intended
bridge or durable cache storage. A normal return or a single restoration
callback can therefore precede a host failure that the plugin cannot detect.
