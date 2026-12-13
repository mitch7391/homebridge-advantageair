import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL, URL } from 'node:url';
import { AdvantageAirPlatform } from '../../dist/platform.js';

const require = createRequire(import.meta.url);
const { HomebridgeAPI } = await import(new URL('./api.js', pathToFileURL(require.resolve('homebridge'))).href);
const controllerId = 'lab-myplace-extras';
const first = 'thingRelay1', second = 'thingRelay2';
const payload = (id, value) => ({ [id]: { id, value } });

async function until(predicate, reason) {
  const deadline = Date.now() + 15000;
  while (!predicate() && Date.now() < deadline) {
    await delay(10);
  }
  assert(predicate(), reason);
}

// Use real HTTP in both the ephemeral suite and the isolated managed-worker test.
export async function exerciseExtrasRelays(t, port) {
  const base = 'http://127.0.0.1:' + port;
  const http = globalThis.fetch;
  const traffic = [], logs = [], added = [], removed = [];
  let active = 0, peak = 0;
  const spy = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.origin !== base) {
      throw new Error('Unexpected destination');
    }
    traffic.push({ method: options?.method ?? 'GET', path: url.pathname, query: url.search });
    peak = Math.max(peak, ++active);
    try {
      return await http(url, options);
    } finally {
      active--;
    }
  });
  const writes = () => traffic.filter(r => r.path !== '/getSystemData');
  const expected = (id, value) => ({ method: 'GET', path: '/setThings',
    query: '?json=' + encodeURIComponent(JSON.stringify(payload(id, value))) });
  const api = new HomebridgeAPI();
  t.mock.method(api, 'registerPlatformAccessories', (_p, _n, list) => added.push(...list));
  t.mock.method(api, 'unregisterPlatformAccessories', (_p, _n, list) => removed.push(...list));
  t.mock.method(api, 'updatePlatformAccessories', () => {});
  const device = { ipAddress: '127.0.0.1', port, debug: true };
  const log = Object.fromEntries(['info', 'warn', 'debug', 'error'].map(k => [k, (...args) => logs.push([k, ...args])]));
  const p = new AdvantageAirPlatform(log, { platform: 'AdvantageAir', devices: [device] }, api);
  const confirmed = () => logs.filter(row => row.includes('Relay controller endpoint:') && row.includes('confirmed'));
  const uuid = (id, family = 'thing') => api.hap.uuid.generate(JSON.stringify(['AdvantageAir', controllerId, family, id]));
  const relay = id => p.accessories.get(uuid(id)).getService(api.hap.Service.Switch).getCharacteristic(api.hap.Characteristic.On);
  const states = () => Promise.all([first, second].map(id => relay(id).handleGetRequest()));
  const raw = async () => {
    const data = await (await http(base + '/getSystemData')).json();
    return [first, second].map(id => data.myThings.things[id].value);
  };
  const existing = [
    ...['relay1', 'relay2', 'dimmer1', 'dimmer2', 'thingLight', 'thingDimmer'].map(id =>
      [id, 'Lightbulb', 'On', !id.startsWith('thing') ? 'light' : 'thing']),
    ...['garage1', 'gate1'].map(id => [id, 'GarageDoorOpener', 'CurrentDoorState']),
    ...['blind1', 'blind2'].map(id => [id, 'WindowCovering', 'CurrentPosition']),
  ];
  const others = () => Promise.all(existing.map(([id, service, field, family]) =>
    p.accessories.get(uuid(id, family)).getService(api.hap.Service[service]).getCharacteristic(api.hap.Characteristic[field]).handleGetRequest()));
  try {
    api.emit('didFinishLaunching');
    await until(() => p.accessories.size === 12, 'automatic twelve-accessory discovery');
    const coordinator = p.controllers[0].poller;
    const original = p.accessories.get(uuid(first));
    assert.equal(added.length, 12);
    assert.equal(new Set(added.map(a => a.UUID)).size, 12);
    const before = await others();
    assert.deepEqual(await states(), [false, true]);
    assert.deepEqual(writes(), []);
    await Promise.all([relay(first).handleSetRequest(true), relay(second).handleSetRequest(false)]);
    await until(() => confirmed().length === 2, 'two confirmed native commands');
    assert.deepEqual(writes(), [expected(first, 100), expected(second, 0)]);
    const indexes = writes().map(write => traffic.indexOf(write));
    assert(traffic.slice(indexes[0] + 1, indexes[1]).some(r => r.path === '/getSystemData'));
    assert.deepEqual(await raw(), [100, 0]);
    assert.deepEqual(await states(), [true, false]);

    device.things = [{ controllerId, id: first, invert: true }];
    await coordinator.poll();
    assert.deepEqual(await states(), [false, false]);
    assert.equal(writes().length, 2);
    await relay(first).handleSetRequest(true);
    await until(() => confirmed().length === 3, 'inverted relay confirmed');
    assert.deepEqual(await raw(), [0, 0]);
    assert.deepEqual(await states(), [true, false]);

    const external = expected(second, 100);
    const response = await http(base + external.path + external.query);
    assert.deepEqual(await response.json(), { ack: true });
    await coordinator.poll();
    assert.equal(relay(second).value, true);
    assert.deepEqual(await states(), [true, true]);
    device.things[0].disabled = true;
    await coordinator.poll();
    assert.deepEqual(removed, [original]);
    assert.equal(p.accessories.size, 11);
    assert.equal(p.accessories.has(uuid(first)), false);
    delete device.things[0].disabled;
    await coordinator.poll();
    assert.equal(p.accessories.size, 12);
    assert.equal(added.length, 13);
    assert.equal(added.at(-1).UUID, original.UUID);
    assert.notEqual(added.at(-1), original);
    assert.deepEqual(await states(), [true, true]);
    assert.deepEqual(await others(), before);
    assert.deepEqual(writes(), [expected(first, 100), expected(second, 0), expected(first, 0)]);
    assert.equal(peak, 1);
    t.diagnostic(JSON.stringify({ port, traffic, peak, confirmed: confirmed(), external, others: before,
      finalRaw: await raw(), finalLogical: await states(), relayUUIDs: [uuid(first), uuid(second)], counts: [12, 11, 12] }));
  } finally {
    api.emit('shutdown');
    spy.mock.restore();
  }
}
