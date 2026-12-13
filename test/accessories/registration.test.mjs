import '../helpers/coordinatorClock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL, URL } from 'node:url';
import { AdvantageAirPlatform } from '../../dist/platform.js';

const entry = pathToFileURL(createRequire(import.meta.url).resolve('homebridge'));
const { HomebridgeAPI } = await import(new URL('./api.js', entry).href);
const fixture = name => JSON.parse(readFileSync(new URL(`../../dev/lab/fixtures/${name}.json`, import.meta.url)));
const flush = async () => {
  for (let i = 0; i < 160; i++) {
    await Promise.resolve();
  }
};
const unavailable = error => error.hapStatus === -70402;
const control = (api, a, service = 'Switch', key = 'On') =>
  a.getService(api.hap.Service[service]).getCharacteristic(api.hap.Characteristic[key]);

async function start(t, { fault, restore, setup, linked = false, second = false } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const api = new HomebridgeAPI();
  const data = fixture('myplace-extras');
  data.aircons = fixture('myzone').aircons;
  data.system.hasAircons = true;
  data.system.noOfAircons = 1;
  const peer = fixture('myplace-extras');
  peer.system.mid = 'peer';
  const writes = [], registered = [], removed = [], errors = [], attempts = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const body = url.hostname === '192.0.2.2' ? peer : data;
    if (url.pathname !== '/getSystemData') {
      const raw = url.searchParams.get('json');
      writes.push([url.pathname, raw]);
      if (url.pathname === '/setThings') {
        for (const row of Object.values(JSON.parse(raw))) {
          body.myThings.things[row.id].value = row.value;
        }
      }
    }
    return new globalThis.Response(JSON.stringify(body));
  });
  t.mock.method(api, 'registerPlatformAccessories', (_plugin, _platform, [a]) => {
    attempts.push(a);
    fault?.(a, api);
    registered.push(a);
  });
  t.mock.method(api, 'updatePlatformAccessories', () => {});
  t.mock.method(api, 'unregisterPlatformAccessories', (_plugin, _platform, [a]) => removed.push(a));
  const log = { info() {}, debug() {}, warn() {}, error: (...args) => errors.push(args.join(' ')) };
  const device = { ipAddress: '192.0.2.1', linkZoneTemperatures: linked };
  const devices = second ? [device, { ipAddress: '192.0.2.2' }] : [device];
  const platform = new AdvantageAirPlatform(log, { platform: 'AdvantageAir', devices }, api);
  const uuid = (id, mid = data.system.mid) => api.hap.uuid.generate(JSON.stringify(['AdvantageAir', mid, 'thing', id]));
  const poll = async () => {
    t.mock.timers.tick(30000);
    await flush();
  };
  const c = { platform, api, data, uuid, device, errors, attempts, registered, removed, writes, poll };
  restore?.(c);
  setup?.(c);
  t.after(() => api.emit('shutdown'));
  api.emit('didFinishLaunching');
  await flush();
  return c;
}

test('registration gives no tentative authority and admits a healthy object once', async t => {
  let during;
  const c = await start(t, { fault(a, api) {
    if (a.displayName === 'Porch Light') {
      const ch = control(api, a, 'Lightbulb');
      during = [ch.getHandler, ch.setHandler].map(fn => {
        try {
          fn(true);
          return 'accepted';
        } catch (error) {
          return error.hapStatus;
        }
      });
    }
  } });
  assert.deepEqual(during, [-70402, -70402]);
  assert.equal(c.writes.length, 0);
  const relay = c.platform.accessories.get(c.uuid('thingRelay1'));
  const on = control(c.api, relay);
  await c.poll();
  assert.deepEqual(c.attempts.filter(a => a.UUID === relay.UUID), [relay]);
  assert.equal(await on.handleGetRequest(), false);
  await on.handleSetRequest(true);
  for (let i = 0; i < 20; i++) {
    t.mock.timers.tick(100);
    await flush();
  }
  assert.deepEqual(c.writes, [['/setThings', '{"thingRelay1":{"id":"thingRelay1","value":100}}']]);
  assert.equal(await on.handleGetRequest(), true);
});

test('local service construction fails before submission and retries once with a fresh binding', async t => {
  let abandoned;
  const capture = accessory => {
    abandoned = accessory;
  };
  const c = await start(t, { setup({ api }) {
    const Accessory = api.platformAccessory;
    api.platformAccessory = class extends Accessory {
      addService(...args) {
        const service = super.addService(...args);
        if (this.displayName === 'General Relay 1' && !abandoned && service.UUID === api.hap.Service.Switch.UUID) {
          capture(this);
          throw new Error('local failure');
        }
        return service;
      }
    };
  } });
  assert.ok(abandoned);
  assert.equal(c.attempts.some(a => a.UUID === abandoned.UUID), false);
  assert.ok(c.platform.accessories.has(c.uuid('thingRelay2')));
  await c.poll();
  const current = c.platform.accessories.get(abandoned.UUID);
  assert.notEqual(current, abandoned);
  assert.equal(await control(c.api, current).handleGetRequest(), false);
  assert.equal(c.attempts.filter(a => a.UUID === current.UUID).length, 1);
  assert.equal(c.errors.length, 1);
  assert.match(c.errors[0], /prepar|construct/i);
});

const cases = [
  ['relay', 'General Relay 1', 'Switch', 'On', true],
  ['blind', 'Bedroom Blind', 'WindowCovering', 'TargetPosition', 100],
  ['garage', 'Garage Door', 'GarageDoorOpener', 'TargetDoorState', 0],
  ['Things light', 'Garden Light', 'Lightbulb', 'On', true],
  ['ordinary light', 'Porch Light', 'Lightbulb', 'On', true],
  ['ordinary dimmer', 'Living Light', 'Lightbulb', 'On', true],
  ['MyZone', 'Aircon MyZone', 'Switch', 'On', true],
  ['thermostat', 'Aircon', 'Thermostat', 'TargetHeatingCoolingState', 2],
  ['linked fan', 'Aircon', 'Fan', 'RotationSpeed', 100],
  ['zone switch', 'Bedroom Reference Zone', 'Switch', 'On', true],
  ['mode fan', 'Aircon Fan', 'Fan', 'On', true],
  ['percentage', 'Percentage Test Zone', 'Lightbulb', 'Brightness', 80],
  ['timer', 'Aircon Timer', 'Valve', 'Active', 1],
  ['temperature', 'Living Reference Temperature', 'TemperatureSensor', 'CurrentTemperature'],
];

for (const [family, name, service, key, value] of cases) {
  test(`uncertain ${family} never retries or authorises a retained handler`, async t => {
    let failed;
    const c = await start(t, { fault(a) {
      if (!failed && a.displayName === name) {
        failed = a;
        throw new Error('private payload');
      }
    } });
    assert.ok(failed, name);
    await c.poll();
    await c.poll();
    const ch = family === 'MyZone'
      ? failed.services.find(s => s.displayName?.includes('Bedroom')).getCharacteristic(c.api.hap.Characteristic.On)
      : control(c.api, failed, service, key);
    assert.throws(() => ch.getHandler(), unavailable);
    if (value !== undefined) {
      assert.throws(() => ch.setHandler(value), unavailable);
    }
    if (family === 'timer') {
      assert.throws(() => control(c.api, failed, service, 'SetDuration').getHandler(), unavailable);
    }
    assert.equal(c.attempts.filter(a => a.UUID === failed.UUID).length, 1);
    assert.equal(c.platform.accessories.has(failed.UUID), false);
    assert.equal(c.writes.length, 0);
    assert.equal(c.errors.length, 1);
    assert.ok(c.errors[0].includes(name) && c.errors[0].includes(failed.UUID));
    assert.match(c.errors[0], /registration.*uncertain/i);
    assert.match(c.errors[0], /restart/i);
    assert.doesNotMatch(c.errors[0], /private payload/);
  });
}

test('a failing relay leaves siblings, other families and a second controller active on the first pass', async t => {
  const c = await start(t, { second: true, fault(a) {
    if (a.UUID === 'f46929cb-c43a-403a-a799-1e1ae018258a') {
      throw new Error();
    }
  } });
  for (const id of ['thingRelay2', 'garage1', 'blind1', 'thingLight']) {
    assert.ok(c.platform.accessories.has(c.uuid(id)), id);
  }
  assert.equal(await control(c.api, c.platform.accessories.get(c.uuid('thingRelay1', 'peer'))).handleGetRequest(), false);
  const sibling = control(c.api, c.platform.accessories.get(c.uuid('thingRelay2')));
  assert.equal(await sibling.handleGetRequest(), true);
  c.device.things = [{ controllerId: c.data.system.mid, id: 'thingRelay1', disabled: true }];
  await c.poll();
  assert.equal(c.removed.length, 0);
  assert.equal(await sibling.handleGetRequest(), true);
});

test('duplicate restored objects are unavailable even across exclusion without unregister or replacement', async t => {
  const claims = [];
  const c = await start(t, { restore({ platform, api, uuid }) {
    for (let i = 0; i < 2; i++) {
      const a = new api.platformAccessory('Prior Relay', uuid('thingRelay1'));
      a.context.advantageAirRelay = true;
      a.addService(api.hap.Service.Switch);
      claims.push(a);
      platform.configureAccessory(a);
    }
  } });
  for (const a of claims) {
    const ch = control(c.api, a);
    assert.throws(() => ch.getHandler(), unavailable);
    assert.throws(() => ch.setHandler(true), unavailable);
  }
  c.device.things = [{ controllerId: c.data.system.mid, id: 'thingRelay1', disabled: true }];
  await c.poll();
  assert.equal(c.removed.length, 0);
  assert.equal(c.errors.length, 1);
  assert.match(c.errors[0], /duplicate/i);
  assert.equal(c.attempts.some(a => a.UUID === claims[0].UUID), false);
  assert.equal(c.writes.length, 0);
});

test('ordinary dimmer upgrade revokes the superseded binding on the same object', async t => {
  const c = await start(t, { setup({ data }) {
    delete data.myLights.lights.dimmer1.value;
  } });
  const a = c.registered.find(x => x.displayName === 'Living Light');
  const old = control(c.api, a, 'Lightbulb');
  const { getHandler, setHandler } = old;
  c.data.myLights.lights.dimmer1.value = 55;
  await c.poll();
  assert.throws(() => getHandler(), unavailable);
  assert.throws(() => setHandler(true), unavailable);
  assert.equal(await old.handleGetRequest(), false);
  assert.equal(await control(c.api, a, 'Lightbulb', 'Brightness').handleGetRequest(), 55);
});

test('linked sensor retains its control binding until shutdown and then denies reads and commands', async t => {
  const c = await start(t, { linked: true });
  const a = c.registered.find(x => x.displayName === 'Living Reference Zone');
  const sensor = control(c.api, a, 'TemperatureSensor', 'CurrentTemperature');
  const on = control(c.api, a);
  await c.poll();
  assert.equal(await on.handleGetRequest(), true);
  assert.equal(typeof await sensor.handleGetRequest(), 'number');
  c.api.emit('shutdown');
  assert.throws(() => sensor.getHandler(), unavailable);
  assert.throws(() => on.setHandler(false), unavailable);
});

test('one controller processes new relay siblings in the same pass without a second refresh', async t => {
  const c = await start(t, { fault(a) {
    if (a.displayName === 'General Relay 1') {
      throw new Error();
    }
  } });
  assert.equal(await control(c.api, c.platform.accessories.get(c.uuid('thingRelay2'))).handleGetRequest(), true);
});

test('existing peer remains available when a newly inserted relay fails before it', async t => {
  let relay;
  const c = await start(t, { setup({ data }) {
    relay = data.myThings.things.thingRelay1;
    delete data.myThings.things.thingRelay1;
  }, fault(a) {
    if (a.displayName === 'General Relay 1') {
      throw new Error();
    }
  } });
  const prior = control(c.api, c.platform.accessories.get(c.uuid('thingRelay2')));
  c.data.myThings.things = { thingRelay1: relay, ...c.data.myThings.things };
  await c.poll();
  assert.equal(await prior.handleGetRequest(), true);
  assert.equal(c.writes.length, 0);
});

test('persistent local construction failure stops after one retry and does not flood subsequent polls', async t => {
  let failures = 0;
  const c = await start(t, { setup({ api }) {
    const Accessory = api.platformAccessory;
    api.platformAccessory = class extends Accessory {
      constructor(name, uuid) {
        super(name, uuid);
        if (name === 'Porch Light') {
          failures++;
          throw new Error('private payload');
        }
      }
    };
  } });
  for (let i = 0; i < 4; i++) {
    await c.poll();
  }
  assert.equal(failures, 2);
  assert.equal(c.errors.length, 2);
  assert.ok(c.registered.some(x => x.displayName === 'Utility Light'));
});

test('incompatible restored ordinary light remains unavailable without service conversion', async t => {
  let a;
  const c = await start(t, { restore({ api, platform, data }) {
    a = new api.platformAccessory('Conflict', api.hap.uuid.generate(JSON.stringify(['AdvantageAir', data.system.mid, 'light', 'relay1'])));
    a.context.advantageAirLight = true;
    a.addService(api.hap.Service.Switch);
    platform.configureAccessory(a);
  } });
  assert.equal(a.getService(c.api.hap.Service.Lightbulb), undefined);
  assert.throws(() => control(c.api, a).setHandler(true), unavailable);
  assert.equal(c.errors.length, 1);
  assert.equal(c.writes.length, 0);
});

test('retained ordinary callbacks cannot operate after exclusion and same-UUID re-enable', async t => {
  const c = await start(t);
  const first = c.registered.find(x => x.displayName === 'Porch Light');
  const old = control(c.api, first, 'Lightbulb');
  const manager = c.platform.controllers[0].lightManager;
  manager.exclusions.add('relay1');
  await c.poll();
  assert.ok(c.removed.includes(first));
  manager.exclusions.delete('relay1');
  await c.poll();
  const next = c.platform.accessories.get(first.UUID);
  assert.notEqual(next, first);
  assert.throws(() => old.getHandler(), unavailable);
  assert.throws(() => old.setHandler(true), unavailable);
  assert.equal(await control(c.api, next, 'Lightbulb').handleGetRequest(), false);
});

test('a restored mode fan cannot be claimed as a thermostat merely because Fan is a supported linked service', async t => {
  let prior;
  const c = await start(t, { restore({ api, platform, data }) {
    const aircon = Object.values(data.aircons)[0];
    const identity = JSON.stringify(['AdvantageAir', data.system.mid, aircon.info.uid, 'aircon']);
    prior = new api.platformAccessory('Conflicting fan', api.hap.uuid.generate(JSON.stringify([identity, 'thermostat'])));
    prior.context.advantageAirModeFan = 'vent';
    prior.addService(api.hap.Service.Fan);
    platform.configureAccessory(prior);
  } });
  await c.poll();
  assert.equal(Boolean(prior.getService(c.api.hap.Service.Thermostat)), false);
  assert.throws(() => control(c.api, prior, 'Fan').setHandler(true), unavailable);
  assert.equal(c.errors.length, 1);
  assert.equal(c.writes.length, 0);
});
