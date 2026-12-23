import '../helpers/coordinatorClock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, URL } from 'node:url';
import { BlindAccessory } from '../../dist/accessories/blindAccessory.js';
import { BlindManager } from '../../dist/accessories/blindManager.js';
import { GarageDoorManager } from '../../dist/accessories/garageDoorManager.js';
import { LightManager } from '../../dist/accessories/lightManager.js';
import { eligibleThingBlind } from '../../dist/api/thingBlindCommand.js';
import { AdvantageAirPlatform } from '../../dist/platform.js';

const require = createRequire(import.meta.url);
const { HomebridgeAPI } = await import(new URL('./api.js', pathToFileURL(require.resolve('homebridge'))).href);
const identity = (id = 'blind1', mid = 'synthetic') => JSON.stringify(['AdvantageAir', mid, 'thing', id]);
const fixture = () => ({ system: { mid: 'synthetic', hasLights: false }, aircons: {}, myThings: { things: {
  blind1: { id: 'blind1', name: 'Bedroom Blind', channelDipState: 1, value: 0 },
  blind2: { id: 'blind2', name: 'Bedroom Blind', channelDipState: 2, value: 100 },
} } });
const snapshot = () => ({ data: fixture(), lastAttemptFailed: false, lastSuccessAt: Date.now() });
const flush = async () => {
  for (let n = 0; n < 100; n++) {
    await Promise.resolve();
  }
};
function accessory() {
  const api = new HomebridgeAPI();
  const a = new api.platformAccessory('Blind', api.hap.uuid.generate(identity()));
  const m = { current: 0, pending: undefined, failed: false, writes: [] };
  const options = { read: target => {
    if (m.failed) {
      throw new Error('Unavailable');
    }
    return target ? m.pending ?? m.current : m.current;
  }, write: value => {
    if (m.failed) {
      throw new Error('Unavailable');
    }
    m.writes.push(value); m.pending = value;
  } };
  const handler = new BlindAccessory(api, a, options);
  const service = a.getService(api.hap.Service.WindowCovering);
  const char = name => service.getCharacteristic(api.hap.Characteristic[name]);
  return { api, a, m, options, handler, service, char };
}
test('one WindowCovering, required characteristics, endpoint metadata and no optional motion controls', () => {
  const c = accessory(); const { Characteristic: C, Perms } = c.api.hap;
  assert.equal(c.a.services.filter(s => s.UUID === c.api.hap.Service.WindowCovering.UUID).length, 1);
  for (const name of ['CurrentPosition', 'TargetPosition', 'PositionState']) {
    assert(c.service.testCharacteristic(C[name]));
  }
  const props = c.char('TargetPosition').props;
  assert.deepEqual([props.minValue, props.maxValue, props.minStep, props.validValues], [0, 100, 100, [0, 100]]);
  for (const perm of [Perms.PAIRED_READ, Perms.PAIRED_WRITE, Perms.NOTIFY, Perms.WRITE_RESPONSE]) {
    assert(props.perms.includes(perm));
  }
  for (const name of ['HoldPosition', 'ObstructionDetected', 'CurrentHorizontalTiltAngle', 'TargetHorizontalTiltAngle',
    'CurrentVerticalTiltAngle', 'TargetVerticalTiltAngle']) {
    assert.equal(c.service.testCharacteristic(C[name]), false);
  }
});
test('observed endpoint stays separate from admitted target and PositionState never invents movement', async () => {
  const c = accessory(); await c.char('TargetPosition').handleSetRequest(100);
  assert.deepEqual(c.m.writes, [100]); c.handler.update();
  assert.equal(await c.char('CurrentPosition').handleGetRequest(), 0);
  assert.equal(await c.char('TargetPosition').handleGetRequest(), 100);
  assert.equal(await c.char('PositionState').handleGetRequest(), c.api.hap.Characteristic.PositionState.STOPPED);
  c.m.current = 100; c.m.pending = undefined; c.handler.update();
  assert.equal(await c.char('CurrentPosition').handleGetRequest(), 100);
});
for (const value of [1, 50, 99, -1, 101, 0.5, true, false, '0', '100', NaN, Infinity, null, undefined]) {
  test('accessory setter independently rejects unsupported value ' + String(value), () => {
    const c = accessory();
    assert.throws(() => c.char('TargetPosition').setHandler(value), e => e.hapStatus === c.api.hap.HAPStatus.INVALID_VALUE_IN_REQUEST);
    assert.equal(c.m.writes.length, 0);
  });
}
test('installed HAP rejects intermediate numeric client writes before invoking setter', async () => {
  const c = accessory();
  for (const value of [1, 50, 99, -1, 101, 0.5]) {
    await assert.rejects(c.char('TargetPosition').handleSetRequest(value, {}),
      e => e === c.api.hap.HAPStatus.INVALID_VALUE_IN_REQUEST);
  }
  assert.equal(c.m.writes.length, 0);
  await c.char('TargetPosition').handleSetRequest(100, {}); assert.deepEqual(c.m.writes, [100]);
});
test('unavailable characteristics recover, and repeated construction reuses service and replaces handlers', async () => {
  const c = accessory(); c.m.failed = true; c.handler.update();
  for (const name of ['CurrentPosition', 'TargetPosition', 'PositionState']) {
    await assert.rejects(c.char(name).handleGetRequest(), e => e === c.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }
  await assert.rejects(c.char('TargetPosition').handleSetRequest(100));
  c.m.failed = false; c.handler.update();
  new BlindAccessory(c.api, c.a, c.options).update();
  assert.equal(c.a.getService(c.api.hap.Service.WindowCovering), c.service);
  await c.char('TargetPosition').handleSetRequest(100); assert.deepEqual(c.m.writes, [100]);
  assert.equal(await c.char('CurrentPosition').handleGetRequest(), 0);
});
function managed(t) {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const api = new HomebridgeAPI(), cache = new Map(), registered = [], removed = [], writes = [];
  t.mock.method(api, 'registerPlatformAccessories', (_p, _n, entries) => registered.push(...entries));
  t.mock.method(api, 'unregisterPlatformAccessories', (_p, _n, entries) => removed.push(...entries));
  t.mock.method(api, 'updatePlatformAccessories', () => {});
  const m = { state: snapshot(), overrides: undefined };
  const policy = { blinds: true, overrides: () => m.overrides, qualifies: () => false };
  const coordinator = { readThingBlind: id => eligibleThingBlind(m.state, id, policy).logical,
    requestThingBlind: (...args) => writes.push(args) };
  const manager = new BlindManager(api, cache, coordinator, policy.overrides);
  const get = (id = 'blind1', mid = 'synthetic') => cache.get(api.hap.uuid.generate(identity(id, mid)));
  const char = (name = 'CurrentPosition', id = 'blind1') => get(id).getService(api.hap.Service.WindowCovering)
    .getCharacteristic(api.hap.Characteristic[name]);
  const update = () => manager.update(m.state);
  t.after(() => manager.stop());
  return { api, cache, registered, removed, writes, m, coordinator, manager, get, char, update };
}
test('automatic DIP 1/2 registration and identical names remain independent with no commands', async t => {
  const c = managed(t); c.update(); assert.equal(c.registered.length, 2);
  assert.notEqual(c.get().UUID, c.get('blind2').UUID);
  assert.equal(await c.char().handleGetRequest(), 0); assert.equal(await c.char('CurrentPosition', 'blind2').handleGetRequest(), 100);
  assert.equal(c.get().context.advantageAirBlind, true); c.update(); assert.equal(c.registered.length, 2);
  c.manager.stop(); assert.equal(c.writes.length, 0); await assert.rejects(c.char().handleGetRequest());
});
test('rename, inversion and compatible DIP changes preserve object UUID and WindowCovering', async t => {
  const c = managed(t); c.update(); const a = c.get(), service = a.getService(c.api.hap.Service.WindowCovering);
  c.m.state.data.myThings.things.blind1.name = 'Renamed'; c.m.state.data.myThings.things.blind1.channelDipState = 2;
  c.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', invert: true }]; c.update();
  assert.equal(c.get(), a); assert.equal(a.displayName, 'Renamed'); assert.equal(a.getService(c.api.hap.Service.WindowCovering), service);
  assert.equal(await c.char().handleGetRequest(), 100); assert.equal(c.writes.length, 0);
});
const unavailable = {
  failed: c => {
    c.m.state.lastAttemptFailed = true;
  },
  stale: c => {
    c.m.state.lastSuccessAt -= 90000;
  },
  future: c => {
    c.m.state.lastSuccessAt += 1;
  },
  missingData: c => {
    delete c.m.state.data;
  },
  missingCollection: c => {
    delete c.m.state.data.myThings;
  },
  malformed: c => {
    c.m.state.data.myThings.things = [];
  },
  partial: c => {
    c.m.state.data.myThings.things.bad = {};
  },
  missingThing: c => {
    delete c.m.state.data.myThings.things.blind1;
  },
  invalidEndpoint: c => {
    c.m.state.data.myThings.things.blind1.value = 50;
  },
  missingEndpoint: c => {
    delete c.m.state.data.myThings.things.blind1.value;
  },
  duplicate: c => {
    c.m.state.data.myThings.things.copy = { ...c.m.state.data.myThings.things.blind1 };
  },
  replacement: c => {
    c.m.state.data.system.mid = 'replacement';
  },
  collision: c => {
    c.m.state.data.myLights = { lights: { blind1: { id: 'blind1', relay: true, state: 'off' } } };
  },
  malformedOverride: c => {
    c.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', disabled: 'true' }];
  },
  duplicateOverride: c => {
    c.m.overrides = Array(2).fill({ controllerId: 'synthetic', id: 'blind1', disabled: true });
  },
  invalidType: c => {
    c.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', type: 'gate' }];
  },
  garage: c => {
    c.m.state.data.myThings.things.blind1.channelDipState = 3;
  },
  light: c => {
    c.m.state.data.myThings.things.blind1.channelDipState = 5;
  },
};
for (const [name, change] of Object.entries(unavailable)) {
  test('retention and automatic recovery without writes: ' + name, async t => {
    const c = managed(t); c.update(); const a = c.get(); change(c); c.update();
    assert.equal(c.get(), a); assert.equal(c.removed.length, 0);
    for (const field of ['CurrentPosition', 'TargetPosition', 'PositionState']) {
      await assert.rejects(c.char(field).handleGetRequest());
    }
    await assert.rejects(c.char('TargetPosition').handleSetRequest(100));
    c.m.state = snapshot(); c.m.overrides = undefined; c.update();
    assert.equal(c.get(), a); assert.equal(await c.char().handleGetRequest(), 0); assert.equal(c.writes.length, 0);
  });
}
test('valid attributable exclusion removes only owned blind, even absent; re-enable restores same UUID', t => {
  const c = managed(t); c.update(); const a = c.get(); delete c.m.state.data.myThings.things.blind1;
  c.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', disabled: true, invert: true }];
  const before = JSON.stringify(c.m.overrides); c.update(); assert.equal(c.get(), undefined); assert.deepEqual(c.removed, [a]);
  assert.equal(JSON.stringify(c.m.overrides), before); c.m.overrides[0].disabled = false; c.m.state = snapshot(); c.update();
  assert.equal(c.get().UUID, a.UUID); assert.equal(c.writes.length, 0);
});
test('incompatible saved type cannot remove an absent blind, and other controller overrides cannot exclude it', t => {
  const c = managed(t); c.update(); const a = c.get(); delete c.m.state.data.myThings.things.blind1;
  for (const override of [{ controllerId: 'synthetic', id: 'blind1', type: 'gate', disabled: true },
    { controllerId: 'other', id: 'blind1', disabled: true }]) {
    c.m.overrides = [override]; c.update(); assert.equal(c.get(), a);
  }
  assert.equal(c.removed.length, 0);
});
test('cached restoration is unavailable before fresh eligibility and reuses existing service', async t => {
  const c = managed(t); c.update(); const a = c.get(), service = a.getService(c.api.hap.Service.WindowCovering);
  c.manager.stop(); BlindManager.prepareCachedAccessory(c.api, a);
  await assert.rejects(c.char().handleGetRequest()); await assert.rejects(c.char('TargetPosition').handleSetRequest(100));
  const restored = new BlindManager(c.api, c.cache, c.coordinator, () => c.m.overrides); restored.update(c.m.state);
  assert.equal(c.get(), a); assert.equal(a.getService(c.api.hap.Service.WindowCovering), service);
  assert.equal(await c.char().handleGetRequest(), 0); assert.equal(c.registered.length, 2); restored.stop();
});
test('identical IDs on independent controllers retain separate UUIDs and overrides', async t => {
  const c = managed(t); c.update(); const original = c.get(); c.m.state.data.system.mid = 'second';
  c.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', disabled: true }];
  const other = new BlindManager(c.api, c.cache, c.coordinator, () => c.m.overrides); other.update(c.m.state);
  assert.equal(c.get(), original); assert(c.get('blind1', 'second')); assert.notEqual(original.UUID, c.get('blind1', 'second').UUID);
  assert.equal(c.removed.length, 0); other.stop();
});
for (const family of ['garage', 'thingLight', 'ordinaryLight']) {
  test('blind and ' + family + ' cache ownership cannot overlap or migrate', async t => {
    const c = managed(t); c.update(); const a = c.get();
    const garage = new GarageDoorManager(c.api, c.cache, {}, () => c.m.overrides);
    const lights = new LightManager(c.api, c.cache, {}, new Set(), () => {}, () => c.m.overrides);
    c.m.state.data.myThings.things.blind1.channelDipState = family === 'garage' ? 3 : 5;
    c.update(); garage.update(c.m.state); lights.update(c.m.state);
    assert.equal(c.get(), a); assert.equal(a.getService(c.api.hap.Service.GarageDoorOpener), undefined);
    assert.equal(a.getService(c.api.hap.Service.Lightbulb), undefined); await assert.rejects(c.char().handleGetRequest());
    c.m.state = snapshot();
    delete a.context.advantageAirBlind;
    const marker = family === 'garage' ? 'advantageAirGarage' : family === 'thingLight' ? 'advantageAirThingLight' : 'advantageAirLight';
    a.context[marker] = true; c.update(); assert.equal(a.context.advantageAirBlind, undefined);
    a.context.advantageAirBlind = true; const context = JSON.stringify(a.context), count = a.services.length;
    GarageDoorManager.prepareCachedAccessory(c.api, a); LightManager.prepareCachedAccessory(c.api, a);
    BlindManager.prepareCachedAccessory(c.api, a); c.update(); garage.update(c.m.state); lights.update(c.m.state);
    assert.equal(JSON.stringify(a.context), context); assert.equal(a.services.length, count);
    await assert.rejects(c.char().handleGetRequest()); await assert.rejects(c.char('TargetPosition').handleSetRequest(100));
    c.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', disabled: true }];
    c.update(); garage.update(c.m.state); lights.update(c.m.state); assert.equal(c.get(), a);
    assert.equal(c.removed.length, 0); assert.equal(c.writes.length, 0); garage.stop(); lights.stop();
  });
}

async function platform(t, invert = false) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const data = fixture(), writes = [], logs = [], m = { mode: '', failed: false };
  t.mock.method(globalThis, 'fetch', async url => {
    if (m.failed) {
      throw new Error('Synthetic unavailable');
    }
    if (url.pathname === '/getSystemData' && m.rejected && m.holdAfterRejection) {
      await m.holdAfterRejection;
    }
    if (url.pathname === '/setThings') {
      const p = JSON.parse(url.searchParams.get('json')); writes.push(p);
      if (m.mode === 'reject' && Object.hasOwn(p, 'blind1')) {
        m.rejected = true;
        return { ok: true, status: 200, text: async () => '{"ack":false}' };
      }
      if (m.mode !== 'mismatch') {
        for (const [id, record] of Object.entries(p)) {
          data.myThings.things[id].value = record.value;
        }
      }
      if (m.mode === 'ambiguous') {
        throw new Error('Synthetic lost response');
      }
    } else {
      assert.equal(url.pathname, '/getSystemData');
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(data) };
  });
  const api = new HomebridgeAPI();
  const config = { platform: 'AdvantageAir', devices: [{ ipAddress: '192.0.2.1', blinds: true,
    things: invert ? [{ controllerId: 'synthetic', id: 'blind1', invert }] : undefined }] };
  const log = Object.fromEntries(['info', 'warn', 'debug', 'error'].map(k => [k, (...args) => logs.push([k, ...args])]));
  const p = new AdvantageAirPlatform(log, config, api); api.emit('didFinishLaunching'); await flush();
  t.after(() => api.emit('shutdown'));
  const char = (field, id = 'blind1') => p.accessories.get(api.hap.uuid.generate(identity(id)))
    .getService(api.hap.Service.WindowCovering).getCharacteristic(api.hap.Characteristic[field]);
  const advance = async ms => {
    for (let n = 0; n < ms; n += 100) {
      t.mock.timers.tick(100); await flush();
    }
  };
  return { api, p, config, data, writes, logs, m, char, advance };
}
for (const invert of [false, true]) {
  test('integrated platform enables blind policy and maps native commands once: invert ' + invert, async t => {
    const c = await platform(t, invert); assert.equal(c.p.accessories.size, 2); assert.equal(c.writes.length, 0);
    await c.char('TargetPosition').handleSetRequest(invert ? 0 : 100); await flush(); await c.advance(1500);
    assert.deepEqual(c.writes, [{ blind1: { id: 'blind1', value: 100 } }]);
    assert.equal(await c.char('CurrentPosition').handleGetRequest(), invert ? 0 : 100);
    assert(c.logs.some(x => x.includes('Bedroom Blind') && x.includes('Sending:') && x.includes('controller endpoint ' + (invert ? 0 : 100))));
    assert.equal(c.data.myThings.things.blind2.value, 100);
  });
}
test('platform cannot qualify unsupported records through user flags, and polling never writes', async t => {
  const c = await platform(t); c.data.myThings.things.relay = { id: 'relay', channelDipState: '8', value: 0 };
  c.config.devices[0].qualifies = true; c.config.devices[0].things = [{ controllerId: 'synthetic', id: 'relay' }];
  await c.advance(31000); assert.equal(c.p.accessories.size, 2); assert.equal(c.writes.length, 0);
  c.api.emit('shutdown'); await assert.rejects(c.char('TargetPosition').handleSetRequest(100)); assert.equal(c.writes.length, 0);
});
test('native fault, unavailable PositionState and automatic read recovery preserve observed endpoints', async t => {
  const c = await platform(t); c.m.mode = 'mismatch'; await c.char('TargetPosition').handleSetRequest(100);
  assert.equal(await c.char('CurrentPosition').handleGetRequest(), 0); assert.equal(await c.char('TargetPosition').handleGetRequest(), 100);
  await c.advance(31000); await assert.rejects(c.char('PositionState').handleGetRequest());
  assert.equal(c.writes.length, 1); c.m.mode = ''; await c.advance(31000);
  assert.equal(await c.char('CurrentPosition').handleGetRequest(), 0);
  c.m.failed = true; await c.advance(31000); await assert.rejects(c.char('CurrentPosition').handleGetRequest());
  c.m.failed = false; c.data.myThings.things.blind1.value = 100; await c.advance(31000);
  assert.equal(await c.char('CurrentPosition').handleGetRequest(), 100); assert.equal(c.writes.length, 1);
});
test('native DIP 1 no-op and DIP 2 repeated endpoint preserve bounded ambiguous-delivery semantics', async t => {
  const c = await platform(t); await c.char('TargetPosition').handleSetRequest(0); await c.advance(1500);
  assert.equal(c.writes.length, 0); await c.char('TargetPosition', 'blind2').handleSetRequest(100); await c.advance(1500);
  assert.equal(c.writes.length, 1); c.m.mode = 'ambiguous';
  await c.char('TargetPosition', 'blind2').handleSetRequest(100); await c.advance(31000);
  assert.equal(c.writes.length, 2); await assert.rejects(c.char('TargetPosition', 'blind2').handleGetRequest());
});


const exclusionInvalid = {
  ...unavailable,
  older: c => {
    c.m.state.lastSuccessAt -= 90001;
  },
  noTimestamp: c => {
    delete c.m.state.lastSuccessAt;
  },
  nanTimestamp: c => {
    c.m.state.lastSuccessAt = NaN;
  },
  infiniteTimestamp: c => {
    c.m.state.lastSuccessAt = Infinity;
  },
  invalidSystem: c => {
    c.m.state.data.aircons = [];
  },
  missingSystem: c => {
    delete c.m.state.data.system;
  },
  missingMid: c => {
    delete c.m.state.data.system.mid;
  },
  invalidMid: c => {
    c.m.state.data.system.mid = 12;
  },
  allRejected: c => {
    c.m.state.data.myThings.things = { broken: null };
  },
};
for (const [name, change] of Object.entries(exclusionInvalid).filter(([name]) => ![
  'invalidEndpoint', 'missingEndpoint', 'garage', 'light', 'missingThing', 'collision',
].includes(name))) {
  test('R1 exclusion is deferred under uncertain evidence: ' + name, async t => {
    const c = managed(t); c.update(); const a = c.get(), services = [...a.services];
    c.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', disabled: true }]; change(c);
    assert.doesNotThrow(c.update); assert.equal(c.get(), a); assert.equal(c.removed.length, 0);
    assert.deepEqual(a.services, services);
    for (const name of ['CurrentPosition', 'TargetPosition', 'PositionState']) {
      await assert.rejects(c.char(name).handleGetRequest());
    }
    await assert.rejects(c.char('TargetPosition').handleSetRequest(100)); assert.equal(c.writes.length, 0);
    c.m.state = snapshot(); c.m.overrides = undefined; c.update();
    assert.equal(c.get(), a); assert.equal(await c.char().handleGetRequest(), 0);
    c.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', disabled: true }]; c.update();
    assert.deepEqual(c.removed, [a]); assert(c.get('blind2')); assert.equal(c.writes.length, 0);
  });
}
for (const mode of ['present', 'absent', 'empty', 'insideBoundary', 'invalidEndpoint']) {
  test('R1 valid explicit exclusion: ' + mode, t => {
    const c = managed(t); c.update(); const a = c.get();
    c.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', disabled: true, invert: true }];
    if (mode === 'absent') {
      delete c.m.state.data.myThings.things.blind1;
    }
    if (mode === 'empty') {
      c.m.state.data.myThings.things = {};
    }
    if (mode === 'insideBoundary') {
      c.m.state.lastSuccessAt -= 89999;
    }
    if (mode === 'invalidEndpoint') {
      c.m.state.data.myThings.things.blind1.value = 50;
    }
    c.update(); assert.deepEqual(c.removed, [a]); assert(c.get('blind2')); assert.equal(c.writes.length, 0);
  });
}


test('R1 actual mixed-service cache remains quarantined in production preparation order', async t => {
  const c = managed(t); c.update(); const a = c.get(), C = c.api.hap.Characteristic;
  const light = a.addService(c.api.hap.Service.Lightbulb, 'Conflicting light');
  light.getCharacteristic(C.Brightness);
  const garage = a.addService(c.api.hap.Service.GarageDoorOpener, 'Conflicting garage');
  a.context.advantageAirThingLight = true; a.context.advantageAirGarage = true; a.context.unrelated = { retained: true };
  const services = [...a.services], context = JSON.stringify(a.context), uuid = a.UUID;
  LightManager.prepareCachedAccessory(c.api, a); GarageDoorManager.prepareCachedAccessory(c.api, a);
  BlindManager.prepareCachedAccessory(c.api, a);
  const doors = new GarageDoorManager(c.api, c.cache, {}, () => c.m.overrides);
  const lights = new LightManager(c.api, c.cache, {}, new Set(), () => {}, () => c.m.overrides);
  for (const excluded of [false, true]) {
    c.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', disabled: excluded }];
    c.update(); doors.update(c.m.state); lights.update(c.m.state);
    assert.equal(c.get(), a); assert.equal(a.UUID, uuid); assert.deepEqual(a.services, services);
    assert.equal(JSON.stringify(a.context), context); assert.equal(c.removed.length, 0);
    for (const [service, fields, writable] of [[a.getService(c.api.hap.Service.WindowCovering),
      ['CurrentPosition', 'TargetPosition', 'PositionState'], [['TargetPosition', 100]]],
    [light, ['On', 'Brightness'], [['On', true], ['Brightness', 50]]],
    [garage, ['CurrentDoorState', 'TargetDoorState', 'ObstructionDetected'], [['TargetDoorState', 0]]]]) {
      for (const field of fields) {
        await assert.rejects(service.getCharacteristic(C[field]).handleGetRequest(), e => e === c.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
      }
      for (const [field, value] of writable) {
        await assert.rejects(service.getCharacteristic(C[field]).handleSetRequest(value), e => e === c.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
      }
    }
  }
  assert.equal(c.writes.length, 0); doors.stop(); lights.stop();
});

test('R1 native explicit rejection faults without retry, rollback or cancelling the other blind', async t => {
  const c = await platform(t); c.m.mode = 'reject'; let release;
  c.m.holdAfterRejection = new Promise(resolve => {
    release = resolve;
  });
  await c.char('TargetPosition').handleSetRequest(100);
  await c.char('TargetPosition', 'blind2').handleSetRequest(0);
  await flush();
  for (const field of ['CurrentPosition', 'TargetPosition', 'PositionState']) {
    await assert.rejects(c.char(field).handleGetRequest());
  }
  release(); await flush(); await c.advance(2000);
  assert.deepEqual(c.writes, [{ blind1: { id: 'blind1', value: 100 } }, { blind2: { id: 'blind2', value: 0 } }]);
  assert.equal(c.data.myThings.things.blind1.value, 0); assert.equal(c.data.myThings.things.blind2.value, 0);
  assert(c.logs.some(x => x.some(v => typeof v === 'string' && v.includes('Blind command failed'))));
  // The unrelated command's valid confirmation snapshot is eligible recovery.
  assert.equal(await c.char('CurrentPosition').handleGetRequest(), 0);
  assert.equal(await c.char('CurrentPosition', 'blind2').handleGetRequest(), 0);
  assert(!c.logs.some(x => x.includes('Controller confirmed:')));
  await c.advance(31000); assert.equal(c.writes.length, 2);
  assert.equal(await c.char('CurrentPosition').handleGetRequest(), 0);
});
