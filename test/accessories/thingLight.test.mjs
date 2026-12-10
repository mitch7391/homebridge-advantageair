import '../helpers/coordinatorClock.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL, URL } from 'node:url';
import { AdvantageAirPlatform } from '../../dist/platform.js';
import { LightManager } from '../../dist/accessories/lightManager.js';
const require = createRequire(import.meta.url);
const { HomebridgeAPI } = await import(new URL('./api.js', pathToFileURL(require.resolve('homebridge'))).href);
const fixture = () => JSON.parse(fs.readFileSync(new URL('../../dev/lab/fixtures/myplace-extras.json', import.meta.url)));
const flush = async () => {
  for (let i = 0; i < 100; i++) {
    await Promise.resolve();
  }
};
async function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const data = options.data ?? fixture(), writes = [], removed = [], registered = [];
  const model = { failed: false };
  t.mock.method(globalThis, 'fetch', async url => {
    const target = url.hostname === '192.0.2.2' ? options.secondData : data;
    if (model.failed) {
      throw new Error('synthetic offline');
    }
    if (url.pathname === '/setThings') {
      const body = JSON.parse(url.searchParams.get('json')); writes.push(body);
      for (const r of Object.values(body)) {
        target.myThings.things[r.id].value = r.value;
      }
    } else {
      assert.equal(url.pathname, '/getSystemData');
    }
    return { ok: true, text: async () => JSON.stringify(target) };
  });
  const api = new HomebridgeAPI();
  t.mock.method(api, 'registerPlatformAccessories', (p, n, items) => {
    for (const item of items) {
      item._associatedPlugin = p;
      item._associatedPlatform = n;
    }
    registered.push(...items);
  });
  t.mock.method(api, 'unregisterPlatformAccessories', (p, n, items) => removed.push(...items));
  const config = { platform: 'AdvantageAir', devices: [{ ipAddress: '192.0.2.1', excludedLightIds: options.exclude ?? [], things: options.overrides }] };
  if (options.secondData) {
    config.devices.push({ ipAddress: '192.0.2.2' });
  }
  const log = Object.fromEntries(['info', 'warn', 'error', 'debug'].map(k => [k, () => {}]));
  const platform = new AdvantageAirPlatform(log, config, api);
  for (const cached of options.cached ?? []) {
    platform.configureAccessory(cached);
  }
  t.after(() => api.emit('shutdown')); api.emit('didFinishLaunching'); await flush();
  const advance = async ms => {
    for (let n = 0; n < ms; n += 100) {
      t.mock.timers.tick(100); await flush();
    }
  };
  const id = (key, source = 'thing', mid = data.system.mid) => api.hap.uuid.generate(JSON.stringify(['AdvantageAir', mid, source, key]));
  const accessory = (key, source) => platform.accessories.get(id(key, source));
  const char = (key, name) => accessory(key).getService(api.hap.Service.Lightbulb).getCharacteristic(api.hap.Characteristic[name]);
  return { api, platform, config, data, model, writes, removed, registered, advance, accessory, char, id };
}
test('automatic Lightbulbs have distinct native identities and no unwanted brightness or garage service', async t => {
  const f = await setup(t); assert.equal(f.platform.accessories.size, 10);
  assert.equal(f.accessory('thingLight').context.advantageAirThingLight, true);
  assert.equal(f.accessory('thingDimmer').context.lightDimmer, true);
  assert.equal(f.accessory('thingLight').getService(f.api.hap.Service.GarageDoorOpener), undefined);
  assert.equal(f.accessory('thingLight').getService(f.api.hap.Service.Lightbulb).testCharacteristic(f.api.hap.Characteristic.Brightness), false);
  assert.equal(await f.char('thingDimmer', 'Brightness').handleGetRequest(), 40);
  assert.equal(await f.char('thingDimmer', 'On').handleGetRequest(), true);
  assert.equal(f.accessory('relay1', 'light').context.advantageAirLight, true);
  assert.equal(f.config.devices[0].things, undefined);
});
for (const order of ['on-first', 'brightness-first']) {
  test('actual HAP setters coalesce ' + order, async t => {
    const d = fixture(); d.myThings.things.thingDimmer.value = 0;
    const f = await setup(t, { data: d });
    const calls = order === 'on-first' ? [['On', true], ['Brightness', 65]] : [['Brightness', 65], ['On', true]];
    for (const [name, value] of calls) {
      await f.char('thingDimmer', name).handleSetRequest(value);
    }
    await f.advance(2500);
    assert.deepEqual(f.writes, [{ thingDimmer: { id: 'thingDimmer', value: 65 } }]);
  });
}
test('rename, external feedback, temporary absence and communication recovery retain identity', async t => {
  const f = await setup(t), a = f.accessory('thingDimmer');
  f.data.myThings.things.thingDimmer.name = 'Renamed'; f.data.myThings.things.thingDimmer.value = 1;
  await f.advance(30100); assert.equal(f.accessory('thingDimmer'), a); assert.equal(a.displayName, 'Renamed');
  assert.equal(await f.char('thingDimmer', 'Brightness').handleGetRequest(), 1);
  const record = f.data.myThings.things.thingDimmer; delete f.data.myThings.things.thingDimmer;
  await f.advance(30100); assert.equal(f.accessory('thingDimmer'), a);
  await assert.rejects(f.char('thingDimmer', 'On').handleGetRequest());
  f.data.myThings.things.thingDimmer = record; await f.advance(30100);
  assert.equal(await f.char('thingDimmer', 'On').handleGetRequest(), true);
  f.model.failed = true; await f.advance(30100); await assert.rejects(f.char('thingDimmer', 'On').handleGetRequest());
  f.model.failed = false; await f.advance(30100); assert.equal(await f.char('thingDimmer', 'Brightness').handleGetRequest(), 1);
  assert.equal(f.removed.length, 0);
});
test('explicit exclusion and re-enable use the same Thing UUID including absent records', async t => {
  const overrides = []; const f = await setup(t, { overrides }), uuid = f.accessory('thingLight').UUID;
  const record = f.data.myThings.things.thingLight; delete f.data.myThings.things.thingLight;
  overrides.push({ controllerId: f.data.system.mid, id: 'thingLight', disabled: true }); await f.advance(30100);
  assert.equal(f.platform.accessories.has(uuid), false); assert.equal(f.removed.length, 1);
  overrides.length = 0; f.data.myThings.things.thingLight = record; await f.advance(30100);
  assert.equal(f.accessory('thingLight').UUID, uuid);
});
for (const which of ['garage-to-light', 'light-to-garage', 'dimmer-to-relay']) {
  test('incompatible cached family/capability stays unavailable: ' + which, async t => {
    const f = await setup(t), key = which === 'garage-to-light' ? 'garage1' : 'thingDimmer';
    const old = f.accessory(key), services = old.services.map(s => s.UUID);
    f.data.myThings.things[key].channelDipState = which === 'garage-to-light' ? 5 : which === 'light-to-garage' ? 3 : 4;
    f.data.myThings.things[key].value = 100; await f.advance(30100);
    assert.equal(f.accessory(key), old); assert.deepEqual(old.services.map(s => s.UUID), services);
    const type = which === 'garage-to-light' ? f.api.hap.Service.GarageDoorOpener : f.api.hap.Service.Lightbulb;
    const char = which === 'garage-to-light' ? f.api.hap.Characteristic.TargetDoorState : f.api.hap.Characteristic.On;
    await assert.rejects(old.getService(type).getCharacteristic(char).handleSetRequest(which === 'garage-to-light' ? 0 : true));
    assert.equal(f.writes.length, 0); assert.equal(f.removed.length, 0);
  });
}
test('raw collision blocks Thing even when ordinary light excluded; same names do not merge', async t => {
  const d = fixture(); d.myLights.lights.thingLight = { id: 'thingLight', relay: true, state: 'off', name: 'Garden Light' };
  d.myThings.things.thingDimmer.name = 'Porch Light';
  const f = await setup(t, { data: d, exclude: ['thingLight'] });
  assert.equal(f.accessory('thingLight'), undefined); assert.equal(f.accessory('thingLight', 'light'), undefined);
  assert(f.accessory('thingDimmer')); assert(f.accessory('relay1', 'light'));
  assert.notEqual(f.accessory('thingDimmer').UUID, f.accessory('relay1', 'light').UUID);
});
test('cached Thing light restores unavailable before data without becoming an ordinary light', async t => {
  const f = await setup(t), a = f.accessory('thingDimmer'), uuid = a.UUID;
  f.api.emit('shutdown'); LightManager.prepareCachedAccessory(f.api, a);
  await assert.rejects(a.getService(f.api.hap.Service.Lightbulb).getCharacteristic(f.api.hap.Characteristic.On).handleGetRequest());
  assert.equal(a.UUID, uuid); assert.equal(a.context.advantageAirLight, undefined);
  const api = new HomebridgeAPI();
  t.mock.method(api, 'registerPlatformAccessories', () => assert.fail('Cached entry must not register again'));
  const map = new Map([[uuid, a]]);
  const manager = new LightManager(api, map, { readLight() {
    assert.fail();
  }, requestLight() {
    assert.fail();
  },
  readThingLight: (_, field) => field === 'state' ? true : 40, requestThingLight() {} }, new Set(), () => {});
  const d = { system: { mid: f.data.system.mid, hasLights: false }, aircons: {}, myThings: { things: { thingDimmer: f.data.myThings.things.thingDimmer } } };
  manager.update({ data: d, lastAttemptFailed: false, lastSuccessAt: Date.now() });
  assert.equal(await a.getService(api.hap.Service.Lightbulb).getCharacteristic(api.hap.Characteristic.Brightness).handleGetRequest(), 40);
  manager.stop();
});


test('controller replacement cannot inherit overrides or the old light identity', async t => {
  const f = await setup(t, { overrides: [{ controllerId: 'lab-myplace-extras', id: 'thingDimmer', disabled: true }] });
  assert.equal(f.accessory('thingDimmer'), undefined);
  const oldUuid = f.id('thingLight'); const old = f.platform.accessories.get(oldUuid);
  f.data.system.mid = 'replacement'; await f.advance(30100);
  assert(f.accessory('thingDimmer')); assert.notEqual(f.accessory('thingLight').UUID, oldUuid);
  assert.equal(f.platform.accessories.get(oldUuid), old);
  await assert.rejects(old.getService(f.api.hap.Service.Lightbulb).getCharacteristic(f.api.hap.Characteristic.On).handleGetRequest());
});


test('same Thing ID across two controllers has independent UUIDs and writes', async t => {
  const other = fixture(); other.system.mid = 'second-mid';
  const f = await setup(t, { secondData: other });
  const first = f.accessory('thingDimmer'); const second = f.platform.accessories.get(f.id('thingDimmer', 'thing', 'second-mid'));
  assert(first && second); assert.notEqual(first.UUID, second.UUID);
  await second.getService(f.api.hap.Service.Lightbulb).getCharacteristic(f.api.hap.Characteristic.Brightness).handleSetRequest(1);
  await f.advance(1500); assert.equal(other.myThings.things.thingDimmer.value, 1);
  assert.equal(f.data.myThings.things.thingDimmer.value, 40);
});
test('serialized restart restores the same lighting UUID and service through the platform', async t => {
  const f = await setup(t), prior = f.accessory('thingDimmer');
  const saved = [...f.platform.accessories.values()].map(a => f.api.platformAccessory.serialize(a));
  f.api.emit('shutdown');
  const api = new HomebridgeAPI();
  const registered = []; t.mock.method(api, 'registerPlatformAccessories', (p, n, items) => registered.push(...items));
  const log = Object.fromEntries(['info', 'warn', 'error', 'debug'].map(k => [k, () => {}]));
  const platform = new AdvantageAirPlatform(log, { platform: 'AdvantageAir', devices: [{ ipAddress: '192.0.2.9' }] }, api);
  for (const entry of saved) {
    platform.configureAccessory(api.platformAccessory.deserialize(entry));
  }
  const restored = platform.accessories.get(prior.UUID);
  const service = restored.getService(api.hap.Service.Lightbulb);
  await assert.rejects(service.getCharacteristic(api.hap.Characteristic.On).handleGetRequest());
  t.after(() => api.emit('shutdown')); api.emit('didFinishLaunching'); await flush();
  assert.equal(registered.length, 0); assert.equal(platform.accessories.get(prior.UUID), restored);
  assert.equal(restored.getService(api.hap.Service.Lightbulb), service);
  assert.equal(await service.getCharacteristic(api.hap.Characteristic.Brightness).handleGetRequest(), 40);
});
