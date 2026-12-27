import type { API, PlatformAccessory } from 'homebridge';
import type { MotionInventory } from '../discovery/discoverZoneMotion.js';
import { updateAccessoryInformation } from './accessoryInformation.js';
import { motionOwner, registrations } from './registration.js';
import { ZoneMotionAccessory } from './zoneMotionAccessory.js';

export class ZoneMotionManager {
  private readonly handlers = new Map<string, ZoneMotionAccessory>();
  private mid?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private generation = 0;
  private stopped = false;

  constructor(private readonly api: API, private readonly cache: Map<string, PlatformAccessory>) {}

  static prepareCachedAccessory(api: API, accessory: PlatformAccessory): void {
    const field = api.hap.Service.MotionSensor && accessory.getService(api.hap.Service.MotionSensor)
      ?.getCharacteristic(api.hap.Characteristic.MotionDetected);
    if (field) {
      const error = new api.hap.HapStatusError(api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
      field.onGet(() => {
        throw error;
      }).updateValue(error);
    }
  }

  private bind(identity: string, name: string, model: unknown): void {
    const uuid = this.api.hap.uuid.generate(identity);
    const result = registrations(this.cache).bind(this.api, uuid, name, 'ZoneMotion', (accessory, current) => {
      accessory.context.advantageAirZoneMotion = true;
      accessory.context.motionIdentity = identity;
      updateAccessoryInformation(this.api, accessory, model);
      return new ZoneMotionAccessory(this.api, accessory, current);
    });
    if (result) {
      this.handlers.set(identity, result.handler);
    }
  }

  // Called only on controller reads or failures. State-only changes never renew a sample.
  update(inventory?: MotionInventory, at?: number, model?: unknown): boolean {
    if (this.stopped) {
      return false;
    }
    if (inventory?.mid && !this.mid) {
      this.mid = inventory.mid;
      for (const accessory of this.cache.values()) {
        if (motionOwner(this.api, accessory) === this.mid) {
          this.bind(accessory.context.motionIdentity, accessory.displayName, model);
        }
      }
    }
    const accepted = inventory?.mid && inventory.mid === this.mid ? inventory : undefined;
    for (const [identity, zone] of accepted?.zones ?? []) {
      if (!this.handlers.has(identity)) {
        this.bind(identity, zone.name, model);
      }
    }
    for (const [identity, handler] of this.handlers) {
      const zone = accepted?.zones.get(identity);
      const { accessory } = handler;
      if (!handler.current() || motionOwner(this.api, accessory) !== this.mid) {
        handler.invalidate();
        continue;
      }
      if (!zone && accepted?.complete) {
        handler.invalidate();
        registrations(this.cache).removeMotion(this.api, accessory, handler);
        this.handlers.delete(identity);
        continue;
      }
      if (zone?.detected === undefined || at === undefined) {
        handler.invalidate();
      } else {
        handler.observe(zone.detected, at);
      }
      if (zone && accessory.displayName !== zone.name) {
        accessory.displayName = zone.name;
        accessory.getService(this.api.hap.Service.MotionSensor)!.updateCharacteristic(this.api.hap.Characteristic.Name, zone.name);
        updateAccessoryInformation(this.api, accessory, model, true);
      }
    }
    this.schedule();
    return this.handlers.size > 0;
  }

  private schedule(): void {
    clearTimeout(this.timer);
    const generation = ++this.generation;
    const next = Math.min(...Array.from(this.handlers.values(), handler => handler.expires));
    if (Number.isFinite(next) && !this.stopped) {
      this.timer = setTimeout(() => {
        if (generation !== this.generation || this.stopped) {
          return;
        }
        for (const handler of this.handlers.values()) {
          if (Number.isFinite(handler.expires) && (!handler.current() || handler.expires <= performance.now())) {
            handler.invalidate();
          }
        }
        this.schedule();
      }, Math.max(1, Math.ceil(next - performance.now())));
    }
  }

  stop(): void {
    this.stopped = true;
    ++this.generation;
    clearTimeout(this.timer);
    for (const handler of this.handlers.values()) {
      handler.invalidate();
    }
    this.handlers.clear();
  }
}
