import type { AirconData } from './systemData.js';
import type { ThermostatMode } from '../accessories/legacyState.js';

export class ThermostatCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ThermostatCommandError';
  }
}

export type ThermostatModePlan = {
  kind: 'unchanged';
  requestedMode: ThermostatMode;
} | {
  kind: 'command';
  requestedMode: ThermostatMode;
  patch: { info: { state: 'off' } | { state: 'on'; mode: 'heat' | 'cool' } };
};

export type ThermostatTemperaturePlan = {
  kind: 'unchanged';
  requestedTemperature: number;
} | {
  kind: 'command';
  requestedTemperature: number;
  patch: {
    info: { setTemp: number };
    zones?: Record<string, { setTemp: number }>;
  } | {
    info?: never;
    zones: Record<string, { setTemp: number }>;
  };
};

/** Plan against fresh, validated controller data; do not send or mutate it. */
export function planThermostatMode(aircon: AirconData, mode: ThermostatMode): ThermostatModePlan {
  if (mode !== 'off' && mode !== 'heat' && mode !== 'cool') {
    throw new ThermostatCommandError('Thermostat mode must be Off, Heat or Cool.');
  }
  const state = aircon.info.state;
  if (state !== 'on' && state !== 'off') {
    throw new ThermostatCommandError('Air conditioner power state is unavailable.');
  }

  if (mode === 'off') {
    // Explicit Off switches off the unit even if it is currently ventilating.
    // Do not use the thermostat display projection to decide this is a no-op.
    return state === 'off'
      ? { kind: 'unchanged', requestedMode: mode }
      : { kind: 'command', requestedMode: mode, patch: { info: { state: 'off' } } };
  }
  if (state === 'on' && aircon.info.mode === mode) {
    return { kind: 'unchanged', requestedMode: mode };
  }
  return {
    kind: 'command', requestedMode: mode,
    patch: { info: { state: 'on', mode } },
  };
}

/** Capability is independent of the current measurement, sensor error and damper state. */
export function temperatureZone(aircon: AirconData, key: string): boolean {
  const zone = aircon.zones[key];
  if (!zone || typeof zone.type !== 'number' || !Number.isInteger(zone.type) || zone.type < 0) {
    throw new ThermostatCommandError('Zone temperature-control capability is unavailable.');
  }
  if (zone.type === 0) {
    return false;
  }
  if (!/^z\d+$/.test(key)) {
    throw new ThermostatCommandError('Temperature-control zone addressing is invalid.');
  }
  return true;
}

export function validTarget(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 16 && value <= 32;
}

export function zoneTarget(aircon: AirconData, key: string): number {
  const zone = aircon.zones[key];
  if (!temperatureZone(aircon, key) || !validTarget(zone.setTemp)
    || typeof zone.number !== 'number' || !Number.isSafeInteger(zone.number) || zone.number <= 0
    || Object.values(aircon.zones).filter(other => other.number === zone.number).length !== 1) {
    throw new ThermostatCommandError('Individual zone target or address is unavailable.');
  }
  return zone.setTemp;
}

type TemperatureScope = { zoneKey: string } | { excluded: ReadonlySet<string> };

/** Omitted scope retains central propagation. Plan the complete intended set, including matching fields. */
export function planThermostatTemperature(
  aircon: AirconData, temperature: number, scope?: TemperatureScope,
): ThermostatTemperaturePlan {
  if (!validTarget(temperature)) {
    throw new ThermostatCommandError('Target temperature must be a whole number from 16 to 32 degrees Celsius.');
  }
  const { myZone, noOfZones } = aircon.info;
  if (typeof myZone !== 'number' || !Number.isSafeInteger(myZone) || myZone < 0) {
    throw new ThermostatCommandError('Temperature-control zone selection is unavailable.');
  }
  const entries = Object.entries(aircon.zones);
  if (noOfZones !== undefined && noOfZones !== entries.length) {
    throw new ThermostatCommandError('Temperature-control zone inventory is incomplete.');
  }
  const selected = myZone > 0 ? entries.filter(([, zone]) => zone.number === myZone) : entries;
  if (myZone > 0) {
    if (selected.length !== 1) {
      throw new ThermostatCommandError('The active myZone cannot be identified uniquely.');
    }
    if (!temperatureZone(aircon, selected[0][0])) {
      throw new ThermostatCommandError('The active myZone does not support temperature control.');
    }
  }

  if (scope && 'zoneKey' in scope) {
    const current = zoneTarget(aircon, scope.zoneKey);
    if (myZone === 0 || selected[0][0] !== scope.zoneKey) {
      return current === temperature ? { kind: 'unchanged', requestedTemperature: temperature } : {
        kind: 'command', requestedTemperature: temperature,
        patch: { zones: { [scope.zoneKey]: { setTemp: temperature } } },
      };
    }
    // A request for the active reference uses the same combined patch as a central request.
  }

  // Existing reference selection can preserve fractional controller targets.
  const observed = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 16 && value <= 32;
  if (!observed(aircon.info.setTemp)) {
    throw new ThermostatCommandError('Central target is unavailable.');
  }
  const targets: Record<string, { setTemp: number }> = {};
  let unchanged = aircon.info.setTemp === temperature;
  for (const [key, zone] of selected) {
    if (!temperatureZone(aircon, key) || (myZone === 0 && scope && 'excluded' in scope && scope.excluded.has(key))) {
      continue;
    }
    if (!observed(zone.setTemp)) {
      throw new ThermostatCommandError('A zone target is unavailable.');
    }
    targets[key] = { setTemp: temperature };
    unchanged = unchanged && zone.setTemp === temperature;
  }
  if (unchanged) {
    return { kind: 'unchanged', requestedTemperature: temperature };
  }
  return {
    kind: 'command', requestedTemperature: temperature,
    patch: {
      info: { setTemp: temperature },
      ...(Object.keys(targets).length > 0 ? { zones: targets } : {}),
    },
  };
}
