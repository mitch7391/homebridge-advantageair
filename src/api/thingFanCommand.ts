import { configureThings } from '../discovery/configureThings.js';
import type { ControllerPollState } from './controllerPoller.js';
import { validateSystemData } from './systemData.js';
import { denyThingCommands, thingPayload, ThingCommandError } from './thingCommand.js';
import type { ThingCommandPolicy, ThingEndpoint } from './thingCommand.js';

export interface ThingFanTarget {
  readonly identity: string;
  readonly name: string;
  readonly on: boolean;
  readonly raw: ThingEndpoint;
}

export function thingFanPayload(id: string, value: ThingEndpoint): string {
  thingPayload(id, value);
  return JSON.stringify({ [id]: { id, value } });
}

/** Only the current owner may use a freshly reported binary output. No override applies. */
export function eligibleThingFan(state: ControllerPollState, identity: string,
  policy: ThingCommandPolicy = denyThingCommands, now = Date.now()) {
  if (policy.qualifiesFan?.(identity) !== true || !state.data || state.lastAttemptFailed
    || !Number.isFinite(state.lastSuccessAt) || state.lastSuccessAt! > now || now - state.lastSuccessAt! >= 90000) {
    throw new ThingCommandError('Fresh fan data and fan ownership are required.');
  }
  validateSystemData(state.data);
  const projection = configureThings(state, undefined);
  const thing = projection.things.find(t => t.identity === identity);
  const raw = thing?.observation?.reported.value;
  if (!thing?.operational || thing.status !== 'automatic-candidate' || thing.observation?.capability !== 'fan-capable'
    || thing.observation.reported.channelDipState !== 9 || (raw !== 0 && raw !== 100)) {
    throw new ThingCommandError('Thing is not an eligible dedicated fan.');
  }
  return { id: thing.id, name: thing.observation.name ?? 'Thing ' + thing.id,
    reported: raw, on: raw === 100, physicalState: 'unknown' as const };
}

export function acceptThingFanTarget(state: ControllerPollState, identity: string, on: boolean,
  policy: ThingCommandPolicy = denyThingCommands, now = Date.now()): ThingFanTarget {
  if (typeof on !== 'boolean') {
    throw new ThingCommandError('Fan target must be boolean.');
  }
  const fan = eligibleThingFan(state, identity, policy, now);
  return Object.freeze({ identity, name: fan.name, on, raw: on ? 100 : 0 });
}

export function planThingFan(state: ControllerPollState, accepted: ThingFanTarget,
  policy: ThingCommandPolicy = denyThingCommands, now = Date.now()) {
  const fan = eligibleThingFan(state, accepted.identity, policy, now);
  if (typeof accepted.on !== 'boolean' || (accepted.on ? 100 : 0) !== accepted.raw) {
    throw new ThingCommandError('Invalid accepted fan endpoint.');
  }
  return { id: fan.id, unchanged: fan.reported === accepted.raw,
    matches: (observed: ControllerPollState) => eligibleThingFan(observed, accepted.identity, policy).reported === accepted.raw };
}
