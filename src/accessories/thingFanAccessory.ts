import type { API, PlatformAccessory, Characteristic } from 'homebridge';

/** Presents the eligible pending request or reported fan output. Physical state is unknown. */
export class ThingFanAccessory {
  private readonly on: Characteristic;
  constructor(private readonly api: API, accessory: PlatformAccessory,
    private readonly options: { read: () => boolean; write: (on: boolean) => void }) {
    const service = accessory.getService(api.hap.Service.Fan) ?? accessory.addService(api.hap.Service.Fan, accessory.displayName);
    this.on = service.getCharacteristic(api.hap.Characteristic.On);
    this.on.setProps({ perms: [...new Set([...this.on.props.perms, api.hap.Perms.WRITE_RESPONSE])] });
    this.on.onGet(() => {
      try {
        return options.read();
      } catch {
        throw this.unavailable();
      }
    }).onSet(value => {
      if (typeof value !== 'boolean') {
        throw new api.hap.HapStatusError(api.hap.HAPStatus.INVALID_VALUE_IN_REQUEST);
      }
      try {
        options.write(value);
        return options.read();
      } catch {
        throw this.unavailable();
      }
    });
  }
  private unavailable(): Error {
    return new this.api.hap.HapStatusError(this.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }
  update(): void {
    try {
      this.on.updateValue(this.options.read());
    } catch {
      this.on.updateValue(this.unavailable());
    }
  }
}
