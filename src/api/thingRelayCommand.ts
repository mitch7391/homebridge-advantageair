import { configureThings } from '../discovery/configureThings.js';
import type { ControllerPollState } from './controllerPoller.js';
import { validateSystemData } from './systemData.js';
import { denyThingCommands, thingPayload, ThingCommandError } from './thingCommand.js';
import type { ThingCommandPolicy, ThingEndpoint } from './thingCommand.js';

export interface RelayTarget {
  readonly identity: string;
  readonly name: string;
  readonly on: boolean;
  readonly inverted: boolean;
  readonly raw: ThingEndpoint;
}

export function thingRelayPayload(id: string, value: ThingEndpoint): string {
  thingPayload(id, value); // Strict identifier and numeric endpoint validation before transport.
  return JSON.stringify({ [id]: { id, value } });
}

/** Protocol eligibility remains separate from the required identity-specific runtime ownership policy. */
export function eligibleThingRelay(state: ControllerPollState, identity: string,
  policy: ThingCommandPolicy = denyThingCommands, now = Date.now()) {
  if (policy.relays !== true || policy.qualifies(identity) !== true || !state.data || state.lastAttemptFailed
    || !Number.isFinite(state.lastSuccessAt) || state.lastSuccessAt! > now || now - state.lastSuccessAt! >= 90000) {
    throw new ThingCommandError('Fresh relay data and internal command policy are required.');
  }
  validateSystemData(state.data);
  const projection = configureThings(state, policy.overrides());
  const thing = projection.things.find(t => t.identity === identity);
  const raw = thing?.observation?.reported.value;
  if (projection.discovery.status !== 'present' || thing?.status !== 'automatic-candidate'
    || thing.observation?.capability !== 'relay-capable' || thing.observation.reported.channelDipState !== 8
    || thing.value.status !== 'valid' || (raw !== 0 && raw !== 100)) {
    throw new ThingCommandError('Relay is not eligible for this command.');
  }
  const inverted = thing.override?.invert === true;
  return { id: thing.id, name: thing.observation.name ?? 'Thing ' + thing.id, inverted,
    reported: raw as ThingEndpoint, on: (raw === 100) !== inverted, physicalState: 'unknown' as const };
}

export function acceptRelayTarget(state: ControllerPollState, identity: string, on: boolean,
  policy: ThingCommandPolicy = denyThingCommands, now = Date.now()): RelayTarget {
  if (typeof on !== 'boolean') {
    throw new ThingCommandError('Relay target must be boolean.');
  }
  const relay = eligibleThingRelay(state, identity, policy, now);
  return Object.freeze({ identity, name: relay.name, on, inverted: relay.inverted, raw: on !== relay.inverted ? 100 : 0 });
}

function validateAccepted(state: ControllerPollState, accepted: RelayTarget, policy: ThingCommandPolicy, now: number) {
  const relay = eligibleThingRelay(state, accepted.identity, policy, now);
  if (typeof accepted.on !== 'boolean' || relay.inverted !== accepted.inverted || (accepted.on !== relay.inverted ? 100 : 0) !== accepted.raw) {
    throw new ThingCommandError('Relay configuration changed the accepted endpoint.');
  }
  return relay;
}

export function planThingRelay(state: ControllerPollState, accepted: RelayTarget,
  policy: ThingCommandPolicy = denyThingCommands, now = Date.now()) {
  const relay = validateAccepted(state, accepted, policy, now);
  return { id: relay.id, raw: accepted.raw, unchanged: relay.reported === accepted.raw,
    matches: (observed: ControllerPollState): boolean => {
      return validateAccepted(observed, accepted, policy, Date.now()).reported === accepted.raw;
    } };
}
