import type { API, PlatformAccessory } from 'homebridge';
import { PLATFORM_NAME, PLUGIN_NAME } from '../settings.js';
import { quarantineThing } from './thingExclusion.js';

type Cache = Map<string, PlatformAccessory>;

// One lifecycle per platform cache, including the shared UUID namespace of all Things.
const registries = new WeakMap<Cache, Registrations>();

export function registrations(cache: Cache): Registrations {
  let registry = registries.get(cache);
  if (!registry) {
    registry = new Registrations(cache);
    registries.set(cache, registry);
  }
  return registry;
}

function families(api: API) {
  const { Switch, Lightbulb, GarageDoorOpener, WindowCovering, Fan, Valve, Thermostat, TemperatureSensor } = api.hap.Service;
  return {
    ZoneMotion: [api.hap.Service.MotionSensor],
    ThingFan: [Fan], Relay: [Switch], Blind: [WindowCovering], Garage: [GarageDoorOpener], Light: [Lightbulb], ThingLight: [Lightbulb],
    MyZone: [Switch], Thermostat: [Thermostat, Fan], ModeFan: [Fan], Timer: [Valve], Temperature: [TemperatureSensor],
    ZoneSwitch: [Switch, Lightbulb, Fan, TemperatureSensor], PercentageZone: [Lightbulb, Fan],
  };
}

type Family = keyof ReturnType<typeof families>;

/** Dedicated outputs share a service type with HVAC fans but never their cache ownership. */
export function ownsThingFan(api: API, accessory: PlatformAccessory): boolean {
  const { context, services } = accessory;
  const { Service, Characteristic } = api.hap;
  const fan = accessory.getService(Service.Fan);
  const mid = context.thingFanControllerId;
  const id = context.thingFanId;
  return context.advantageAirThingFan === true && typeof mid === 'string' && !!mid && mid.trim() === mid
    && typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)
    && accessory.UUID === api.hap.uuid.generate(JSON.stringify(['AdvantageAir', mid, 'thing', id]))
    && Object.keys(families(api)).every(key => key === 'ThingFan' || !context['advantageAir' + key])
    && services.length === 2 && !!accessory.getService(Service.AccessoryInformation)
    && !!fan && !fan.subtype && fan.characteristics.length === 2
    && fan.testCharacteristic(Characteristic.On) && fan.testCharacteristic(Characteristic.Name);
}

export function motionOwner(api: API, accessory: PlatformAccessory): string | undefined {
  const { context, services } = accessory;
  if (context.advantageAirZoneMotion !== true || typeof context.motionIdentity !== 'string'
    || Object.keys(context).some(k => k.startsWith('advantageAir') && k !== 'advantageAirZoneMotion')) {
    return;
  }
  try {
    const identity = context.motionIdentity;
    const [raw, suffix] = JSON.parse(identity);
    const [prefix, mid, uid, kind, key] = JSON.parse(raw);
    const sensor = accessory.getService(api.hap.Service.MotionSensor);
    const { Name, MotionDetected } = api.hap.Characteristic;
    if (prefix === 'AdvantageAir' && kind === 'zone' && suffix === 'zone-motion'
      && [mid, uid, key].every(v => typeof v === 'string' && v && v.trim() === v)
      && identity === JSON.stringify([JSON.stringify([prefix, mid, uid, kind, key]), suffix])
      && accessory.UUID === api.hap.uuid.generate(identity)
      && services.length === 2 && accessory.getService(api.hap.Service.AccessoryInformation)
      && sensor && !sensor.subtype && sensor.characteristics.length === 2
      && sensor.testCharacteristic(Name) && sensor.testCharacteristic(MotionDetected)
      && sensor.getCharacteristic(MotionDetected).props.perms.slice().sort().join() === 'ev,pr') {
      return mid;
    }
  } catch {
    // Malformed restored identity cannot establish ownership.
  }
}

function compatible(api: API, accessory: PlatformAccessory, family: Family): boolean {
  if (family === 'ZoneMotion') {
    return !!motionOwner(api, accessory);
  }
  if (family === 'ThingFan') {
    return ownsThingFan(api, accessory);
  }
  const services = families(api)[family];
  return accessory.services.every(service => service.UUID === api.hap.Service.AccessoryInformation.UUID
    || services.some(type => type.UUID === service.UUID));
}

class Registrations {
  private readonly blocked = new Set<string>();
  private readonly retry = new Set<string>();
  private readonly pending = new Set<string>();
  private readonly restored = new WeakMap<PlatformAccessory, Family>();
  private readonly active = new WeakMap<PlatformAccessory, object>();
  report?: (message: string) => void;

  constructor(private readonly cache: Cache) {}

  unavailable(uuid: string): boolean {
    return this.blocked.has(uuid) || this.pending.has(uuid);
  }

  private problem(uuid: string, name: string, family: string, stage: string, retry = false): void {
    if (this.blocked.has(uuid)) {
      return;
    }
    if (!retry) {
      this.blocked.add(uuid);
    }
    const advice = retry ? 'Will retry once on a subsequent observation.'
      : 'Accessory unavailable. Check Homebridge errors, resolve the conflict and restart the affected bridge.';
    try {
      this.report?.(`${family} "${name}" (${uuid}): ${stage}. ${advice}`);
    } catch {
      // Logging must not interrupt discovery of the next accessory.
    }
  }

  restore(api: API, accessory: PlatformAccessory): boolean {
    const { UUID: uuid, displayName: name, context } = accessory;
    const prior = this.cache.get(uuid);
    const claims = (Object.keys(families(api)) as Family[]).filter(key => key === 'ModeFan'
      ? context.advantageAirModeFan === 'vent' || context.advantageAirModeFan === 'dry'
      : context['advantageAir' + key] === true);
    const family = claims[0];
    if (prior === accessory) {
      return false;
    }
    if (prior || this.unavailable(uuid)) {
      this.problem(uuid, name, family ?? 'Accessory', 'Duplicate or conflicting cache claim, ownership uncertain');
      if (prior) {
        quarantineThing(api, prior);
      }
      quarantineThing(api, accessory);
      return false;
    }
    this.cache.set(uuid, accessory);
    const missingFanClaim = ('thingFanId' in context || 'thingFanControllerId' in context) && family !== 'ThingFan';
    const missingMotionClaim = ('motionIdentity' in context || 'advantageAirZoneMotion' in context) && family !== 'ZoneMotion';
    if (missingMotionClaim || missingFanClaim || claims.length > 1 || (family && !compatible(api, accessory, family))) {
      this.problem(uuid, name, claims.join('/'), 'Incompatible restored services or ownership');
      quarantineThing(api, accessory);
      return false;
    }
    if (family) {
      this.restored.set(accessory, family);
    }
    return true;
  }

  removeMotion(api: API, accessory: PlatformAccessory, handler: object): void {
    const uuid = accessory.UUID;
    if (this.unavailable(uuid) || this.cache.get(uuid) !== accessory || this.active.get(accessory) !== handler
      || !motionOwner(api, accessory)) {
      return;
    }
    this.pending.add(uuid);
    try {
      api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      if (!this.blocked.has(uuid) && this.cache.get(uuid) === accessory) {
        this.cache.delete(uuid);
        this.active.delete(accessory);
      }
    } catch {
      this.problem(uuid, accessory.displayName, 'ZoneMotion', 'Removal failed, host ownership uncertain');
    } finally {
      this.pending.delete(uuid);
    }
  }

  /** A normal synchronous return establishes plugin ownership only. Homebridge supplies no attachment or persistence receipt. */
  bind<T extends object>(api: API, uuid: string, name: string, family: Family,
    prepare: (accessory: PlatformAccessory, current: () => boolean) => T): { accessory: PlatformAccessory; handler: T } | undefined {
    if (this.unavailable(uuid)) {
      return;
    }
    const cached = this.cache.get(uuid);
    let accessory: PlatformAccessory;
    let handler: T;
    const current = () => handler !== undefined && !this.unavailable(uuid)
      && this.cache.get(uuid) === accessory && this.active.get(accessory) === handler;
    if (cached) {
      accessory = cached;
      const owner = this.restored.get(cached);
      if ((owner && owner !== family) || !compatible(api, cached, family)) {
        this.problem(uuid, name, family, 'Incompatible cached service ownership');
        quarantineThing(api, cached);
        return;
      }
      handler = prepare(accessory, current);
    } else {
      try {
        accessory = new api.platformAccessory(name, uuid);
        handler = prepare(accessory, current);
      } catch {
        const retry = !this.retry.has(uuid);
        this.retry.add(uuid);
        this.problem(uuid, name, family, 'Local preparation failed before registration', retry);
        return;
      }
      this.retry.delete(uuid);
      this.pending.add(uuid);
      try {
        api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      } catch {
        // The host may already have cached, attached or persisted this exact object.
        this.problem(uuid, name, family, 'Registration failed, host ownership uncertain');
        return;
      } finally {
        this.pending.delete(uuid);
      }
      if (this.blocked.has(uuid) || this.cache.has(uuid)) {
        this.problem(uuid, name, family, 'Conflicting ownership during registration');
        return;
      }
      this.cache.set(uuid, accessory);
    }
    this.active.set(accessory, handler);
    return { accessory, handler };
  }
}
