import type { API, PlatformAccessory } from 'homebridge';
import type { ControllerPollState } from '../api/controllerPoller.js';
import { validateSystemData } from '../api/systemData.js';
import type { ConfiguredThing, ConfiguredThings } from '../discovery/configureThings.js';

export type ThingFamily = 'garage' | 'light' | 'blind' | 'relay';

/** Cache ownership is determined by both markers and actual services, never a reported capability change. */
export function ownsThingFamily(api: API, accessory: PlatformAccessory, family: ThingFamily, allowMissingService = false): boolean {
  const markers = { garage: 'advantageAirGarage', light: 'advantageAirThingLight', blind: 'advantageAirBlind', relay: 'advantageAirRelay' };
  const services = { garage: api.hap.Service.GarageDoorOpener, light: api.hap.Service.Lightbulb,
    blind: api.hap.Service.WindowCovering, relay: api.hap.Service.Switch };
  return accessory.context.advantageAirThingFan !== true
    && accessory.context[markers[family]] === true && accessory.context.advantageAirLight !== true
    && Object.entries(markers).every(([key, marker]) => key === family || accessory.context[marker] !== true)
    && (allowMissingService || !!accessory.getService(services[family]))
    && accessory.services.every(service => service.UUID === api.hap.Service.AccessoryInformation.UUID || service.UUID === services[family].UUID);
}

/** Removal authority only. Commands and controller ownership remain independently guarded. */
export function canExcludeThing(api: API, state: ControllerPollState, projection: ConfiguredThings,
  thing: ConfiguredThing, accessory: PlatformAccessory | undefined, family: ThingFamily): boolean {
  try {
    validateSystemData(state.data);
  } catch {
    return false;
  }
  const now = Date.now();
  if (state.lastAttemptFailed || !Number.isFinite(state.lastSuccessAt) || state.lastSuccessAt! > now
    || now - state.lastSuccessAt! >= 90000 || projection.discovery.status !== 'present'
    || thing.status !== 'excluded' || thing.override?.disabled !== true
    || typeof state.data!.system.mid !== 'string' || state.data!.system.mid.trim() !== thing.controllerId
    || !accessory || accessory.UUID !== api.hap.uuid.generate(thing.identity)) {
    return false;
  }
  if (!ownsThingFamily(api, accessory, family)) {
    return false;
  }
  const capability = thing.observation?.capability;
  if (family === 'garage') {
    return !thing.observation || capability === 'garage-gate-capable';
  }
  if (thing.override.type !== undefined) {
    return false;
  }
  if (family === 'blind' || family === 'relay') {
    return !thing.observation || capability === (family === 'blind' ? 'blind-capable' : 'relay-capable');
  }
  return !thing.observation || (capability === 'on-off-light-capable' && accessory.context.lightDimmer !== true)
    || (capability === 'dimmable-light-capable' && accessory.context.lightDimmer !== false);
}

/** Fault existing operational services without changing cache identity, topology or markers. */
export function quarantineThing(api: API, accessory: PlatformAccessory): void {
  for (const service of accessory.services) {
    if (service.UUID === api.hap.Service.AccessoryInformation.UUID) {
      continue;
    }
    for (const characteristic of service.characteristics) {
      if (characteristic.UUID === api.hap.Characteristic.Name.UUID || characteristic.UUID === api.hap.Characteristic.ConfiguredName.UUID) {
        continue;
      }
      const unavailable = () => {
        throw new api.hap.HapStatusError(api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
      };
      characteristic.onGet(unavailable).onSet(unavailable).updateValue(new api.hap.HapStatusError(api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE));
    }
  }
}
