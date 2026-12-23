import { registrations } from './registration.js';
import { airconAccessoryName, updateAccessoryName } from './accessoryName.js';
import type { HomeNameResolver } from '../discovery/homeNames.js';
import { updateAccessoryInformation } from './accessoryInformation.js';
import { FanSpeedAccessory } from './fanSpeedAccessory.js';
import type { API, PlatformAccessory } from 'homebridge';
import type { ControllerPollState } from '../api/controllerPoller.js';
import type { ControllerCoordinator } from '../api/controllerCoordinator.js';
import { ThermostatCommandError } from '../api/thermostatCommand.js';
import { discoverDevices } from '../discovery/discoverDevices.js';
import { ThermostatAccessory } from './thermostatAccessory.js';
import { DuplicateControllerError } from './zoneTemperatureManager.js';

type ThermostatController = Pick<ControllerCoordinator,
  'readThermostatCurrentMode' | 'readThermostatCurrentTemperature'
  | 'readThermostatMode' | 'readThermostatTemperature'
  | 'requestThermostatMode' | 'requestThermostatTemperature' | 'readFanSpeed' | 'requestFanSpeed'>;

export class ThermostatManager {
  private static readonly owners = new WeakMap<API, Map<string, ThermostatManager>>();
  private readonly handlers = new Map<string, { update: () => void }>();
  private present = new Set<string>();
  private stopped = false;

  constructor(
    private readonly api: API,
    private readonly accessories: Map<string, PlatformAccessory>,
    private readonly coordinator: ThermostatController,
    private readonly warn: (message: string) => void,
    private readonly onCreated?: (name: string) => void,
    private readonly resolveHomeName?: HomeNameResolver,
  ) {}

  static prepareCachedAccessory(api: API, accessory: PlatformAccessory): void {
    if (accessory.context.advantageAirThermostat !== true) {
      return;
    }
    const unavailable = () => {
      throw new ThermostatCommandError('Waiting for valid controller data.');
    };
    new ThermostatAccessory(api, accessory, {
      getCurrentMode: unavailable, getTargetMode: unavailable,
      getCurrentTemperature: unavailable, getTargetTemperature: unavailable,
      setTargetMode: unavailable, setTargetTemperature: unavailable,
      warn: () => undefined,
    }).update();
    // Reuse the stable subtype on restored accessories; never expose cached speed.
    if (accessory.getServiceById(api.hap.Service.Fan, 'fan-speed')) {
      new FanSpeedAccessory(api, accessory, unavailable, unavailable, () => undefined).update();
    }
  }

  update(state: ControllerPollState): void {
    if (this.stopped) {
      return;
    }
    try {
      if (!state.data || state.lastAttemptFailed) {
        return;
      }
      const devices = discoverDevices(state.data).filter(device => device.kind === 'aircon');
      if (devices.length > 0) {
        const id = (state.data.system.mid as string).trim();
        let owners = ThermostatManager.owners.get(this.api);
        if (!owners) {
          owners = new Map();
          ThermostatManager.owners.set(this.api, owners);
        }
        const owner = owners.get(id);
        if (owner && owner !== this) {
          throw new DuplicateControllerError();
        }
        owners.set(id, this);
      }
      this.present = new Set(devices.map(device => device.identity));
      for (const device of devices) {
        const identity = device.identity;
        const uuid = this.api.hap.uuid.generate(JSON.stringify([identity, 'thermostat']));
        const cached = this.accessories.get(uuid);
        const name = airconAccessoryName(this.resolveHomeName, identity, device.name, '', cached);
        if (name === undefined) {
          continue;
        }
        const rename = (accessory: PlatformAccessory) =>
          (!this.resolveHomeName || this.resolveHomeName(identity) !== undefined) && updateAccessoryName(this.api, accessory, name, [
            [accessory.getService(this.api.hap.Service.Thermostat), name],
            [accessory.getServiceById(this.api.hap.Service.Fan, 'fan-speed'), `${name} FanSpeed`],
          ]);
        if (this.handlers.has(identity)) {
          if (cached) {
            const renamed = rename(cached);
            const metadataChanged = updateAccessoryInformation(this.api, cached, state.data.system.sysType);
            if (renamed || metadataChanged) {
              this.api.updatePlatformAccessories([cached]);
            }
          }
          continue;
        }
        const binding = registrations(this.accessories).bind(this.api, uuid, name, 'Thermostat', (accessory, current) => {
          const use = <T>(operation: () => T): T => {
            if (!current() || this.stopped || !this.present.has(identity)) {
              throw new ThermostatCommandError('The air conditioner is unavailable.');
            }
            return operation();
          };
          const handler = new ThermostatAccessory(this.api, accessory, {
            getCurrentMode: () => use(() => this.coordinator.readThermostatCurrentMode(identity)),
            getTargetMode: () => use(() => this.coordinator.readThermostatMode(identity)),
            getCurrentTemperature: () => use(() => this.coordinator.readThermostatCurrentTemperature(identity)),
            getTargetTemperature: () => use(() => this.coordinator.readThermostatTemperature(identity)),
            setTargetMode: mode => use(() => this.coordinator.requestThermostatMode(identity, mode)),
            setTargetTemperature: temperature => use(() => this.coordinator.requestThermostatTemperature(identity, temperature)),
            warn: this.warn,
          });
          const needsFan = !accessory.getServiceById(this.api.hap.Service.Fan, 'fan-speed');
          const fan = new FanSpeedAccessory(this.api, accessory,
            () => use(() => this.coordinator.readFanSpeed(identity)),
            percentage => use(() => this.coordinator.requestFanSpeed(identity, percentage)), this.warn);
          const namesChanged = rename(accessory);
          const metadataChanged = updateAccessoryInformation(this.api, accessory, state.data!.system.sysType);
          const needsMarker = accessory.context.advantageAirThermostat !== true;
          accessory.context.advantageAirThermostat = true;
          if (cached && (needsMarker || needsFan || metadataChanged || namesChanged)) {
            this.api.updatePlatformAccessories([accessory]);
          }
          return { update: () => {
            handler.update();
            fan.update();
          } };
        });
        if (!binding) {
          continue;
        }
        this.handlers.set(identity, binding.handler);
        if (!cached) {
          try {
            this.onCreated?.(binding.accessory.displayName);
          } catch {
            // A logging failure must not interrupt discovery.
          }
        }
      }
    } catch (error) {
      this.present.clear();
      throw error;
    } finally {
      this.updateHandlers();
    }
  }

  stop(): void {
    this.stopped = true;
    this.present.clear();
    this.updateHandlers();
  }

  private updateHandlers(): void {
    for (const handler of this.handlers.values()) {
      handler.update();
    }
  }
}
