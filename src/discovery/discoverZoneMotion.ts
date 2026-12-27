import type { SystemData } from '../api/systemData.js';
import { discoverDevices } from './discoverDevices.js';

export function motionCapability(config: unknown): boolean | undefined {
  return typeof config === 'number' && Number.isInteger(config) && config >= 0 ? config >= 2 : undefined;
}

export function motionDetected(value: unknown): boolean | undefined {
  return value === 20 ? true : value === 21 || value === 22 ? false : undefined;
}

export interface MotionInventory {
  mid?: string;
  complete: boolean;
  zones: Map<string, { name: string; detected?: boolean }>;
}

export function discoverZoneMotion(data: SystemData): MotionInventory {
  const zones: MotionInventory['zones'] = new Map();
  try {
    const mid = typeof data.system.mid === 'string' && data.system.mid.trim();
    if (!mid) {
      return { complete: false, zones };
    }
    const units = Object.entries(data.aircons);
    let complete = data.system.noOfAircons === units.length
      && (data.system.hasAircons === undefined || data.system.hasAircons === (units.length > 0));
    const ids = units.map(([, ac]) => typeof ac.info.uid === 'string' && ac.info.uid.trim());
    for (const [key, ac] of units) {
      const uid = typeof ac.info.uid === 'string' && ac.info.uid.trim();
      if (!key.trim() || !uid || ids.indexOf(uid) !== ids.lastIndexOf(uid)) {
        complete = false;
        continue;
      }
      const entries = Object.values(ac.zones);
      if (ac.info.noOfZones !== entries.length) {
        complete = false;
      }
      // Isolate ambiguous units without discarding valid evidence on another unit.
      for (const device of discoverDevices({ system: data.system, aircons: { [key]: ac } })) {
        if (device.kind !== 'zone') {
          continue;
        }
        const zone = ac.zones[device.zoneKey];
        const capable = motionCapability(zone.motionConfig);
        const number = zone.number;
        if (!device.zoneKey.trim() || device.zoneKey.trim() !== device.zoneKey
          || typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1
          || entries.filter(other => other.number === number).length !== 1 || capable === undefined) {
          complete = false;
          continue;
        }
        if (capable) {
          zones.set(JSON.stringify([device.identity, 'zone-motion']), {
            name: device.name + ' Motion', detected: motionDetected(zone.motion),
          });
        }
      }
    }
    return { mid, complete, zones };
  } catch {
    return { complete: false, zones: new Map() };
  }
}
