import type { API, PlatformAccessory, Characteristic } from 'homebridge';
import type { ThingEndpoint } from '../api/thingCommand.js';

/** Endpoint feedback only; neither percentage positioning nor physical movement sensing. */
export class BlindAccessory {
  private readonly readings: Array<[Characteristic, () => number]> = [];
  constructor(private readonly api: API, accessory: PlatformAccessory,
    options: { read: (target: boolean) => ThingEndpoint; write: (endpoint: ThingEndpoint) => void }) {
    const { Service, Characteristic, Perms } = api.hap;
    const service = accessory.getService(Service.WindowCovering)
      ?? accessory.addService(Service.WindowCovering, accessory.displayName);
    for (const target of [false, true]) {
      const characteristic = service.getCharacteristic(target ? Characteristic.TargetPosition : Characteristic.CurrentPosition);
      const read = () => options.read(target);
      this.readings.push([characteristic, read]);
      characteristic.onGet(() => this.read(read));
      if (target) {
        characteristic.setProps({ minValue: 0, maxValue: 100, minStep: 100, validValues: [0, 100],
          perms: [...new Set([...characteristic.props.perms, Perms.WRITE_RESPONSE])] });
        characteristic.onSet(value => {
          if (value !== 0 && value !== 100) {
            throw new api.hap.HapStatusError(api.hap.HAPStatus.INVALID_VALUE_IN_REQUEST);
          }
          try {
            options.write(value);
            return read();
          } catch {
            throw this.unavailable();
          }
        });
      }
    }
    const positionState = service.getCharacteristic(Characteristic.PositionState);
    const readState = () => {
      options.read(false);
      // Required HAP compatibility convention, not evidence of physical stillness.
      return Characteristic.PositionState.STOPPED;
    };
    positionState.onGet(() => this.read(readState));
    this.readings.push([positionState, readState]);
  }
  private unavailable(): Error {
    return new this.api.hap.HapStatusError(this.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }
  private read(reader: () => number): number {
    try {
      return reader();
    } catch {
      throw this.unavailable();
    }
  }
  update(): void {
    for (const [characteristic, read] of this.readings) {
      try {
        characteristic.updateValue(read());
      } catch {
        characteristic.updateValue(this.unavailable());
      }
    }
  }
}
