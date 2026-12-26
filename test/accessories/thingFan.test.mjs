import '../helpers/coordinatorClock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, URL } from 'node:url';
import { AdvantageAirPlatform } from '../../dist/platform.js';
const require = createRequire(import.meta.url);
const { HomebridgeAPI } = await import(new URL('./api.js', pathToFileURL(require.resolve('homebridge'))).href);
const identity = (id = 'output', mid = 'synthetic') => JSON.stringify(['AdvantageAir', mid, 'thing', id]);
const fixture = (dip = 9) => ({ system: { mid: 'synthetic', sysType: 'MyPlace', hasLights: false }, aircons: {},
  myThings: { things: { output: { id: 'output', name: 'Synthetic Output', channelDipState: dip, value: 0 } } } });
const flush = async () => {
  for (let i = 0; i < 200; i++) {
    await Promise.resolve();
  }
};

async function platform(t, options = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const data = fixture(options.dip), writes = [], registered = [], removed = [], errors = [];
  const api = new HomebridgeAPI();
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname !== '/getSystemData') {
      const payload = JSON.parse(url.searchParams.get('json'));
      writes.push([url.pathname, payload]);
      if (!options.ignore) {
        data.myThings.things.output.value = payload.output.value;
      }
      return new globalThis.Response('{"ack":true}');
    }
    return new globalThis.Response(JSON.stringify(data));
  });
  t.mock.method(api, 'registerPlatformAccessories', (_p, _n, a) => registered.push(...a));
  t.mock.method(api, 'unregisterPlatformAccessories', (_p, _n, a) => removed.push(...a));
  t.mock.method(api, 'updatePlatformAccessories', () => {});
  const device = { ipAddress: '192.0.2.1', things: options.overrides };
  const p = new AdvantageAirPlatform({ info() {}, debug() {}, warn() {}, error: (...args) => errors.push(args) },
    { platform: 'AdvantageAir', devices: [device] }, api);
  const uuid = api.hap.uuid.generate(identity());
  const S = api.hap.Service, C = api.hap.Characteristic;
  const restore = () => {
    const a = new api.platformAccessory('Restored', uuid);
    Object.assign(a.context, { advantageAirThingFan: true, thingFanControllerId: 'synthetic', thingFanId: 'output' });
    const fan = a.addService(S.Fan, 'Restored');
    options.cache?.(a, fan, S, C);
    p.configureAccessory(a);
    return a;
  };
  const cached = options.cache ? restore() : undefined;
  if (options.duplicate) {
    restore();
  }
  api.emit('didFinishLaunching'); await flush(); t.after(() => api.emit('shutdown'));
  const a = p.accessories.get(uuid), ch = a?.getService(S.Fan)?.getCharacteristic(C.On);
  const advance = async ms => {
    await flush();
    for (let n = 0; n < ms; n += 100) {
      t.mock.timers.tick(100); await flush();
    }
  };
  return { api, p, data, device, writes, registered, removed, errors, a, cached, ch, advance,
    coordinator: p.controllers[0].poller, manager: p.controllers[0].thingFanManager };
}

const old = { controllerId: 'synthetic', id: 'output', disabled: true, invert: true };
for (const overrides of [undefined, [old], [old, old], [null], [{ ...old, type: 'gate' }], [{ ...old, controllerId: 'other' }]]) {
  test('native binary fan ignores saved overrides ' + JSON.stringify(overrides), async t => {
    const f = await platform(t, { overrides });
    const { Service: S, Characteristic: C } = f.api.hap;
    assert.deepEqual(f.a.services.map(s => s.UUID), [S.AccessoryInformation.UUID, S.Fan.UUID]);
    assert.deepEqual(new Set(f.a.getService(S.Fan).characteristics.map(c => c.UUID)), new Set([C.Name.UUID, C.On.UUID]));
    assert.equal(f.ch.props.format, 'bool');
    assert.deepEqual(new Set(f.ch.props.perms), new Set(['pr', 'pw', 'ev', 'wr']));
    assert.equal(f.a.context.advantageAirThingFan, true);
    assert.equal(await f.ch.handleGetRequest(), false);
    assert.throws(() => f.coordinator.requestThingRelay(identity(), true));
    assert.deepEqual(f.writes, []);
    assert.equal(await f.ch.handleSetRequest(true), true); await flush();
    assert.equal(f.coordinator.readThingFan(identity()), false);
    assert.equal(await f.ch.handleGetRequest(), true);
    assert.equal(await f.ch.handleSetRequest(false), false);
    await f.advance(1100);
    assert.equal(f.coordinator.readThingFan(identity()), true);
    assert.equal(await f.ch.handleGetRequest(), false);
    await f.advance(1100);
    assert.equal(f.coordinator.readThingFan(identity()), false);
    assert.deepEqual(f.writes, [100, 0].map(value => ['/setThings', { output: { id: 'output', value } }]));
    assert.deepEqual(f.removed, []);
  });
}

test('fan failed confirmation faults pending state and external observations recover without replay', async t => {
  const f = await platform(t, { ignore: true });
  await f.ch.handleSetRequest(true); await f.advance(31000);
  await assert.rejects(f.ch.handleGetRequest());
  await f.advance(31000); assert.equal(await f.ch.handleGetRequest(), false);
  f.data.myThings.things.output.value = 100; await f.advance(31000);
  assert.equal(await f.ch.handleGetRequest(), true);
  assert.equal(f.writes.length, 1);
});

test('cached fan retains identity through missing and invalid observations and rejects stale callbacks', async t => {
  const f = await platform(t, { cache() {} });
  assert.equal(f.a, f.cached); assert.equal(await f.ch.handleGetRequest(), false);
  const thing = f.data.myThings.things.output;
  const stale = f.ch.setHandler;
  for (const invalid of [undefined, { ...thing, value: '100' }, { ...thing, channelDipState: '9' }]) {
    f.data.myThings.things = invalid ? { output: invalid } : {};
    await f.advance(31000);
    await assert.rejects(f.ch.handleGetRequest()); await assert.rejects(f.ch.handleSetRequest(true));
    f.data.myThings.things = { output: { ...thing, name: 'Renamed' } }; await f.advance(31000);
    assert.equal(f.p.accessories.get(f.a.UUID), f.cached);
    assert.equal(f.a.displayName, 'Renamed'); assert.equal(await f.ch.handleGetRequest(), false);
  }
  f.p.accessories.set(f.a.UUID, new f.api.platformAccessory('Replacement', f.a.UUID));
  assert.throws(() => stale(true));
  assert.deepEqual([f.writes, f.registered, f.removed], [[], [], []]);
});

for (const [name, cache] of Object.entries({
  controller: a => a.context.thingFanControllerId = 'other',
  thing: a => a.context.thingFanId = 'different',
  conflict: a => a.context.advantageAirRelay = true,
  hvac: a => a.context.advantageAirModeFan = 'dry',
  extra: (a, fan, S) => a.addService(S.Switch, 'Other'),
  speed: (a, fan, S, C) => fan.getCharacteristic(C.RotationSpeed),
  missingMarker: a => {
    delete a.context.advantageAirThingFan;
  },
  duplicateFan: (a, fan, S) => a.addService(S.Fan, 'Other', 'other'),
  missing: (a, fan) => a.removeService(fan),
  duplicate() {},
})) {
  test('quarantine incompatible restored fan: ' + name, async t => {
    const f = await platform(t, { cache, duplicate: name === 'duplicate' });
    assert(f.errors.length);
    assert.equal(f.manager.qualifies(identity()), false);
    assert.throws(() => f.coordinator.requestThingFan(identity(), true));
    assert.deepEqual([f.writes, f.registered, f.removed], [[], [], []]);
  });
}

for (const dip of [1, 3, 4, 5, 8]) {
  for (const from of [9, dip]) {
    const to = from === 9 ? dip : 9;
    test('cross-family conflict preserves ownership ' + from + ' to ' + to, async t => {
      const f = await platform(t, { dip: from });
      assert(f.a);
      const services = [...f.a.services], context = JSON.stringify(f.a.context);
      f.data.myThings.things.output.channelDipState = to;
      for (const things of [[old], undefined]) {
        f.device.things = things;
        await f.advance(31000);
        assert.equal(f.manager.qualifies(identity()), false);
        assert.throws(() => f.coordinator.requestThingFan(identity(), true));
        assert.throws(() => f.coordinator.requestThingRelay(identity(), true));
        assert.deepEqual(f.a.services, services); assert.equal(JSON.stringify(f.a.context), context);
        assert.equal(f.p.accessories.get(f.a.UUID), f.a);
        assert.deepEqual([f.writes, f.removed, f.registered.length], [[], [], 1]);
      }
    });
  }
}
