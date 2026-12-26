import '../helpers/coordinatorClock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { URL } from 'node:url';
import { AdvantageAirClient, AirconCommandRejectedError, TransientControllerReadError } from '../../dist/api/advantageAirClient.js';
import { ControllerBusyError } from '../../dist/api/systemData.js';
import { ControllerCoordinator } from '../../dist/api/controllerCoordinator.js';
import { eligibleThingFan, thingFanPayload } from '../../dist/api/thingFanCommand.js';

const id = (key = 'fan1', mid = 'lab') => JSON.stringify(['AdvantageAir', mid, 'thing', key]);
const data = () => ({ system: { mid: 'lab', hasLights: false }, aircons: {}, myThings: { things: {
  fan1: { id: 'fan1', channelDipState: 9, value: 0 }, relay1: { id: 'relay1', channelDipState: 8, value: 0 },
} } });
const policy = { qualifiesFan: k => k === id(), qualifies: k => k === id('relay1'), relays: true,
  overrides: () => [{ controllerId: 'lab', id: 'fan1', disabled: true, invert: true }] };

test('dedicated fan planner denies invalid observations, stale authority and malformed payloads', () => {
  const d = data(), s = { lastAttemptFailed: false, data: d, lastSuccessAt: Date.now() };
  assert.equal(eligibleThingFan(s, id(), policy).physicalState, 'unknown');
  assert.throws(() => eligibleThingFan(s, id()));
  assert.throws(() => eligibleThingFan(s, id('fan1', 'other'), { ...policy, qualifiesFan: () => true }));
  assert.throws(() => eligibleThingFan(s, id(), policy, s.lastSuccessAt + 90000));
  assert.throws(() => eligibleThingFan({ ...s, lastAttemptFailed: true }, id(), policy));
  for (const v of ['0', '100', true, false, 1, 99, 101, -1, undefined, {}, null]) {
    d.myThings.things.fan1.value = v;
    assert.throws(() => eligibleThingFan(s, id(), policy));
    assert.throws(() => thingFanPayload('fan1', v));
  }
});

test('exact fan HTTP GET keyed payload and negative acknowledgements never fall back', async t => {
  const calls = []; let response = { ack: true };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: new URL(url), method: options?.method ?? 'GET' });
    return new globalThis.Response(JSON.stringify(response), { status: 200 });
  });
  const client = new AdvantageAirClient({ ipAddress: '192.0.2.1' });
  for (const value of [0, 100]) {
    await client.requestThingFan('fan_1-x', value);
    const call = calls.at(-1); assert.equal(call.method, 'GET'); assert.equal(call.url.pathname, '/setThings');
    assert.equal(call.url.searchParams.get('json'), JSON.stringify({ 'fan_1-x': { id: 'fan_1-x', value } }));
    assert.deepEqual([...call.url.searchParams.keys()], ['json']); assert.match(call.url.search, /%7B%22/);
  }
  for (const bad of ['', '../x', 'x&', 'x y', 'x"', 'a'.repeat(65), 1, null]) {
    await assert.rejects(client.requestThingFan(bad, 0));
  }
  assert.equal(calls.length, 2);
  for (response of [false, { ack: false }]) {
    await assert.rejects(client.requestThingFan('fan1', 100), AirconCommandRejectedError);
  }
  assert.equal(calls.length, 4); assert(calls.every(c => c.url.pathname === '/setThings'));
});

const flush = async () => {
  for (let n = 0; n < 100; n++) {
    await Promise.resolve();
  }
};
async function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const d = data(), writes = [], events = [], errors = [];
  const m = { mode: '', errors: [], owned: true };
  const observe = () => globalThis.structuredClone(d);
  const c = new ControllerCoordinator({
    getSystemData: async () => observe(),
    getFreshSystemData: async () => {
      if (m.errors.length) {
        throw m.errors.shift();
      }
      return observe();
    },
    requestThingFan: async (key, raw) => {
      writes.push([key, raw]);
      if (m.mode === 'reject') {
        throw new AirconCommandRejectedError('rejected');
      }
      if (!['lost', 'mismatch'].includes(m.mode)) {
        d.myThings.things[key].value = raw;
      }
      if (['lost', 'applied'].includes(m.mode)) {
        throw new Error('lost acknowledgement');
      }
    },
    requestThingRelay: async (key, raw) => {
      writes.push([key, raw]);
      d.myThings.things[key].value = raw;
    },
    requestThing: async () => assert.fail('singular fallback'),
  }, () => {}, e => errors.push(e), undefined, undefined, undefined,
  { ...policy, qualifiesFan: k => m.owned && policy.qualifiesFan(k), onFanConfirmation: e => events.push(e) });
  c.start(); t.after(() => c.stop()); await flush();
  const advance = async ms => {
    await flush();
    for (let n = 0; n < ms; n += 100) {
      t.mock.timers.tick(100); await flush();
    }
  };
  return { d, c, m, events, errors, writes, advance, edit: on => c.requestThingFan(id(), on) };
}

for (const mode of ['reject', 'applied', 'lost', 'mismatch']) {
  test('dedicated fan and relay share queue with bounded delivery: ' + mode, async t => {
    const f = await setup(t); f.m.mode = mode;
    f.edit(true); f.c.requestThingRelay(id('relay1'), true);
    await f.advance(32000);
    const unresolved = mode === 'lost' || mode === 'mismatch';
    assert.deepEqual(f.writes, unresolved ? [['fan1', 100]] : [['fan1', 100], ['relay1', 100]]);
    assert.equal(f.events.length, mode === 'applied' ? 1 : 0);
    assert.equal(f.errors.some(e => e.includes('Cancelled')), unresolved);
    if (unresolved) {
      assert.throws(() => f.c.readThingFan(id(), true));
      await f.advance(31000);
      assert.equal(f.c.readThingFan(id()), false);
      assert.equal(f.writes.length, 1);
    }
    t.diagnostic(JSON.stringify({ mode, writes: f.writes, events: f.events, errors: f.errors }));
  });
}

test('fresh fan no-op, busy preflight, delayed matching feedback and transient confirmation', async t => {
  const f = await setup(t);
  f.d.myThings.things.fan1.value = 100;
  f.edit(true); await f.advance(100);
  assert.equal(f.events[0].outcome, 'unchanged'); assert.deepEqual(f.writes, []);
  f.m.mode = 'mismatch'; f.m.errors.push(new ControllerBusyError('busy'));
  f.edit(false); f.edit(false); await f.advance(1100);
  f.m.errors.push(new ControllerBusyError('busy'), new TransientControllerReadError('lost read'));
  await f.advance(4300);
  assert.equal(f.events.length, 1);
  assert.equal(f.c.readThingFan(id(), true), false);
  assert.equal(f.c.readThingFan(id()), true);
  f.d.myThings.things.fan1.value = 0; await f.advance(1200);
  assert.equal(f.events[1].outcome, 'confirmed');
  assert.deepEqual(f.writes, [['fan1', 0]]);
});

for (const change of ['owner', 'capability', 'controller', 'collision', 'partial']) {
  test('fan preflight rejects changed ' + change, async t => {
    const f = await setup(t);
    assert.throws(() => f.edit(1));
    assert.throws(() => f.c.requestThingRelay(id(), true));
    assert.throws(() => f.c.requestThing(id(), true));
    f.edit(true);
    if (change === 'owner') {
      f.m.owned = false;
    } else if (change === 'capability') {
      f.d.myThings.things.fan1.channelDipState = 8;
    } else if (change === 'controller') {
      f.d.system.mid = 'other';
    } else if (change === 'partial') {
      f.d.myThings.things.bad = {};
    } else {
      f.d.system.hasLights = true;
    }
    await f.advance(1500);
    assert.deepEqual(f.writes, []); assert.equal(f.events.length, 0); assert(f.errors.length);
  });
}
