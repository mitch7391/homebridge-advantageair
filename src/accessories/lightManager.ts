import { registrations } from './registration.js';
import { configureThings } from '../discovery/configureThings.js';
import { eligibleThingLight } from '../api/thingLightCommand.js';
import type { API, PlatformAccessory } from 'homebridge';
import type { ControllerPollState } from '../api/controllerPoller.js';
import type { ControllerCoordinator } from '../api/controllerCoordinator.js';
import { LightCommandError, observeLights } from '../api/lightCommand.js';
import { PLATFORM_NAME, PLUGIN_NAME } from '../settings.js';
import { LightAccessory } from './lightAccessory.js';
import { updateAccessoryName } from './accessoryName.js';
import { updateAccessoryInformation } from './accessoryInformation.js';
import { canExcludeThing, ownsThingFamily, quarantineThing } from './thingExclusion.js';

export class LightManager {
  private readonly handlers = new Map<string, LightAccessory>();
  private readonly warned = new Set<string>();
  private present = new Set<string>();
  private stopped = false;
  constructor(private readonly api: API, private readonly accessories: Map<string, PlatformAccessory>,
    private readonly coordinator: Pick<ControllerCoordinator, 'readLight' | 'requestLight'>
    & Partial<Pick<ControllerCoordinator, 'readThingLight' | 'requestThingLight'>>,
    private readonly exclusions: Set<string>, private readonly warn: (message: string) => void,
    private readonly overrides: () => unknown = () => undefined) {}

  static prepareCachedAccessory(api: API, accessory: PlatformAccessory): void {
    if ((accessory.context.advantageAirLight !== true && accessory.context.advantageAirThingLight !== true)
      || accessory.context.advantageAirGarage === true || accessory.context.advantageAirBlind === true) {
      return;
    }
    if (accessory.context.advantageAirThingFan === true || accessory.context.advantageAirRelay === true
      || (accessory.context.advantageAirThingLight === true && !ownsThingFamily(api, accessory, 'light', true))) {
      quarantineThing(api, accessory);
      return;
    }
    const unavailable = () => {
      throw new LightCommandError('Waiting for light data.');
    };
    new LightAccessory(api, accessory, accessory.context.lightDimmer === true,
      { read: unavailable, write: unavailable }).update();
  }

  update(state: ControllerPollState): void {
    if (this.stopped) {
      return;
    }
    // Failed reads must not keep a Things-lighting handler serving last-good data.
    for (const identity of this.present) {
      if (JSON.parse(identity)[2] === 'thing') {
        this.present.delete(identity);
      }
    }
    if (state.data && state.data.system && !state.lastAttemptFailed) {
      this.present.clear();
      const warning = (message: string) => {
        if (!this.warned.has(message) && this.warned.size < 256) {
          this.warned.add(message);
          this.warn(message);
        }
      };
      // Explicit exclusions also apply when an excluded output is temporarily absent.
      const mid = state.data.system.mid;
      if (typeof mid === 'string' && mid.trim()) {
        for (const id of this.exclusions) {
          const identity = JSON.stringify(['AdvantageAir', mid.trim(), 'light', id]);
          const uuid = this.api.hap.uuid.generate(identity);
          if (registrations(this.accessories).unavailable(uuid)) {
            continue;
          }
          const cached = this.accessories.get(uuid);
          if (cached?.context.advantageAirLight === true && cached.context.advantageAirBlind !== true) {
            this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [cached]);
            this.accessories.delete(uuid);
            this.handlers.delete(identity);
          }
        }
      }
      const policy = { lighting: true, overrides: this.overrides, qualifies: () => false };
      const projection = configureThings(state, this.overrides());
      const things = projection.things;
      for (const thing of things) {
        if (thing.status !== 'excluded' || typeof mid !== 'string' || thing.controllerId !== mid.trim()) {
          continue;
        }
        const uuid = this.api.hap.uuid.generate(thing.identity);
        if (registrations(this.accessories).unavailable(uuid)) {
          continue;
        }
        const cached = this.accessories.get(uuid);
        if (cached && canExcludeThing(this.api, state, projection, thing, cached, 'light')) {
          this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [cached]);
          this.accessories.delete(uuid);
          this.handlers.delete(thing.identity);
        }
      }
      const observations = observeLights(state.data, warning).map(light => ({ ...light, thing: false }));
      for (const thing of things) {
        try {
          observations.push({ ...eligibleThingLight(state, thing.identity, policy), thing: true });
        } catch {
          // Unsupported, absent and ambiguous Things retain cached accessories unavailable.
        }
      }
      for (const light of observations) {
        const uuid = this.api.hap.uuid.generate(light.identity);
        if (registrations(this.accessories).unavailable(uuid)) {
          continue;
        }
        const cached = this.accessories.get(uuid);
        if (!light.thing && this.exclusions.has(light.id)) {
          if (cached?.context.advantageAirLight === true && cached.context.advantageAirBlind !== true) {
            this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [cached]);
            this.accessories.delete(uuid);
            this.handlers.delete(light.identity);
          }
          continue;
        }
        if (cached && ((light.thing && !ownsThingFamily(this.api, cached, 'light')) || cached.context.advantageAirRelay === true
          || cached.context.advantageAirThingFan === true
          || cached.context.advantageAirGarage === true || cached.context.advantageAirBlind === true
          || (light.thing ? cached.context.advantageAirThingLight !== true : cached.context.advantageAirLight !== true))) {
          warning('Incompatible cached accessory retained unavailable.');
          continue;
        }
        const prior = cached?.context.lightDimmer;
        if ((prior === true && light.capability === 'relay') || (prior === false && light.capability === 'dimmer')) {
          warning(`Light ${light.id} capability conflicts with its established capability; accessory retained unavailable.`);
          continue;
        }
        const dimmer = prior === true || light.capability === 'dimmer';
        const family = light.thing ? 'ThingLight' : 'Light';
        const binding = registrations(this.accessories).bind(this.api, uuid, light.name, family, (accessory, current) => {
          let changed = updateAccessoryInformation(this.api, accessory, state.data!.system.sysType);
          const marker = light.thing ? 'advantageAirThingLight' : 'advantageAirLight';
          if (accessory.context[marker] !== true) {
            accessory.context[marker] = true;
            // Unknown evidence must not permanently prevent later positive dimmer discovery.
            accessory.context.lightDimmer = light.capability === 'unknown' ? undefined : dimmer;
            changed = true;
          } else if (prior === undefined && light.capability !== 'unknown') {
            accessory.context.lightDimmer = dimmer;
            changed = true;
          }
          let handler = this.handlers.get(light.identity);
          if (!handler || (prior === undefined && dimmer)) {
            const use = () => {
              if (this.stopped || !this.present.has(light.identity) || !current()
                || (light.thing && !ownsThingFamily(this.api, accessory, 'light'))) {
                throw new LightCommandError('Light unavailable.');
              }
            };
            handler = new LightAccessory(this.api, accessory, dimmer, {
              read: field => {
                use(); return light.thing ? this.coordinator.readThingLight!(light.identity, field) : this.coordinator.readLight(light.identity, field);
              },
              write: (field, value) => {
                use();
                if (light.thing) {
                  this.coordinator.requestThingLight!(light.identity, field, value);
                } else {
                  this.coordinator.requestLight(light.identity, field, value);
                }
              },
            });
          }
          changed = updateAccessoryName(this.api, accessory, light.name,
            [[accessory.getService(this.api.hap.Service.Lightbulb), light.name]]) || changed;
          if (cached && changed) {
            this.api.updatePlatformAccessories([accessory]);
          }
          return handler;
        });
        if (binding) {
          this.handlers.set(light.identity, binding.handler);
          this.present.add(light.identity);
        }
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
