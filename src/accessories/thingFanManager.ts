import type { API, PlatformAccessory } from 'homebridge';
import type { ControllerCoordinator } from '../api/controllerCoordinator.js';
import type { ControllerPollState } from '../api/controllerPoller.js';
import { validateSystemData } from '../api/systemData.js';
import { ThingCommandError } from '../api/thingCommand.js';
import { configureThings } from '../discovery/configureThings.js';
import { updateAccessoryInformation } from './accessoryInformation.js';
import { updateAccessoryName } from './accessoryName.js';
import { ownsThingFan, registrations } from './registration.js';
import { ThingFanAccessory } from './thingFanAccessory.js';

export class ThingFanManager {
  private readonly bindings = new Map<string, { accessory: PlatformAccessory; handler: ThingFanAccessory; current: () => boolean }>();
  private readonly present = new Set<string>();
  private stopped = false;

  constructor(private readonly api: API, private readonly accessories: Map<string, PlatformAccessory>,
    private readonly coordinator: Pick<ControllerCoordinator, 'readThingFan' | 'requestThingFan'>) {}

  static prepareCachedAccessory(api: API, accessory: PlatformAccessory): void {
    if (!ownsThingFan(api, accessory)) {
      return;
    }
    const unavailable = () => {
      throw new ThingCommandError('Waiting for dedicated fan data.');
    };
    new ThingFanAccessory(api, accessory, { read: unavailable, write: unavailable }).update();
  }

  qualifies(identity: string): boolean {
    const binding = this.bindings.get(identity);
    return !this.stopped && this.present.has(identity) && !!binding && binding.current()
      && binding.accessory.UUID === this.api.hap.uuid.generate(identity) && ownsThingFan(this.api, binding.accessory);
  }

  update(state: ControllerPollState): void {
    if (this.stopped) {
      return;
    }
    this.present.clear();
    try {
      this.discover(state);
    } finally {
      for (const { handler } of this.bindings.values()) {
        handler.update();
      }
    }
  }

  private discover(state: ControllerPollState): void {
    const at = state.lastSuccessAt;
    const now = Date.now();
    if (state.lastAttemptFailed || at === undefined || !Number.isFinite(at) || at > now || now - at >= 90000) {
      return;
    }
    try {
      validateSystemData(state.data);
    } catch {
      return;
    }
    for (const thing of configureThings(state, undefined).things) {
      if (!thing.operational || thing.observation?.capability !== 'fan-capable' || thing.observation.reported.channelDipState !== 9) {
        continue;
      }
      const { identity } = thing;
      const uuid = this.api.hap.uuid.generate(identity);
      const cached = this.accessories.get(uuid);
      const prior = this.bindings.get(identity);
      if ((cached && !ownsThingFan(this.api, cached)) || (prior && prior.accessory !== cached)) {
        continue;
      }
      const name = thing.observation.name ?? 'Thing ' + thing.id;
      let currentOwner: () => boolean;
      const binding = registrations(this.accessories).bind(this.api, uuid, name, 'ThingFan', (accessory, current) => {
        currentOwner = current;
        if (!cached) {
          accessory.context.advantageAirThingFan = true;
          accessory.context.thingFanControllerId = thing.controllerId;
          accessory.context.thingFanId = thing.id;
        }
        const infoChanged = updateAccessoryInformation(this.api, accessory, state.data!.system.sysType);
        const check = () => {
          if (!current() || !this.qualifies(identity)) {
            throw new ThingCommandError('Dedicated fan unavailable.');
          }
        };
        const handler = prior?.handler ?? new ThingFanAccessory(this.api, accessory, {
          read: () => {
            check();
            return this.coordinator.readThingFan(identity, true);
          },
          write: on => {
            check();
            this.coordinator.requestThingFan(identity, on);
          },
        });
        const renamed = updateAccessoryName(this.api, accessory, name, [[accessory.getService(this.api.hap.Service.Fan), name]]);
        if (cached && (infoChanged || renamed)) {
          this.api.updatePlatformAccessories([accessory]);
        }
        return handler;
      });
      if (binding) {
        this.bindings.set(identity, { ...binding, current: currentOwner! });
        this.present.add(identity);
      }
    }
  }

  stop(): void {
    this.stopped = true;
    this.present.clear();
    for (const { handler } of this.bindings.values()) {
      handler.update();
    }
  }
}
