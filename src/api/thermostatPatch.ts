import type { AirconData } from './systemData.js';
import { temperatureZone, ThermostatCommandError, validTarget } from './thermostatCommand.js';
import type { ThermostatModePlan, ThermostatTemperaturePlan } from './thermostatCommand.js';

export type ThermostatPatch = Extract<ThermostatModePlan | ThermostatTemperaturePlan, { kind: 'command' }>['patch'];

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Transport accepts only the exact shapes produced by the thermostat planners. */
export function validateThermostatPatch(value: unknown): asserts value is ThermostatPatch {
  const invalid = () => {
    throw new ThermostatCommandError('Invalid thermostat command.');
  };
  if (!object(value) || Object.keys(value).some(key => key !== 'info' && key !== 'zones')) {
    return invalid();
  }
  if (!Object.hasOwn(value, 'info')) {
    if (!object(value.zones) || Object.keys(value.zones).length !== 1) {
      return invalid();
    }
    const [key, zone] = Object.entries(value.zones)[0];
    if (!/^z\d+$/.test(key) || !object(zone) || Object.keys(zone).length !== 1
      || !Object.hasOwn(zone, 'setTemp') || !validTarget(zone.setTemp)) {
      return invalid();
    }
    return;
  }
  if (!object(value.info)) {
    return invalid();
  }
  const info = value.info;
  const keys = Object.keys(info);
  if (Object.hasOwn(info, 'setTemp')) {
    const temperature = info.setTemp;
    if (keys.length !== 1 || !validTarget(temperature)) {
      return invalid();
    }
    if (Object.hasOwn(value, 'zones')) {
      if (!object(value.zones) || Object.keys(value.zones).length === 0) {
        return invalid();
      }
      for (const [key, zone] of Object.entries(value.zones)) {
        if (!/^z\d+$/.test(key) || !object(zone) || Object.keys(zone).length !== 1
          || !Object.hasOwn(zone, 'setTemp') || zone.setTemp !== temperature) {
          return invalid();
        }
      }
    }
    return;
  }
  if (Object.hasOwn(value, 'zones')) {
    return invalid();
  }
  if (keys.length === 1 && Object.hasOwn(info, 'state') && info.state === 'off') {
    return;
  }
  if (keys.length === 2 && Object.hasOwn(info, 'state') && Object.hasOwn(info, 'mode')
    && info.state === 'on' && (info.mode === 'heat' || info.mode === 'cool')) {
    return;
  }
  invalid();
}

/** Bind confirmation to the selection and zone addresses used for this write. */
export function temperatureConfirmation(
  before: AirconData,
  patch: Extract<ThermostatTemperaturePlan, { kind: 'command' }>['patch'],
): (current: AirconData) => boolean {
  const myZone = before.info.myZone;
  const activeKey = typeof myZone === 'number' && myZone > 0
    ? Object.keys(before.zones).find(key => before.zones[key].number === myZone) : undefined;
  const central = patch.info?.setTemp;
  const targets = Object.entries(patch.zones ?? {}).map(([key, { setTemp }]) => ({
    key, number: before.zones[key].number, setTemp,
  }));
  return current => {
    if (current.info.myZone !== myZone) {
      throw new ThermostatCommandError('The myZone selection changed while confirming the temperature.');
    }
    if (activeKey && (Object.values(current.zones).filter(zone => zone.number === myZone).length !== 1
      || current.zones[activeKey]?.number !== myZone || !temperatureZone(current, activeKey))) {
      throw new ThermostatCommandError('The active myZone became ambiguous while confirming the temperature.');
    }
    for (const { key, number } of targets) {
      const zone = current.zones[key];
      if (!zone || zone.number !== number || !temperatureZone(current, key)
        || (central === undefined && Object.values(current.zones).filter(item => item.number === number).length !== 1)) {
        throw new ThermostatCommandError('A temperature target zone changed or became unavailable.');
      }
    }
    return (central === undefined || current.info.setTemp === central)
      && targets.every(({ key, setTemp }) => current.zones[key].setTemp === setTemp);
  };
}
