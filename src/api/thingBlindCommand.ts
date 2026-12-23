import { configureThings } from '../discovery/configureThings.js';
import type { ControllerPollState } from './controllerPoller.js';
import { validateSystemData } from './systemData.js';
import { denyThingCommands, thingPayload, ThingCommandError } from './thingCommand.js';
import type { ThingCommandPolicy, ThingEndpoint } from './thingCommand.js';

export interface BlindTarget {
  readonly identity: string;
  readonly name: string;
  readonly dip: 1 | 2;
  readonly logical: ThingEndpoint;
  readonly inverted: boolean;
  readonly raw: ThingEndpoint;
}

export function blindEndpoint(value: unknown): ThingEndpoint {
  if (value !== 0 && value !== 100) {
    throw new ThingCommandError('Blind target must be a numeric endpoint.');
  }
  return value;
}

export function thingBlindPayload(id: string, value: ThingEndpoint): string {
  thingPayload(id, blindEndpoint(value)); // Reuse the established strict ID and endpoint boundary.
  return JSON.stringify({ [id]: { id, value } });
}

/** Protocol eligibility only. Does not change shared UI qualification or register accessories. */
export function eligibleThingBlind(state: ControllerPollState, identity: string, policy: ThingCommandPolicy = denyThingCommands) {
  const now = Date.now();
  if (policy.blinds !== true || !state.data || state.lastAttemptFailed || !Number.isFinite(state.lastSuccessAt)
    || state.lastSuccessAt! > now || now - state.lastSuccessAt! >= 90000) {
    throw new ThingCommandError('Fresh blind data and internal command policy are required.');
  }
  validateSystemData(state.data);
  const projection = configureThings(state, policy.overrides());
  const thing = projection.things.find(t => t.identity === identity);
  const dip = thing?.observation?.reported.channelDipState;
  if (projection.discovery.status !== 'present' || thing?.status !== 'automatic-candidate'
    || thing.observation?.capability !== 'blind-capable' || (dip !== 1 && dip !== 2) || thing.value.status !== 'valid') {
    throw new ThingCommandError('Blind is not eligible for this command.');
  }
  return { id: thing.id, name: thing.observation.name ?? 'Thing ' + thing.id, dip: dip as 1 | 2, inverted: thing.override?.invert === true,
    reported: blindEndpoint(thing.value.reportedValue), logical: blindEndpoint(thing.value.logicalValue), physicalState: 'unknown' as const };
}

function acceptedTarget(identity: string, logical: ThingEndpoint, blind: ReturnType<typeof eligibleThingBlind>): BlindTarget {
  return Object.freeze({ identity, name: blind.name, dip: blind.dip, logical, inverted: blind.inverted,
    raw: blind.inverted ? logical === 0 ? 100 : 0 : logical });
}

export function acceptBlindTarget(state: ControllerPollState, identity: string, logical: ThingEndpoint,
  policy: ThingCommandPolicy = denyThingCommands): BlindTarget {
  blindEndpoint(logical);
  const blind = eligibleThingBlind(state, identity, policy);
  return acceptedTarget(identity, logical, blind);
}


function validateAccepted(state: ControllerPollState, accepted: BlindTarget, policy: ThingCommandPolicy) {
  const blind = eligibleThingBlind(state, accepted.identity, policy);
  const current = acceptedTarget(accepted.identity, blindEndpoint(accepted.logical), blind);
  if (current.dip !== accepted.dip || current.inverted !== accepted.inverted || current.raw !== accepted.raw) {
    throw new ThingCommandError('Blind interpretation changed during the command.');
  }
  return blind;
}

export function planThingBlind(state: ControllerPollState, accepted: BlindTarget, policy: ThingCommandPolicy = denyThingCommands) {
  const blind = validateAccepted(state, accepted, policy);
  const matches = blind.reported === accepted.raw;
  return { id: blind.id, unchanged: accepted.dip === 1 && matches,
    ambiguousMatchInsufficient: accepted.dip === 2 && matches,
    matches: (observed: ControllerPollState): boolean => {
      return validateAccepted(observed, accepted, policy).reported === accepted.raw;
    } };
}
