import { registrations } from './registration.js';
import { canExcludeThing, ownsThingFamily, quarantineThing } from './thingExclusion.js';
import { validateSystemData } from '../api/systemData.js';
import type { API, PlatformAccessory } from 'homebridge';
import type { ControllerPollState } from '../api/controllerPoller.js';
import type { ControllerCoordinator } from '../api/controllerCoordinator.js';
import { ThingCommandError } from '../api/thingCommand.js';
import { eligibleThingRelay } from '../api/thingRelayCommand.js';
import { configureThings } from '../discovery/configureThings.js';
import { PLATFORM_NAME, PLUGIN_NAME } from '../settings.js';
import { RelayAccessory } from './relayAccessory.js';
import { updateAccessoryName } from './accessoryName.js';
import { updateAccessoryInformation } from './accessoryInformation.js';

export class RelayManager {
  private readonly handlers = new Map<string, RelayAccessory>();
  private readonly present = new Set<string>();
  private stopped = false;
  private state: ControllerPollState = { lastAttemptFailed: false };
  private readonly owned = new Map<string, PlatformAccessory>();

  /** The platform policy calls this without recursion into the coordinator or any controller write. */
  qualifies(identity: string): boolean {
    const accessory = this.owned.get(identity);
    if (this.stopped || !this.present.has(identity) || !accessory || registrations(this.accessories).unavailable(accessory.UUID)
      || this.accessories.get(this.api.hap.uuid.generate(identity)) !== accessory || !ownsThingFamily(this.api, accessory, 'relay')) {
      return false;
    }
    try {
      eligibleThingRelay(this.state, identity, { relays: true, overrides: this.overrides, qualifies: key => key === identity });
      return true;
    } catch {
      return false;
    }
  }
  constructor(private readonly api: API, private readonly accessories: Map<string, PlatformAccessory>,
    private readonly coordinator: Pick<ControllerCoordinator, 'readThingRelay' | 'requestThingRelay'>,
    private readonly overrides: () => unknown) {}

  static prepareCachedAccessory(api: API, accessory: PlatformAccessory): void {
    if (accessory.context.advantageAirRelay !== true) {
      return;
    }
    if (!ownsThingFamily(api, accessory, 'relay', true)) {
      quarantineThing(api, accessory);
      return;
    }
    const unavailable = () => {
      throw new ThingCommandError('Waiting for Thing data.');
    };
    new RelayAccessory(api, accessory, { read: unavailable, write: unavailable }).update();
  }
  update(state: ControllerPollState): void {
    if (this.stopped) {
      return;
    }
    this.present.clear();
    this.state = state;
    try {
      validateSystemData(state.data);
    } catch {
      for (const handler of this.handlers.values()) {
        handler.update();
      }
      return;
    }
    const projection = configureThings(state, this.overrides());
    for (const thing of projection.things) {
      const uuid = this.api.hap.uuid.generate(thing.identity);
      if (registrations(this.accessories).unavailable(uuid)) {
        continue;
      }
      const cached = this.accessories.get(uuid);
      if (thing.status === 'excluded') {
        if (cached && canExcludeThing(this.api, state, projection, thing, cached, 'relay')) {
          this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [cached]);
          this.accessories.delete(uuid);
          this.handlers.delete(thing.identity);
          this.owned.delete(thing.identity);
        }
        continue;
      }
      if (cached && !ownsThingFamily(this.api, cached, 'relay')) {
        continue;
      }
      if (this.owned.has(thing.identity) && this.owned.get(thing.identity) !== cached) {
        continue;
      }
      try {
        eligibleThingRelay(state, thing.identity, { relays: true, overrides: this.overrides, qualifies: key => key === thing.identity });
      } catch {
        continue;
      }
      const name = thing.observation?.name ?? 'Thing ' + thing.id;
      const binding = registrations(this.accessories).bind(this.api, uuid, name, 'Relay', (accessory, current) => {
        let changed = updateAccessoryInformation(this.api, accessory, state.data!.system.sysType);
        if (accessory.context.advantageAirRelay !== true) {
          accessory.context.advantageAirRelay = true;
          changed = true;
        }
        let handler = this.handlers.get(thing.identity);
        if (!handler) {
          const use = () => {
            if (this.stopped || !this.present.has(thing.identity) || !current()
              || !ownsThingFamily(this.api, accessory, 'relay')) {
              throw new ThingCommandError('Thing unavailable.');
            }
          };
          handler = new RelayAccessory(this.api, accessory, {
            read: () => {
              use(); return this.coordinator.readThingRelay(thing.identity, true);
            },
            write: open => {
              use(); this.coordinator.requestThingRelay(thing.identity, open);
            },
          });
        }
        changed = updateAccessoryName(this.api, accessory, name,
          [[accessory.getService(this.api.hap.Service.Switch), name]]) || changed;
        if (cached && changed) {
          this.api.updatePlatformAccessories([accessory]);
        }
        return handler;
      });
      if (binding) {
        this.present.add(thing.identity);
        this.owned.set(thing.identity, binding.accessory);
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
