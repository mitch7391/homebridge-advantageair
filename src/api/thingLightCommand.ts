import { configureThings } from '../discovery/configureThings.js';
import type { ControllerPollState } from './controllerPoller.js';
import { lightId, lightBrightness, LightCommandError } from './lightCommand.js';
import type { ThingCommandPolicy } from './thingCommand.js';
import { validateSystemData } from './systemData.js';

export function thingLightPayload(id: string, value: number): string {
  lightId(id);
  lightBrightness(value);
  return JSON.stringify({ [id]: { id, value } });
}

export function eligibleThingLight(state: ControllerPollState, identity: string, policy: ThingCommandPolicy) {
  if (policy.lighting !== true || !state.data || state.lastAttemptFailed || state.lastSuccessAt === undefined || !Number.isFinite(state.lastSuccessAt)
    || Date.now() < state.lastSuccessAt || Date.now() - state.lastSuccessAt >= 90000) {
    throw new LightCommandError('Fresh Things lighting data is unavailable.');
  }
  validateSystemData(state.data);
  const thing = configureThings(state, policy.overrides()).things.find(t => t.identity === identity);
  const capability = thing?.observation?.capability;
  if (!thing?.operational || thing.value.status !== 'valid'
    || (capability !== 'on-off-light-capable' && capability !== 'dimmable-light-capable')) {
    throw new LightCommandError('Thing is not eligible for lighting.');
  }
  return { id: thing.id, identity, name: thing.observation?.name ?? 'Thing ' + thing.id,
    capability: capability === 'dimmable-light-capable' ? 'dimmer' as const : 'relay' as const,
    on: thing.value.reportedValue > 0, brightness: thing.value.reportedValue };
}

export function planThingLight(state: ControllerPollState, identity: string, value: number,
  capability: 'relay' | 'dimmer', policy: ThingCommandPolicy) {
  lightBrightness(value);
  const light = eligibleThingLight(state, identity, policy);
  if (light.capability !== capability || (capability === 'relay' && value !== 0 && value !== 100)) {
    throw new LightCommandError('Things lighting capability changed or target is invalid.');
  }
  return { id: light.id, unchanged: light.brightness === value,
    matches: (current: ControllerPollState) => {
      const observed = eligibleThingLight(current, identity, policy);
      if (observed.capability !== capability) {
        throw new LightCommandError('Things lighting capability changed.');
      }
      return observed.brightness === value;
    } };
}
