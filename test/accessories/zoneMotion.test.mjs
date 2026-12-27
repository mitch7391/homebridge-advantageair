import '../helpers/coordinatorClock.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { URL, pathToFileURL } from 'node:url';
import { discoverZoneMotion } from '../../dist/discovery/discoverZoneMotion.js';
import { ZoneMotionManager } from '../../dist/accessories/zoneMotionManager.js';
import { registrations, motionOwner } from '../../dist/accessories/registration.js';

const entry = pathToFileURL(createRequire(import.meta.url).resolve('homebridge'));
const { HomebridgeAPI } = await import(new URL('./api.js', entry).href);
const fixture = (mid = 'lab', count = 2) => ({
  system: { mid, noOfAircons: 1 },
  aircons: { ac1: { info: { uid: 'unit', noOfZones: count }, zones: Object.fromEntries(
    Array.from({ length: count }, (_, i) => ['z0' + (i + 1), {
      name: 'Motion ' + i, number: i + 1, type: i % 2, state: 'open', motionConfig: 2, motion: 20,
    }]),
  ) } },
});

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const api = new HomebridgeAPI();
  const cache = new Map();
  const manager = new ZoneMotionManager(api, cache);
  const data = fixture();
  const refresh = () => manager.update(discoverZoneMotion(data), Date.now());
  refresh();
  const [one, two] = manager.handlers.values();
  t.after(() => manager.stop());
  return { api, cache, manager, data, refresh, one, two };
}

test('one earliest deadline, delayed read boundary, obsolete callback, renewal and shutdown', t => {
  const { manager, one, two, refresh } = setup(t);
  const trace = [];
  const changes = [];
  one.field.on('change', event => changes.push(event.newValue));
  const sample = () => {
    let result;
    try {
      result = one.read();
    } catch (error) {
      result = error.hapStatus;
    }
    trace.push([Date.now(), one.expires, result]);
    return result;
  };
  assert.equal(sample(), true);
  const timers = t.mock.method(globalThis, 'setTimeout');
  refresh();
  assert.equal(timers.mock.callCount(), 1);
  const stale = timers.mock.calls[0].arguments[0];
  t.mock.timers.tick(14999);
  assert.equal(sample(), true);
  refresh();
  stale();
  assert.equal(sample(), true);
  assert.deepEqual(changes, []);
  t.mock.timers.tick(15000);
  assert.equal(sample(), -70402);
  assert.equal(two.expires, Infinity);
  refresh();
  assert.equal(sample(), true);
  two.observe(false, Date.now() - 5000);
  manager.schedule();
  assert.equal(timers.mock.calls.at(-1).arguments[1], 10000);
  t.mock.timers.tick(10000);
  assert.equal(two.expires, Infinity);
  assert.equal(sample(), true);
  const delayed = t.mock.method(globalThis.performance, 'now', () => Date.now() + 5000);
  assert.equal(sample(), -70402);
  delayed.mock.restore();
  const late = timers.mock.calls.at(-1).arguments[0];
  manager.stop();
  const count = timers.mock.callCount();
  late();
  assert.equal(timers.mock.callCount(), count);
  assert.equal(sample(), -70402);
  globalThis.console.log('deadline-evidence', JSON.stringify(trace));
});

test('invalid, absent, failed, recovered, renamed and authoritatively removed zones', t => {
  const { data, api, refresh, one, two, manager, cache } = setup(t);
  const z = data.aircons.ac1.zones;
  const saved = z.z01;
  const uuid = one.accessory.UUID;
  assert.equal(motionOwner(api, one.accessory), 'lab');
  assert.equal(cache.size, 2);
  for (const motion of [0, undefined, '20', 23]) {
    saved.motion = motion;
    refresh();
    assert.throws(() => one.read());
  }
  delete z.z01;
  refresh();
  assert.ok(cache.has(uuid));
  z.z01 = { ...saved, motion: 22, name: 'Changed' };
  refresh();
  assert.equal(one.read(), false);
  assert.equal(one.accessory.displayName, 'Changed Motion');
  manager.update();
  assert.throws(() => one.read());
  refresh();
  z.z01.motionConfig = 1;
  refresh();
  assert.equal(cache.has(uuid), false);
  assert.equal(two.read(), true);
  z.z01.motionConfig = 3;
  refresh();
  assert.ok(cache.has(uuid));
  assert.throws(() => one.read());
  assert.notEqual(cache.get(uuid), one.accessory);
});

test('trusted restart without replay, duplicate claims, corrupt ownership and extra services', t => {
  const { api, one, two, manager } = setup(t);
  manager.stop();
  const cache = new Map();
  const registry = registrations(cache);
  const a = one.accessory;
  ZoneMotionManager.prepareCachedAccessory(api, a);
  assert.throws(() => one.field.getHandler());
  assert.ok(registry.restore(api, a));
  const restored = new ZoneMotionManager(api, cache);
  t.after(() => restored.stop());
  assert.ok(restored.update({ mid: 'lab', zones: new Map(), complete: false }, Date.now()));
  assert.throws(() => one.field.getHandler());
  restored.update(discoverZoneMotion(fixture()), Date.now());
  assert.equal(one.field.getHandler(), true);
  assert.equal(registry.restore(api, new api.platformAccessory('Conflict', a.UUID)), false);
  assert.throws(() => one.field.getHandler());
  two.accessory.context.advantageAirRelay = true;
  assert.equal(registrations(new Map()).restore(api, two.accessory), false);
  delete two.accessory.context.advantageAirRelay;
  two.accessory.addService(api.hap.Service.Switch);
  assert.equal(registrations(new Map()).restore(api, two.accessory), false);
});
