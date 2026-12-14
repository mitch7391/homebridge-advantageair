import { registrations } from './registration.js';
import { canExcludeThing, ownsThingFamily, quarantineThing } from './thingExclusion.js';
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
    if (!ownsThingFamily(api, accessory, 'blind', true)) {
      quarantineThing(api, accessory);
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
    const policy = { blinds: true, overrides: this.overrides, qualifies: () => false };
    for (const thing of projection.things) {
      const uuid = this.api.hap.uuid.generate(thing.identity);
      if (registrations(this.accessories).unavailable(uuid)) {
        continue;
      }
      const cached = this.accessories.get(uuid);
      if (thing.status === 'excluded') {
        if (cached && canExcludeThing(this.api, state, projection, thing, cached, 'blind')) {
          this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [cached]);
          this.accessories.delete(uuid);
          this.handlers.delete(thing.identity);
        }
        continue;
      }
      if (cached && !ownsThingFamily(this.api, cached, 'blind')) {
        continue;
      }
      try {
        eligibleThingBlind(state, thing.identity, policy);
      } catch {
        continue;
      }
      const name = thing.observation?.name ?? 'Thing ' + thing.id;
      const binding = registrations(this.accessories).bind(this.api, uuid, name, 'Blind', (accessory, current) => {
        let changed = updateAccessoryInformation(this.api, accessory, state.data!.system.sysType);
        if (accessory.context.advantageAirBlind !== true) {
          accessory.context.advantageAirBlind = true;
          changed = true;
        }
        let handler = this.handlers.get(thing.identity);
        if (!handler) {
          const use = () => {
            if (this.stopped || !this.present.has(thing.identity) || !current()
              || !ownsThingFamily(this.api, accessory, 'blind')) {
              throw new ThingCommandError('Thing unavailable.');
            }
          };
          handler = new BlindAccessory(this.api, accessory, {
            read: target => {
              use(); return this.coordinator.readThingBlind(thing.identity, target);
            },
            write: open => {
              use(); this.coordinator.requestThingBlind(thing.identity, open);
            },
          });
        }
        changed = updateAccessoryName(this.api, accessory, name,
          [[accessory.getService(this.api.hap.Service.WindowCovering), name]]) || changed;
        if (cached && changed) {
          this.api.updatePlatformAccessories([accessory]);
        }
        return handler;
      });
      if (binding) {
        this.present.add(thing.identity);
        this.handlers.set(thing.identity, binding.handler);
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
