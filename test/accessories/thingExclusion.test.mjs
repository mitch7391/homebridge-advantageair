import '../helpers/coordinatorClock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, URL } from 'node:url';
import { GarageDoorManager } from '../../dist/accessories/garageDoorManager.js';
import { LightManager } from '../../dist/accessories/lightManager.js';
import { BlindManager } from '../../dist/accessories/blindManager.js';
import { RelayManager } from '../../dist/accessories/relayManager.js';
import { AdvantageAirPlatform } from '../../dist/platform.js';
const require = createRequire(import.meta.url);
const { HomebridgeAPI } = await import(new URL('./api.js', pathToFileURL(require.resolve('homebridge'))).href);
const identity = JSON.stringify(['AdvantageAir', 'synthetic', 'thing', 'output']);
const fresh = dip => ({ lastSuccessAt: Date.now(), lastAttemptFailed: false, data: {
  system: { mid: 'synthetic', hasLights: false }, aircons: {},
  myThings: { things: { output: { id: 'output', channelDipState: dip, value: 0 } } },
} });
function setup(t, dip) {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  const api = new HomebridgeAPI(), cache = new Map(), removed = [], registered = [], writes = [];
  t.mock.method(api, 'registerPlatformAccessories', (_p, _n, a) => registered.push(...a));
  t.mock.method(api, 'unregisterPlatformAccessories', (_p, _n, a) => removed.push(...a));
  t.mock.method(api, 'updatePlatformAccessories', () => {});
  const m = { state: fresh(dip), overrides: undefined };
  const coordinator = { readThing: () => false, requestThing: (...a) => writes.push(a),
    readThingLight: (_id, field) => field === 'value' ? 0 : false, requestThingLight: (...a) => writes.push(a),
    readThingBlind: () => 0, requestThingBlind: (...a) => writes.push(a),
    readThingRelay: () => false, requestThingRelay: (...a) => writes.push(a) };
  const garage = new GarageDoorManager(api, cache, coordinator, () => m.overrides);
  const light = new LightManager(api, cache, coordinator, new Set(), () => {}, () => m.overrides);
  const blind = new BlindManager(api, cache, coordinator, () => m.overrides);
  const relay = new RelayManager(api, cache, coordinator, () => m.overrides);
  const update = () => {
    relay.update(m.state); blind.update(m.state); garage.update(m.state); light.update(m.state);
  };
  update(); assert.equal(registered.length, 1);
  const a = registered[0], services = [...a.services];
  const service = dip === 8 ? 'Switch' : [1, 2].includes(dip) ? 'WindowCovering'
    : [3, 10].includes(dip) ? 'GarageDoorOpener' : 'Lightbulb';
  const field = [1, 2].includes(dip) ? 'TargetPosition' : [3, 10].includes(dip) ? 'TargetDoorState' : 'On';
  const char = a.getService(api.hap.Service[service]).getCharacteristic(api.hap.Characteristic[field]);
  const write = () => char.setHandler([1, 2].includes(dip) ? 100 : [3, 10].includes(dip) ? 0 : true);
  const disable = () => {
    m.overrides = [{ controllerId: 'synthetic', id: 'output', disabled: true }];
  };
  const retained = (registrations = 1) => {
    assert.equal(cache.get(a.UUID), a); assert.deepEqual(a.services, services);
    assert.equal(registered.length, registrations); assert.equal(removed.length, 0);
    assert.throws(write); assert.equal(writes.length, 0);
  };
  t.after(() => {
    relay.stop(); blind.stop(); garage.stop(); light.stop();
  });
  return { api, cache, m, a, services, char, write, writes, removed, registered, update, disable, retained };
}
const uncertain = {
  failed: f => {
    f.m.state.lastAttemptFailed = true;
  },
  noData: f => {
    delete f.m.state.data;
  },
  noSystem: f => {
    delete f.m.state.data.system;
  },
  invalidSystem: f => {
    f.m.state.data.system = null;
  },
  noTimestamp: f => {
    delete f.m.state.lastSuccessAt;
  },
  stringTimestamp: f => {
    f.m.state.lastSuccessAt = '100000';
  },
  nanTimestamp: f => {
    f.m.state.lastSuccessAt = NaN;
  },
  infiniteTimestamp: f => {
    f.m.state.lastSuccessAt = Infinity;
  },
  future: f => {
    f.m.state.lastSuccessAt++;
  },
  boundary: f => {
    f.m.state.lastSuccessAt -= 90000;
  },
  older: f => {
    f.m.state.lastSuccessAt -= 90001;
  },
  partial: f => {
    f.m.state.data.myThings.things.bad = {};
  },
  malformed: f => {
    f.m.state.data.myThings.things = [];
  },
  rejected: f => {
    f.m.state.data.myThings.things.bad = { id: 'wrong', channelDipState: 3, value: 0 };
  },
  duplicate: f => {
    f.m.state.data.myThings.things.copy = { ...f.m.state.data.myThings.things.output };
  },
  missingInventory: f => {
    delete f.m.state.data.myThings;
  },
  missingMid: f => {
    delete f.m.state.data.system.mid;
  },
  replacementMid: f => {
    f.m.state.data.system.mid = 'replacement';
  },
  incompatibleCapability: f => {
    f.m.state.data.myThings.things.output.channelDipState = f.a.context.advantageAirRelay ? 1 : 8;
  },
  blindMarker: f => {
    f.a.context[f.a.context.advantageAirBlind ? 'advantageAirRelay' : 'advantageAirBlind'] = true;
  },
  conflictingService: f => {
    f.a.addService(f.a.context.advantageAirBlind ? f.api.hap.Service.Switch : f.api.hap.Service.WindowCovering);
    f.services.push(f.a.services.at(-1));
  },
  duplicateOverride: f => {
    f.m.overrides.push({ ...f.m.overrides[0] });
  },
  malformedOverride: f => {
    f.m.overrides[0].disabled = 'true';
  },
};
for (const dip of [3, 10, 4, 5, 1, 2, 8]) {
  for (const [name, mutate] of Object.entries(uncertain)) {
    test('DIP ' + dip + ' independent exclusion predicate: ' + name, t => {
      const f = setup(t, dip); f.disable(); mutate(f); f.update(); f.retained(name === 'replacementMid' ? 2 : 1);
      if (name === 'replacementMid') {
        assert.equal(f.registered[1].UUID, f.api.hap.uuid.generate(JSON.stringify(['AdvantageAir', 'replacement', 'thing', 'output'])));
        assert.notEqual(f.registered[1].UUID, f.a.UUID);
      }
    });
  }
  test('DIP ' + dip + ' original stale partial DIP8 transition retains ownership', t => {
    const f = setup(t, dip); f.disable(); uncertain.older(f); uncertain.partial(f); uncertain.incompatibleCapability(f);
    f.update(); f.retained();
  });
  for (const absent of [false, true]) {
    test('DIP ' + dip + ' authoritative exclusion with ' + (absent ? 'empty inventory' : 'present invalid endpoint'), t => {
      const f = setup(t, dip); f.disable(); f.m.state.lastSuccessAt -= 89999;
      if (absent) {
        f.m.state.data.myThings.things = {};
      } else {
        f.m.state.data.myThings.things.output.value = 50;
      }
      f.update(); assert.equal(f.removed.length, 1); assert.equal(f.removed[0], f.a); assert.equal(f.cache.size, 0);
      assert.throws(f.write); assert.equal(f.writes.length, 0);
      f.m.overrides = undefined; f.m.state = fresh(dip); f.update(); f.update();
      assert.equal(f.registered.length, 2); assert.equal(f.registered[1].UUID, f.a.UUID);
      assert.throws(f.write, 'old callback cannot revive after the same UUID is registered again');
    });
  }
  test('DIP ' + dip + ' continuously saved exclusion reconciles only on authoritative recovery', t => {
    const f = setup(t, dip); f.disable(); const saved = f.m.overrides;
    for (const mutate of [uncertain.failed, uncertain.boundary, uncertain.partial, uncertain.missingInventory]) {
      f.m.state = fresh(dip); mutate(f); f.update(); f.retained(); assert.equal(f.m.overrides, saved);
    }
    f.m.state = fresh(dip); f.update(); f.update();
    assert.equal(f.removed.length, 1); assert.equal(f.registered.length, 1); assert.equal(f.cache.size, 0);
    assert.equal(f.m.overrides, saved); assert.throws(f.write); assert.equal(f.writes.length, 0);
  });
  for (const next of [1, 2, 3, 4, 5, 8, 10, 9, '8']) {
    if (([3, 10].includes(dip) && [3, 10].includes(next)) || ([1, 2].includes(dip) && [1, 2].includes(next)) || dip === next) {
      continue;
    }
    test('DIP ' + dip + ' fresh complete incompatible capability ' + next + ' cannot release UUID', t => {
      const f = setup(t, dip); f.disable(); f.m.state.data.myThings.things.output.channelDipState = next;
      f.update(); f.retained();
    });
  }
  test('DIP ' + dip + ' individual absence alone does not purge; valid exclusion can remove absent identity', t => {
    const f = setup(t, dip); f.m.state.data.myThings.things = {}; f.update(); f.retained();
    f.disable(); f.update(); assert.equal(f.removed.length, 1); assert.equal(f.cache.size, 0);
  });
}
test('platform controller ownership stops a duplicate controller before exclusion updates', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
  const api = new HomebridgeAPI(), removed = [], errors = [];
  t.mock.method(api, 'unregisterPlatformAccessories', (_p, _n, a) => removed.push(...a));
  t.mock.method(globalThis, 'fetch', async () => new globalThis.Response(JSON.stringify(fresh(3).data)));
  const log = { info: () => {}, warn: () => {}, debug: () => {}, error: (...a) => errors.push(a.join(' ')) };
  const p = new AdvantageAirPlatform(log, { platform: 'AdvantageAir', devices: [
    { ipAddress: '192.0.2.1' },
    { ipAddress: '192.0.2.2', things: [{ controllerId: 'synthetic', id: 'output', disabled: true }] },
  ] }, api);
  t.after(() => api.emit('shutdown')); api.emit('didFinishLaunching');
  for (let i = 0; i < 200; i++) {
    await Promise.resolve();
  }
  assert(p.accessories.has(api.hap.uuid.generate(identity))); assert.equal(removed.length, 0);
  assert(errors.some(e => e.includes('Duplicate controller identity')));
});
