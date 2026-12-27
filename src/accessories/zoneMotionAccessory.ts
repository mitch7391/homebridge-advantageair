import type { API, Characteristic, PlatformAccessory } from 'homebridge';

export class ZoneMotionAccessory {
  private readonly field: Characteristic;
  private value?: boolean;
  expires = Infinity;

  constructor(private readonly api: API, readonly accessory: PlatformAccessory, readonly current: () => boolean) {
    const sensor = accessory.getService(api.hap.Service.MotionSensor)
      ?? accessory.addService(api.hap.Service.MotionSensor, accessory.displayName);
    this.field = sensor.getCharacteristic(api.hap.Characteristic.MotionDetected);
    this.field.onGet(() => this.read());
    this.invalidate();
  }

  private error(): Error {
    return new this.api.hap.HapStatusError(this.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  private read(): boolean {
    if (!this.current() || this.value === undefined || performance.now() >= this.expires) {
      throw this.error();
    }
    return this.value;
  }

  observe(value: boolean, at: number): void {
    if (!this.current() || performance.now() >= at + 15000) {
      this.invalidate();
      return;
    }
    this.expires = at + 15000;
    if (this.value !== value) {
      this.value = value;
      this.field.updateValue(value);
    }
  }

  invalidate(): void {
    this.expires = Infinity;
    this.value = undefined;
    this.field.updateValue(this.error());
  }
}
