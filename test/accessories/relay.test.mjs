import '../helpers/coordinatorClock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, URL } from 'node:url';
import { AdvantageAirPlatform } from '../../dist/platform.js';
import { RelayManager } from '../../dist/accessories/relayManager.js';
import { RelayAccessory } from '../../dist/accessories/relayAccessory.js';
import { configureThings } from '../../dist/discovery/configureThings.js';
const require = createRequire(import.meta.url);
const { HomebridgeAPI } = await import(new URL('./api.js', pathToFileURL(require.resolve('homebridge'))).href);
const identity = (id = 'output', mid = 'synthetic') => JSON.stringify(['AdvantageAir', mid, 'thing', id]);
const fixture = (dip = 8) => ({ system: { mid: 'synthetic', sysType: 'MyPlace', hasLights: false }, aircons: {},
  myThings: { things: { output: { id: 'output', name: 'Synthetic Output', channelDipState: dip, value: 0 } } } });
const flush = async () => {
  for (let i = 0; i < 200; i++) {
    await Promise.resolve();
  }
};
const family = dip => [1, 2].includes(dip) ? ['WindowCovering', 'CurrentPosition', 'TargetPosition', 100]
  : [3, 10].includes(dip) ? ['GarageDoorOpener', 'CurrentDoorState', 'TargetDoorState', 0]
    : [4, 5].includes(dip) ? ['Lightbulb', 'On', 'On', true] : ['Switch', 'On', 'On', true];
async function platform(t, options = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const m = { data: options.data ?? fixture(options.dip), mode: '', failed: false }, writes = [], logs = [], registered = [], removed = [];
  let active = 0, maxActive = 0;
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    active++; maxActive = Math.max(maxActive, active);
    try {
      if (m.failed) {
        throw new Error('Synthetic unavailable');
      }
      if (url.pathname !== '/getSystemData') {
        const raw = url.searchParams.get('json');
        const light = url.pathname === '/setLight' ? /^\{id:"([\w-]+)",state:(on|off)\}$/.exec(raw) : undefined;
        const payload = light ? { id: light[1], state: light[2] } : JSON.parse(raw);
        writes.push({ route: url.pathname, payload, method: request?.method ?? 'GET' });
        if (m.holdWrite) {
          await m.holdWrite;
        }
        if (m.mode === 'reject') {
          return new globalThis.Response('{"ack":false}');
        }
        if (!['mismatch', 'ambiguousMismatch'].includes(m.mode)) {
          if (url.pathname === '/setThings') {
            for (const [id, record] of Object.entries(payload)) {
              m.data.myThings.things[id].value = record.value;
            }
          } else if (url.pathname === '/setThing') {
            m.data.myThings.things[payload.id].value = payload.value;
          } else if (url.pathname === '/setLight') {
            Object.assign(m.data.myLights.lights[payload.id], payload);
          } else if (url.pathname === '/setAircon') {
            for (const [key, patch] of Object.entries(payload)) {
              Object.assign(m.data.aircons[key].info, patch.info);
              for (const [zone, changes] of Object.entries(patch.zones ?? {})) {
                Object.assign(m.data.aircons[key].zones[zone], changes);
              }
            }
          }
        }
        if (m.afterWrite) {
          m.afterWrite();
        }
        if (m.mode.startsWith('ambiguous')) {
          throw new Error('Synthetic lost response');
        }
      } else if (m.holdRead) {
        await m.holdRead;
      }
      return new globalThis.Response(JSON.stringify(m.data));
    } finally {
      active--;
    }
  });
  const api = new HomebridgeAPI();
  t.mock.method(api, 'registerPlatformAccessories', (_p, _n, a) => registered.push(...a));
  t.mock.method(api, 'unregisterPlatformAccessories', (_p, _n, a) => removed.push(...a));
  t.mock.method(api, 'updatePlatformAccessories', () => {});
  const device = { ipAddress: '192.0.2.1', debug: true, things: options.overrides, ...options.device };
  const config = { platform: 'AdvantageAir', devices: [device, ...(options.extraDevices ?? [])] };
  const log = Object.fromEntries(['info', 'warn', 'debug', 'error'].map(k => [k, (...args) => logs.push([k, ...args])]));
  const p = new AdvantageAirPlatform(log, config, api);
  if (options.cached) {
    options.cached(api, p);
  }
  api.emit('didFinishLaunching'); await flush(); t.after(() => api.emit('shutdown'));
  const accessory = (id = 'output', mid = 'synthetic') => p.accessories.get(api.hap.uuid.generate(identity(id, mid)));
  const char = (id = 'output', field = family(options.dip ?? 8)[1], service = family(options.dip ?? 8)[0]) =>
    accessory(id).getService(api.hap.Service[service]).getCharacteristic(api.hap.Characteristic[field]);
  const advance = async ms => {
    for (let n = 0; n < ms; n += 100) {
      t.mock.timers.tick(100); await flush();
    }
  };
  return { api, p, m, writes, logs, registered, removed, device, accessory, char, advance,
    controller: p.controllers[0], maxActive: () => maxActive };
}
const confirmed = c => c.logs.filter(x => x.includes('Relay controller endpoint:') && x.includes('confirmed'));

test('native relay exposes only Switch On and conventional accessory information', async t => {
  const c = await platform(t), a = c.accessory(), S = c.api.hap.Service, C = c.api.hap.Characteristic;
  assert.equal(c.registered.length, 1); assert.equal(a.UUID, c.api.hap.uuid.generate(identity()));
  assert.deepEqual(a.services.map(s => s.UUID), [S.AccessoryInformation.UUID, S.Switch.UUID]);
  const info = a.getService(S.AccessoryInformation);
  assert.equal(info.getCharacteristic(C.Manufacturer).value, 'Advantage Air');
  assert.equal(info.getCharacteristic(C.Model).value, 'MyPlace');
  assert.match(info.getCharacteristic(C.SerialNumber).value, /^AA-/);
  assert.equal(a.displayName, 'Synthetic Output'); assert.equal(await c.char().handleGetRequest(), false);
  assert.deepEqual(a.getService(S.Switch).characteristics.map(ch => ch.UUID).sort(), [C.Name.UUID, C.On.UUID].sort());
  assert.equal(c.writes.length, 0);
});
for (const value of [0, 1, 100, 'true', 'false', null, undefined, NaN, {}, []]) {
  test('native relay setter independently rejects non-Boolean ' + String(value), () => {
    const api = new HomebridgeAPI(), a = new api.platformAccessory('Output', api.hap.uuid.generate(identity())), writes = [];
    new RelayAccessory(api, a, { read: () => false, write: on => writes.push(on) });
    const ch = a.getService(api.hap.Service.Switch).getCharacteristic(api.hap.Characteristic.On);
    assert.throws(() => ch.setHandler(value), e => e.hapStatus === api.hap.HAPStatus.INVALID_VALUE_IN_REQUEST);
    assert.equal(writes.length, 0);
  });
}
for (const invert of [false, true]) {
  test('production relay policy admits the owned native Boolean command and confirms once: invert ' + invert, async t => {
    const c = await platform(t, { overrides: [{ controllerId: 'synthetic', id: 'output', invert }] });
    assert.equal(await c.char().handleGetRequest(), invert);
    assert.equal(c.controller.relayManager.qualifies(identity()), true);
    assert.equal(c.controller.relayManager.qualifies(identity('missing')), false);
    assert.equal(c.controller.relayManager.qualifies(identity('output', 'replacement')), false);
    await c.char().handleSetRequest(!invert); await flush(); await c.advance(1500);
    assert.deepEqual(c.writes, [{ route: '/setThings', method: 'GET', payload: { output: { id: 'output', value: 100 } } }]);
    assert.equal(confirmed(c).length, 1); assert.equal(await c.char().handleGetRequest(), !invert);
    await c.char().handleSetRequest(invert); await c.advance(1500);
    assert.equal(c.writes.length, 2); assert.equal(c.writes[1].payload.output.value, 0);
    assert.equal(await c.char().handleGetRequest(), invert);
    await c.char().handleSetRequest(invert); await c.advance(1500);
    assert.equal(c.writes.length, 2, 'fresh same-state preflight suppresses another write');
    c.m.data.myThings.things.output.value = 100; await c.advance(31000);
    assert.equal(await c.char().handleGetRequest(), !invert); assert.equal(c.writes.length, 2);
  });
}
const invalid = {
  textual: d => {
    d.myThings.things.output.channelDipState = '8';
  },
  unknown: d => {
    d.myThings.things.output.channelDipState = 99;
  },
  invalidEndpoint: d => {
    d.myThings.things.output.value = 50;
  },
  partial: d => {
    d.myThings.things.bad = {};
  },
  duplicate: d => {
    d.myThings.things.copy = { ...d.myThings.things.output };
  },
  mismatch: d => {
    d.myThings.things.output.id = 'wrong';
  },
  missing: d => {
    delete d.myThings;
  },
  invalidSystem: d => {
    d.system = null;
  },
  lightingCollision: d => {
    d.myLights = { lights: { output: { id: 'output', relay: true, state: 'off' } } };
  },
  uncertainLighting: d => {
    d.system.hasLights = true;
  },
};
for (const [name, mutate] of Object.entries(invalid)) {
  test('production relay registration fails closed: ' + name, async t => {
    const data = fixture(); mutate(data); const c = await platform(t, { data });
    assert.equal(c.accessory(), undefined); assert.equal(c.controller.relayManager.qualifies(identity()), false);
    assert.throws(() => c.controller.poller.requestThingRelay(identity(), true)); assert.equal(c.writes.length, 0);
  });
  test('production relay retains unavailable cache and recovers: ' + name, async t => {
    const c = await platform(t), a = c.accessory(), services = [...a.services]; mutate(c.m.data); await c.advance(31000);
    assert.equal(c.accessory(), a); assert.deepEqual(a.services, services); assert.equal(c.removed.length, 0);
    await assert.rejects(c.char().handleGetRequest()); await assert.rejects(c.char().handleSetRequest(true));
    assert.equal(c.writes.length, 0); c.m.data = fixture(); await c.advance(31000);
    assert.equal(await c.char().handleGetRequest(), false); assert.equal(c.accessory(), a);
    assert.equal(c.registered.length, name === 'lightingCollision' ? 2 : 1);
  });
}
for (const overrides of [[{ disabled: true }], [{ invert: 'true' }], [{ type: 'gate' }], [{}, {}]]) {
  test('saved relay override cannot independently grant operation: ' + JSON.stringify(overrides), async t => {
    const c = await platform(t, { overrides: overrides.map(o => ({ controllerId: 'synthetic', id: 'output', ...o })) });
    assert.equal(c.accessory(), undefined); assert.throws(() => c.controller.poller.requestThingRelay(identity(), true)); assert.equal(c.writes.length, 0);
  });
}
for (const dip of [1, 8]) {
  test('current object ownership prevents removed ' + dip + ' callback revival (F02)', async t => {
    const c = await platform(t, { dip }), a = c.accessory(), [service, , field, value] = family(dip);
    const old = a.getService(c.api.hap.Service[service]).getCharacteristic(c.api.hap.Characteristic[field]).setHandler;
    c.device.things = [{ controllerId: 'synthetic', id: 'output', disabled: true }]; await c.advance(31000);
    assert.equal(c.removed.length, 1); assert.equal(c.accessory(), undefined); assert.throws(() => old(value));
    c.device.things = undefined; await c.advance(31000); const current = c.accessory();
    assert.notEqual(current, a); assert.equal(current.UUID, a.UUID); assert.equal(c.registered.length, 2);
    assert.throws(() => old(value)); assert.equal(c.writes.length, 0);
    await current.getService(c.api.hap.Service[service]).getCharacteristic(c.api.hap.Characteristic[field]).handleSetRequest(value);
    await c.advance(1500); assert.equal(c.writes.length, 1); assert.equal(c.writes[0].payload.output.value, 100);
  });
}

const transitions = [[8, 1], [1, 8], [8, 3], [3, 8], [8, 4], [4, 8], [1, 3], [3, 1], [1, 4], [4, 1],
  [8, 2], [2, 8], [8, 10], [10, 8], [8, 5], [5, 8], [2, 10], [10, 2], [2, 5], [5, 2], [8, 99], [8, 9], [8, '8']];
for (const [from, to] of transitions) {
  test('actual platform ordering retains family ' + from + ' through ' + to + ' transition, Disable and re-enable (F01)', async t => {
    const c = await platform(t, { dip: from }), a = c.accessory(), services = [...a.services], context = JSON.stringify(a.context);
    const [service, read, write, value] = family(from);
    c.m.data.myThings.things.output.channelDipState = to;
    for (const disabled of [false, true, false]) {
      c.device.things = [{ controllerId: 'synthetic', id: 'output', disabled }]; await c.advance(31000);
      assert.equal(c.accessory(), a); assert.deepEqual(a.services, services); assert.equal(JSON.stringify(a.context), context);
      assert.equal(c.removed.length, 0); assert.equal(c.registered.length, 1);
      await assert.rejects(a.getService(c.api.hap.Service[service]).getCharacteristic(c.api.hap.Characteristic[read]).handleGetRequest());
      await assert.rejects(a.getService(c.api.hap.Service[service]).getCharacteristic(c.api.hap.Characteristic[write]).handleSetRequest(value));
      assert.equal(c.controller.relayManager.qualifies(identity()), false); assert.equal(c.writes.length, 0);
    }
  });
}

test('production mixed service cache preparation preserves every object and quarantines all four families', async t => {
  let original, services, context;
  const c = await platform(t, { cached: (api, p) => {
    original = new api.platformAccessory('Mixed', api.hap.uuid.generate(identity()));
    original.context = { advantageAirRelay: true, advantageAirBlind: true, advantageAirGarage: true, advantageAirThingLight: true, unrelated: 'preserved' };
    for (const service of ['Switch', 'WindowCovering', 'GarageDoorOpener', 'Lightbulb']) {
      original.addService(api.hap.Service[service]);
    }
    services = [...original.services]; context = JSON.stringify(original.context); p.configureAccessory(original);
  } });
  for (const disabled of [false, true, false]) {
    c.device.things = [{ controllerId: 'synthetic', id: 'output', disabled }]; await c.advance(31000);
    assert.equal(c.accessory(), original); assert.deepEqual(original.services, services); assert.equal(JSON.stringify(original.context), context);
    for (const dip of [8, 1, 3, 4]) {
      const [service, read, write, value] = family(dip), s = original.getService(c.api.hap.Service[service]);
      await assert.rejects(s.getCharacteristic(c.api.hap.Characteristic[read]).handleGetRequest());
      await assert.rejects(s.getCharacteristic(c.api.hap.Characteristic[write]).handleSetRequest(value));
    }
  }
  assert.equal(c.registered.length, 0); assert.equal(c.removed.length, 0); assert.equal(c.writes.length, 0);
});

test('relay compatible cache restoration is unavailable before observation and preserves object and services', async t => {
  let a, services;
  const c = await platform(t, { cached: (api, p) => {
    a = new api.platformAccessory('Cached', api.hap.uuid.generate(identity())); a.context.advantageAirRelay = true;
    a.addService(api.hap.Service.Switch); services = [...a.services]; p.configureAccessory(a);
    assert.throws(() => a.getService(api.hap.Service.Switch).getCharacteristic(api.hap.Characteristic.On).getHandler());
  } });
  assert.equal(c.accessory(), a); assert.deepEqual(a.services, services); assert.equal(c.registered.length, 0);
  assert.equal(await c.char().handleGetRequest(), false); assert.equal(a.displayName, 'Synthetic Output');
  c.m.data.myThings.things.output.name = 'Renamed'; await c.advance(31000);
  assert.equal(c.accessory(), a); assert.equal(a.displayName, 'Renamed'); assert.equal(c.writes.length, 0);
});

test('relay production authority is revoked for cache replacement and shutdown', async t => {
  const c = await platform(t), a = c.accessory(), setter = c.char().setHandler;
  const replacement = new c.api.platformAccessory('Replacement object', a.UUID);
  replacement.context.advantageAirRelay = true; replacement.addService(c.api.hap.Service.Switch);
  c.p.accessories.set(a.UUID, replacement); assert.throws(() => setter(true));
  assert.equal(c.controller.relayManager.qualifies(identity()), false);
  assert.throws(() => c.controller.poller.requestThingRelay(identity(), true)); await c.advance(31000);
  assert.equal(c.controller.relayManager.qualifies(identity()), false); assert.equal(c.registered.length, 1);
  c.p.accessories.set(a.UUID, a); await c.advance(31000); assert.equal(c.controller.relayManager.qualifies(identity()), true);
  c.api.emit('shutdown'); assert.throws(() => setter(true)); assert.throws(() => c.controller.poller.requestThingRelay(identity(), true));
  assert.equal(c.writes.length, 0);
});

test('inversion changes preserve relay identity and do not independently issue commands', async t => {
  const c = await platform(t), a = c.accessory();
  c.device.things = [{ controllerId: 'synthetic', id: 'output', invert: true }]; await c.advance(31000);
  assert.equal(c.accessory(), a); assert.equal(await c.char().handleGetRequest(), true); assert.equal(c.writes.length, 0);
  assert.equal(c.registered.length, 1); assert.equal(c.removed.length, 0);
});

for (const mode of ['reject', 'ambiguous', 'ambiguousMismatch', 'mismatch']) {
  test('native relay ' + mode + ' uses bounded confirmation, no resend, and observation recovery', async t => {
    const c = await platform(t); c.m.mode = mode;
    if (mode === 'reject') {
      c.m.afterWrite = () => {};
    }
    await c.char().handleSetRequest(true); await c.advance(mode === 'ambiguous' ? 2000 : 31000);
    assert.equal(c.writes.length, 1); assert.equal(c.writes[0].route, '/setThings');
    t.diagnostic(JSON.stringify({ mode, writes: c.writes, confirmations: confirmed(c), status: c.char().statusCode }));
    if (mode === 'ambiguous') {
      assert.equal(await c.char().handleGetRequest(), true); assert.equal(confirmed(c).length, 1);
    } else {
      assert.equal(confirmed(c).length, 0); assert.equal(c.m.data.myThings.things.output.value, 0);
      assert(c.logs.some(x => x.some(v => typeof v === 'string' && v.includes('Relay command failed'))));
      if (mode !== 'reject') {
        await assert.rejects(c.char().handleGetRequest());
      }
    }
    c.m.mode = ''; await c.advance(31000); assert.equal(c.writes.length, 1);
    assert.equal(await c.char().handleGetRequest(), mode === 'ambiguous');
  });
}

for (const revoke of ['disable', 'invert', 'capability', 'controller', 'partial', 'ownership']) {
  test('relay confirmation cannot survive revoked ' + revoke, async t => {
    const c = await platform(t);
    c.m.afterWrite = () => {
      if (revoke === 'disable' || revoke === 'invert') {
        c.device.things = [{ controllerId: 'synthetic', id: 'output', [revoke === 'disable' ? 'disabled' : 'invert']: true }];
      } else if (revoke === 'capability') {
        c.m.data.myThings.things.output.channelDipState = 1;
      } else if (revoke === 'controller') {
        c.m.data.system.mid = 'replacement';
      } else if (revoke === 'partial') {
        c.m.data.myThings.things.bad = {};
      } else {
        c.p.accessories.delete(c.accessory().UUID);
      }
    };
    const old = c.char(); await old.handleSetRequest(true); await c.advance(31000);
    assert.equal(c.writes.length, 1); assert.equal(confirmed(c).length, 0); await assert.rejects(old.handleGetRequest());
  });
}

test('shared queue coalesces and supersedes native relay intents without unrelated corruption', async t => {
  const data = fixture(); data.myThings.things.second = { id: 'second', channelDipState: 8, value: 0 };
  const c = await platform(t, { data }); let release;
  c.m.holdWrite = new Promise(resolve => {
    release = resolve;
  });
  await c.char().handleSetRequest(true); await flush();
  await c.char('second').handleSetRequest(true);
  assert.equal(await c.char('second').handleGetRequest(), true);
  assert.equal(c.controller.poller.readThingRelay(identity('second')), false);
  await c.char('second').handleSetRequest(true); await c.char('second').handleSetRequest(false);
  assert.equal(await c.char('second').handleGetRequest(), false);
  assert.equal(c.writes.length, 1); release(); delete c.m.holdWrite; await c.advance(2500);
  assert.equal(c.writes.length, 1); assert.equal(await c.char().handleGetRequest(), true);
  assert.equal(await c.char('second').handleGetRequest(), false); assert.equal(c.maxActive(), 1);
});

test('revoked eligibility while waiting for native relay dispatch produces zero relay writes', async t => {
  const data = fixture(); data.myThings.things.first = { id: 'first', channelDipState: 8, value: 0 };
  const c = await platform(t, { data }); let release;
  c.m.holdWrite = new Promise(resolve => {
    release = resolve;
  });
  await c.char('first').handleSetRequest(true); await flush(); await c.char().handleSetRequest(true);
  c.device.things = [{ controllerId: 'synthetic', id: 'output', disabled: true }];
  await assert.rejects(c.char().handleGetRequest());
  release(); delete c.m.holdWrite;
  await c.advance(2500); assert.equal(c.writes.length, 1); assert.equal(c.writes[0].payload.first.value, 100);
});

test('shutdown during a native relay write prevents confirmation and stale callback use', async t => {
  const c = await platform(t); let release;
  c.m.holdWrite = new Promise(resolve => {
    release = resolve;
  });
  const ch = c.char(); await ch.handleSetRequest(true); await flush(); c.api.emit('shutdown'); release(); await flush();
  assert.equal(c.writes.length, 1); assert.equal(confirmed(c).length, 0); await assert.rejects(ch.handleSetRequest(false));
});

test('ordinary-light exclusion cannot grant a colliding relay identity', async t => {
  const data = fixture(); data.myLights = { lights: { output: { id: 'output', relay: true, state: 'off' } } };
  const c = await platform(t, { data, device: { excludedLightIds: ['output'] } });
  assert.equal(c.p.accessories.size, 0);
  assert.equal(c.accessory(), undefined); assert.equal(c.controller.relayManager.qualifies(identity()), false);
  assert.throws(() => c.controller.poller.requestThingRelay(identity(), true)); assert.equal(c.writes.length, 0);
});

test('duplicate production controller cannot remove or claim the owning relay', async t => {
  const c = await platform(t, { extraDevices: [{ ipAddress: '192.0.2.2', things: [{ controllerId: 'synthetic', id: 'output', disabled: true }] }] });
  assert.equal(c.registered.length, 1); assert.equal(c.removed.length, 0);
  assert(c.logs.some(x => x.join(' ').includes('Duplicate controller identity')));
  assert.equal(c.p.controllers[1].relayManager.qualifies(identity()), false);
  assert.throws(() => c.p.controllers[1].poller.requestThingRelay(identity(), true)); assert.equal(c.writes.length, 0);
});

test('shared relay projection is pure, operational without granting command or cache authority', () => {
  for (const raw of [0, 100]) {
    const data = fixture(); data.myThings.things.output.value = raw;
    const before = globalThis.structuredClone(data), overrides = [{ controllerId: 'synthetic', id: 'output', invert: true }];
    const result = configureThings({ data, lastAttemptFailed: false }, overrides).things[0];
    assert.equal(result.operational, true); assert.equal(result.qualification, 'supported');
    assert.equal(result.value.logicalValue, 100 - raw); assert.equal(result.value.reportedValue, raw);
    assert.equal(result.value.physicalState, 'unknown'); assert.deepEqual(data, before);
    assert.deepEqual(overrides, [{ controllerId: 'synthetic', id: 'output', invert: true }]);
  }
});

test('relay manager freshness independently revokes authority without removing the accessory', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  const api = new HomebridgeAPI(), cache = new Map(), writes = [];
  t.mock.method(api, 'registerPlatformAccessories', () => {}); t.mock.method(api, 'updatePlatformAccessories', () => {});
  t.mock.method(api, 'unregisterPlatformAccessories', () => assert.fail('No exclusion configured'));
  const manager = new RelayManager(api, cache, { readThingRelay: () => false, requestThingRelay: (...a) => writes.push(a) }, () => undefined);
  const fresh = () => ({ data: fixture(), lastAttemptFailed: false, lastSuccessAt: Date.now() }); manager.update(fresh());
  const a = cache.values().next().value, ch = a.getService(api.hap.Service.Switch).getCharacteristic(api.hap.Characteristic.On);
  for (const time of [undefined, '100000', NaN, Infinity, 100001, 10000, 9999]) {
    manager.update({ ...fresh(), lastSuccessAt: time }); assert.equal(manager.qualifies(identity()), false);
    assert.throws(() => ch.setHandler(true)); assert.equal(cache.get(a.UUID), a);
  }
  manager.update({ ...fresh(), lastAttemptFailed: true }); assert.throws(() => ch.setHandler(true));
  manager.update(fresh()); assert.equal(manager.qualifies(identity()), true); assert.equal(writes.length, 0); manager.stop();
});

test('production native families coexist and serialize relay, blind, garage, lighting and HVAC requests', async t => {
  const data = fixture();
  for (const [id, dip] of [['blind', 1], ['garage', 3], ['thingLight', 4]]) {
    data.myThings.things[id] = { id, name: id, channelDipState: dip, value: 0 };
  }
  data.myLights = { lights: { ordinary: { id: 'ordinary', name: 'Ordinary', relay: true, state: 'off' } } };
  data.aircons.ac1 = { info: { uid: 'synthetic-ac', name: 'Aircon', state: 'off', mode: 'cool', fan: 'low',
    myZone: 0, constant1: 1, setTemp: 24 }, zones: {
    z01: { name: 'Living', number: 1, type: 1, state: 'open', setTemp: 24, measuredTemp: 23, error: 0 },
    z02: { name: 'Bedroom', number: 2, type: 0, state: 'close', value: 50, error: 0 },
  } };
  const c = await platform(t, { data }), S = c.api.hap.Service, C = c.api.hap.Characteristic;
  const before = [...c.p.accessories.values()], serviceLists = before.map(a => [...a.services]);
  assert.equal(new Set(before.map(a => a.UUID)).size, before.length);
  for (const [id, service] of [['output', S.Switch], ['blind', S.WindowCovering], ['garage', S.GarageDoorOpener], ['thingLight', S.Lightbulb]]) {
    assert(c.accessory(id).getService(service));
    assert.equal(c.controller.relayManager.qualifies(identity(id)), id === 'output');
  }
  const ordinary = before.find(a => a.context.advantageAirLight === true);
  const thermostat = before.find(a => a.context.advantageAirThermostat === true);
  const fan = before.find(a => a.getService(S.Fan));
  const zone = before.find(a => a.context.advantageAirZoneSwitch === true);
  assert(ordinary); assert(thermostat); assert(fan); assert(zone);
  await c.char().handleSetRequest(true);
  await c.char('blind', 'TargetPosition', 'WindowCovering').handleSetRequest(100);
  await c.char('garage', 'TargetDoorState', 'GarageDoorOpener').handleSetRequest(0);
  await c.char('thingLight', 'On', 'Lightbulb').handleSetRequest(true);
  await ordinary.getService(S.Lightbulb).getCharacteristic(C.On).handleSetRequest(true);
  await thermostat.getService(S.Thermostat).getCharacteristic(C.TargetHeatingCoolingState).handleSetRequest(C.TargetHeatingCoolingState.COOL);
  await c.advance(15000);
  assert.equal(c.writes.length, 6, JSON.stringify({ writes: c.writes, logs: c.logs })); assert.equal(c.maxActive(), 1);
  assert.deepEqual(c.writes.map(w => w.route), ['/setThings', '/setThings', '/setThing', '/setThings', '/setLight', '/setAircon']);
  assert.equal(c.m.data.myThings.things.output.value, 100); assert.equal(confirmed(c).length, 1);
  assert.equal(c.m.data.aircons.ac1.info.state, 'on'); assert.equal(c.m.data.myLights.lights.ordinary.state, 'on');
  assert.equal(c.removed.length, 0); assert.equal(c.registered.length, before.length);
  for (const [i, a] of before.entries()) {
    assert.equal(c.p.accessories.get(a.UUID), a); assert.deepEqual(a.services, serviceLists[i]);
  }
});

test('independent controllers with identical relay IDs keep separate policy, overrides and transport', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const api = new HomebridgeAPI(), first = fixture(), second = fixture(), writes = [];
  second.system.mid = 'second'; const datasets = { '192.0.2.1': first, '192.0.2.2': second };
  t.mock.method(globalThis, 'fetch', async url => {
    const data = datasets[url.hostname];
    if (url.pathname !== '/getSystemData') {
      const payload = JSON.parse(url.searchParams.get('json')); writes.push({ host: url.hostname, route: url.pathname, payload });
      data.myThings.things.output.value = payload.output.value;
    }
    return new globalThis.Response(JSON.stringify(data));
  });
  const log = Object.fromEntries(['info', 'warn', 'debug', 'error'].map(k => [k, () => {}]));
  const p = new AdvantageAirPlatform(log, { platform: 'AdvantageAir', devices: [{ ipAddress: '192.0.2.1' },
    { ipAddress: '192.0.2.2', things: [{ controllerId: 'second', id: 'output', invert: true }] }] }, api);
  api.emit('didFinishLaunching'); await flush(); t.after(() => api.emit('shutdown'));
  const a = p.accessories.get(api.hap.uuid.generate(identity())), b = p.accessories.get(api.hap.uuid.generate(identity('output', 'second')));
  assert(a); assert(b); assert.notEqual(a.UUID, b.UUID);
  const ca = a.getService(api.hap.Service.Switch).getCharacteristic(api.hap.Characteristic.On);
  const cb = b.getService(api.hap.Service.Switch).getCharacteristic(api.hap.Characteristic.On);
  assert.equal(await ca.handleGetRequest(), false); assert.equal(await cb.handleGetRequest(), true);
  assert.throws(() => p.controllers[0].poller.requestThingRelay(identity('output', 'second'), false));
  assert.throws(() => p.controllers[1].poller.requestThingRelay(identity(), true));
  await ca.handleSetRequest(true); await cb.handleSetRequest(false);
  for (let i = 0; i < 30; i++) {
    t.mock.timers.tick(100); await flush();
  }
  assert.equal(writes.length, 2); assert.deepEqual(new Set(writes.map(w => w.host)), new Set(Object.keys(datasets)));
  assert(writes.every(w => w.route === '/setThings' && w.payload.output.value === 100));
  assert.equal(await ca.handleGetRequest(), true); assert.equal(await cb.handleGetRequest(), false);
});

test('explicit rejection faults the native relay before a subsequent successful observation', async t => {
  const c = await platform(t); c.m.mode = 'reject';
  await c.char().handleSetRequest(true); await flush();
  assert.equal(c.writes.length, 1); assert.equal(c.m.data.myThings.things.output.value, 0); assert.equal(confirmed(c).length, 0);
  await assert.rejects(c.char().handleGetRequest(), e => e === c.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  c.m.mode = ''; await c.advance(31000); assert.equal(await c.char().handleGetRequest(), false); assert.equal(c.writes.length, 1);
});

// F01: the single On characteristic presents intent while confirmation still requires readback.
function recordChanges(ch) {
  const events = [];
  ch.on('change', ({ oldValue, newValue, reason }) => {
    if (oldValue !== newValue) {
      events.push({ at: Date.now(), oldValue, newValue, reason });
    }
  });
  return events;
}

for (const target of [true, false]) {
  for (const invert of [false, true]) {
    test('F01 stable native relay transition to ' + target + ', invert ' + invert, async t => {
      const data = fixture(), raw = target !== invert ? 100 : 0;
      data.myThings.things.output.value = 100 - raw;
      const c = await platform(t, { data, overrides: [{ controllerId: 'synthetic', id: 'output', invert }] });
      const ch = c.char(), coordinator = c.controller.poller, initial = await ch.handleGetRequest();
      assert.equal(initial, !target);
      const events = recordChanges(ch);
      const snapshot = () => ({ at: Date.now(), value: ch.value, observed: coordinator.readThingRelay(identity()),
        pending: coordinator.readThingRelay(identity(), true), confirmations: confirmed(c).length });
      // Leave the first readback at the old endpoint. Exercise a concurrent GET in the inverted cases.
      c.m.mode = 'mismatch';
      const set = ch.handleSetRequest(target);
      const concurrent = invert ? ch.handleGetRequest() : undefined;
      const response = await set;
      const admission = snapshot();
      await flush();
      const preflight = snapshot();
      await c.advance(1100);
      const stale = snapshot(), pendingGet = await ch.handleGetRequest();
      c.m.data.myThings.things.output.value = raw;
      await c.advance(1000);
      const final = snapshot();
      const sequence = [initial, ...events.map(e => e.newValue)];
      t.diagnostic(JSON.stringify({ target, invert, sequence, events, admission, preflight, stale, pendingGet,
        response: response ?? null, concurrent: await concurrent, final, writes: c.writes, permissions: ch.props.perms }));
      assert.deepEqual(c.writes, [{ route: '/setThings', method: 'GET', payload: { output: { id: 'output', value: raw } } }]);
      assert.equal(final.confirmations, 1);
      assert.equal(final.observed, target);
      assert.equal(final.value, target);
      assert.deepEqual(sequence, [initial, target], 'F01 reversal or duplicate target transition');
      for (const sample of [admission, preflight, stale]) {
        assert.equal(sample.value, target);
        assert.equal(sample.observed, !target);
        assert.equal(sample.pending, target);
        assert.equal(sample.confirmations, 0);
      }
      assert.equal(pendingGet, target);
      if (invert) {
        assert.equal(await concurrent, target);
      }
      assert.equal(response, target);
      assert.equal(ch.props.perms.filter(p => p === c.api.hap.Perms.WRITE_RESPONSE).length, 1);
      c.m.data.myThings.things.output.value = 100 - raw;
      await c.advance(31000);
      assert.equal(ch.value, !target);
      assert.equal(await ch.handleGetRequest(), !target);
      assert.equal(c.writes.length, 1);
    });
  }

  test('F01 HAP characteristic and outer accessory response for ' + target, async t => {
    const data = fixture();
    data.myThings.things.output.value = target ? 0 : 100;
    const c = await platform(t, { data }), ch = c.char();
    const { Perms, Accessory } = c.api.hap;
    for (const perm of [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.NOTIFY, Perms.WRITE_RESPONSE]) {
      assert.equal(ch.props.perms.filter(p => p === perm).length, 1);
    }
    // Exercise HAP's real wrapper with only the unpublished accessory lookup supplied by the fixture.
    const result = await Accessory.prototype.handleCharacteristicWrite.call({ findCharacteristic: () => ch },
      {}, { aid: 2, iid: 3, value: target, r: true }, 0);
    assert.equal(result.status, 0);
    assert.equal(ch.value, target);
    if (target || result.value !== undefined) {
      assert.equal(result.value, Number(target));
    }
    t.diagnostic(JSON.stringify({ target, outer: result, cached: ch.value }));
    await c.advance(1500);
    assert.equal(c.writes.length, 1);
    assert.equal(confirmed(c).length, 1);
  });
}

test('F01 setter returns the reader after admission rather than echoing its argument', () => {
  const api = new HomebridgeAPI(), a = new api.platformAccessory('Relay', api.hap.uuid.generate(identity()));
  const calls = [];
  new RelayAccessory(api, a, {
    write: on => calls.push(on),
    read: () => {
      calls.push('read');
      return false;
    },
  });
  const on = a.getService(api.hap.Service.Switch).getCharacteristic(api.hap.Characteristic.On);
  assert.equal(on.setHandler(true), false);
  assert.deepEqual(calls, [true, 'read']);
});

test('F01 latest request survives readback of the opposing in-flight command', async t => {
  const c = await platform(t), ch = c.char(), events = recordChanges(ch);
  await ch.handleSetRequest(true);
  await flush();
  assert.equal(c.writes.length, 1);
  assert.equal(await ch.handleSetRequest(false), false);
  await c.advance(1100);
  assert.equal(c.controller.poller.readThingRelay(identity()), true);
  assert.equal(await ch.handleGetRequest(), false);
  await c.advance(1200);
  assert.deepEqual(c.writes.map(w => w.payload.output.value), [100, 0]);
  assert.deepEqual(events.map(e => e.newValue), [true, false]);
  assert.equal(c.controller.poller.readThingRelay(identity()), false);
  assert.equal(c.maxActive(), 1);
  t.diagnostic(JSON.stringify({ events, writes: c.writes, confirmations: confirmed(c) }));
});

test('F01 failed readback ends pending availability and fresh observation restores the relay', async t => {
  const c = await platform(t), ch = c.char();
  await ch.handleSetRequest(true);
  await flush();
  c.m.failed = true;
  await c.advance(31000);
  await assert.rejects(ch.handleGetRequest(), e => e === c.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  await assert.rejects(ch.handleSetRequest(false));
  assert.equal(confirmed(c).length, 0);
  assert.equal(c.writes.length, 1);
  c.m.data.myThings.things.output.value = 0;
  c.m.failed = false;
  await c.advance(31000);
  assert.equal(await ch.handleGetRequest(), false);
  assert.equal(c.writes.length, 1);
  assert.equal(confirmed(c).length, 0);
});

test('pending native On remains distinct from observed-only feedback until fresh confirmation', async t => {
  const c = await platform(t); let release;
  c.m.holdWrite = new Promise(resolve => {
    release = resolve;
  });
  await c.char().handleSetRequest(true); await flush();
  assert.equal(await c.char().handleGetRequest(), true);
  assert.equal(c.controller.poller.readThingRelay(identity()), false);
  assert.equal(confirmed(c).length, 0);
  release(); await c.advance(1500); assert.equal(await c.char().handleGetRequest(), true); assert.equal(c.writes.length, 1);
});

test('conflicting ordinary-light and relay cache markers cannot add a service during platform preparation', async t => {
  let original, services, context;
  const c = await platform(t, { cached: (api, p) => {
    original = new api.platformAccessory('Conflicting cache', api.hap.uuid.generate(identity()));
    original.context = { advantageAirRelay: true, advantageAirLight: true, unrelated: 'retained' };
    original.addService(api.hap.Service.Switch); services = [...original.services]; context = JSON.stringify(original.context);
    p.configureAccessory(original);
  } });
  assert.equal(c.accessory(), original); assert.deepEqual(original.services, services);
  assert.equal(JSON.stringify(original.context), context); assert.equal(c.registered.length, 0); assert.equal(c.removed.length, 0);
  await assert.rejects(c.char().handleGetRequest()); await assert.rejects(c.char().handleSetRequest(true));
  assert.equal(c.writes.length, 0); assert.equal(c.controller.relayManager.qualifies(identity()), false);
});
