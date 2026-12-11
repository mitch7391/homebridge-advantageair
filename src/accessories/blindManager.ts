import { validateSystemData } from '../api/systemData.js';
import type { API, PlatformAccessory } from 'homebridge';
import type { ControllerPollState } from '../api/controllerPoller.js';
import type { ControllerCoordinator } from '../api/controllerCoordinator.js';
import { ThingCommandError } from '../api/thingCommand.js';
import { eligibleThingBlind } from '../api/thingBlindCommand.js';
import { configureThings } from '../discovery/configureThings.js';
import { PLATFORM_NAME, PLUGIN_NAME } from '../settings.js';
import { BlindAccessory } from './blindAccessory.js';
import { updateAccessoryName } from './accessoryName.js';
import { updateAccessoryInformation } from './accessoryInformation.js';

export class BlindManager {
  private readonly handlers = new Map<string, BlindAccessory>();
  private readonly present = new Set<string>();
  private stopped = false;
  constructor(private readonly api: API, private readonly accessories: Map<string, PlatformAccessory>,
    private readonly coordinator: Pick<ControllerCoordinator, 'readThingBlind' | 'requestThingBlind'>,
    private readonly overrides: () => unknown) {}

  static prepareCachedAccessory(api: API, accessory: PlatformAccessory): void {
    if (accessory.context.advantageAirBlind !== true) {
      return;
    }
    if (accessory.context.advantageAirThingLight === true || accessory.context.advantageAirGarage === true
      || accessory.context.advantageAirLight === true) {
      // Quarantine contradictory Things cache ownership without adding/removing services or markers.
      for (const type of [api.hap.Service.WindowCovering, api.hap.Service.Lightbulb, api.hap.Service.GarageDoorOpener]) {
        const service = accessory.getService(type);
        for (const characteristic of service?.characteristics ?? []) {
          if (characteristic.UUID === api.hap.Characteristic.Name.UUID
            || characteristic.UUID === api.hap.Characteristic.ConfiguredName.UUID) {
            continue;
          }
          const unavailable = () => {
            throw new api.hap.HapStatusError(api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
          };
          characteristic.onGet(unavailable).onSet(unavailable).updateValue(
            new api.hap.HapStatusError(api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE));
        }
      }
      return;
    }
    const unavailable = () => {
      throw new ThingCommandError('Waiting for Thing data.');
    };
    new BlindAccessory(api, accessory, { read: unavailable, write: unavailable }).update();
  }
  update(state: ControllerPollState): void {
    if (this.stopped) {
      return;
    }
    this.present.clear();
    try {
      validateSystemData(state.data);
    } catch {
      for (const handler of this.handlers.values()) {
        handler.update();
      }
      return;
    }
    const projection = configureThings(state, this.overrides());
    const now = Date.now();
    const exclusionEvidence = !state.lastAttemptFailed && Number.isFinite(state.lastSuccessAt)
      && state.lastSuccessAt! <= now && now - state.lastSuccessAt! < 90000
      && projection.discovery.status === 'present';
    // Runtime qualification is blind-specific; shared UI qualification is deferred to 3D.3.
    const policy = { blinds: true, overrides: this.overrides, qualifies: () => false };
    for (const thing of projection.things) {
      const uuid = this.api.hap.uuid.generate(thing.identity);
      const cached = this.accessories.get(uuid);
      if (thing.status === 'excluded' && thing.override?.type === undefined && exclusionEvidence
        && typeof state.data?.system.mid === 'string' && state.data.system.mid.trim() === thing.controllerId) {
        if (cached?.context.advantageAirBlind === true && cached.context.advantageAirThingLight !== true
          && cached.context.advantageAirGarage !== true && cached.context.advantageAirLight !== true) {
          this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [cached]);
          this.accessories.delete(uuid);
          this.handlers.delete(thing.identity);
        }
        continue;
      }
      if (cached && (cached.context.advantageAirBlind !== true || cached.context.advantageAirThingLight === true
        || cached.context.advantageAirGarage === true || cached.context.advantageAirLight === true)) {
        continue;
      }
      try {
        eligibleThingBlind(state, thing.identity, policy);
      } catch {
        continue;
      }
      const name = thing.observation?.name ?? 'Thing ' + thing.id;
      const accessory = cached ?? new this.api.platformAccessory(name, uuid);
      this.present.add(thing.identity);
      let changed = updateAccessoryInformation(this.api, accessory, state.data!.system.sysType);
      if (accessory.context.advantageAirBlind !== true) {
        accessory.context.advantageAirBlind = true;
        changed = true;
      }
      if (!this.handlers.has(thing.identity)) {
        const use = () => {
          if (this.stopped || !this.present.has(thing.identity)
            || accessory.context.advantageAirBlind !== true || accessory.context.advantageAirGarage === true
            || accessory.context.advantageAirThingLight === true || accessory.context.advantageAirLight === true) {
            throw new ThingCommandError('Thing unavailable.');
          }
        };
        this.handlers.set(thing.identity, new BlindAccessory(this.api, accessory, {
          read: target => {
            use(); return this.coordinator.readThingBlind(thing.identity, target);
          },
          write: open => {
            use(); this.coordinator.requestThingBlind(thing.identity, open);
          },
        }));
      }
      changed = updateAccessoryName(this.api, accessory, name,
        [[accessory.getService(this.api.hap.Service.WindowCovering), name]]) || changed;
      if (!cached) {
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.accessories.set(uuid, accessory);
      } else if (changed) {
        this.api.updatePlatformAccessories([accessory]);
      }
    }
    for (const handler of this.handlers.values()) {
      handler.update();
    }
  }
  stop(): void {
    this.stopped = true;
    this.present.clear();
    for (const handler of this.handlers.values()) {
      handler.update();
    }
  }
}
