import '../helpers/coordinatorClock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { configureThings } from '../../dist/discovery/configureThings.js';
import { eligibleThing, garageDoorPolicy } from '../../dist/api/thingCommand.js';
import { eligibleThingLight, planThingLight, thingLightPayload } from '../../dist/api/thingLightCommand.js';
import { ControllerCoordinator } from '../../dist/api/controllerCoordinator.js';
import { AdvantageAirClient, AirconCommandRejectedError } from '../../dist/api/advantageAirClient.js';
const identity = id => JSON.stringify(['AdvantageAir', 'mid', 'thing', id]);
const data = (dip = 5, value = 0) => ({ system: { mid: 'mid', hasLights: false }, aircons: {},
  myThings: { things: { a: { id: 'a', name: 'Light', channelDipState: dip, value } } } });
const state = d => ({ data: d, lastSuccessAt: Date.now(), lastAttemptFailed: false });
const policy = overrides => ({ ...garageDoorPolicy(() => overrides), lighting: true });
for (const dip of [4, 5]) {
  for (const value of [0, 1, 35, 100, -1, 101, 1.5, NaN, Infinity, '50', undefined]) {
    test('lighting projection DIP ' + dip + ' value ' + value, () => {
      const d = data(dip, value); d.myThings.things.a.value = value;
      const before = globalThis.structuredClone(d);
      const valid = Number.isInteger(value) && value >= 0 && value <= 100 && (dip === 5 || [0, 100].includes(value));
      const t = configureThings(state(d)).things[0];
      assert.equal(t.operational, valid);
      if (valid) {
        const l = eligibleThingLight(state(d), identity('a'), policy());
        assert.equal(l.on, value > 0); assert.equal(l.brightness, value);
      } else {
        assert.throws(() => eligibleThingLight(state(d), identity('a'), policy()));
      }
      assert.throws(() => eligibleThing(state(d), identity('a'), policy()));
      assert.deepEqual(d, before);
    });
  }
}
test('lighting policy, sparse exclusions, inversion, capability and ambiguity fail closed', () => {
  for (const override of [{ disabled: true }, { invert: true }, { type: 'gate' }, { unknown: true }]) {
    assert.throws(() => eligibleThingLight(state(data()), identity('a'), policy([{ controllerId: 'mid', id: 'a', ...override }])));
  }
  for (const dip of [1, 2, 3, 8, 10, 99]) {
    assert.throws(() => eligibleThingLight(state(data(dip)), identity('a'), policy()));
  }
  assert.throws(() => eligibleThingLight(state(data()), identity('a'), garageDoorPolicy(() => undefined)));
  const d = data(); d.myLights = { lights: { a: { id: 'a', state: 'off', relay: true } } };
  assert.equal(configureThings(state(d)).things[0].status, 'ambiguous-lighting');
  assert.throws(() => eligibleThingLight(state(d), identity('a'), policy()));
  for (const s of [{ ...state(data()), lastAttemptFailed: true }, { ...state(data()), lastSuccessAt: Date.now() - 90000 }]) {
    assert.throws(() => eligibleThingLight(s, identity('a'), policy()));
  }
  assert.throws(() => planThingLight(state(data(4)), identity('a'), 35, 'relay', policy()));
});
test('plural transport has exact keyed payload, numeric one stays one and ack=false rejects', async t => {
  const urls = []; let rejected = false;
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url); return { ok: true, text: async () => JSON.stringify({ ack: !rejected }) };
  });
  const client = new AdvantageAirClient({ ipAddress: '127.0.0.1' });
  await client.requestThingLight('a', 1);
  assert.equal(urls[0].pathname, '/setThings'); assert.equal(urls[0].searchParams.get('json'), '{"a":{"id":"a","value":1}}');
  rejected = true; await assert.rejects(client.requestThingLight('a', 50), AirconCommandRejectedError);
  for (const value of [-1, 101, 1.5, true, '1', NaN]) {
    assert.throws(() => thingLightPayload('a', value));
  }
  for (const id of ['', '../bad', 'a"']) {
    assert.throws(() => thingLightPayload(id, 1));
  }
  assert.equal(urls.length, 2);
});
const flush = async () => {
  for (let i = 0; i < 100; i++) {
    await Promise.resolve();
  }
};
async function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const d = data(options.dip ?? 5, options.value ?? 0), writes = [], warnings = [], events = [];
  const model = { overrides: undefined, hook: undefined, sending: undefined, mode: '', failed: false };
  const client = {
    getSystemData: async () => {
      if (model.failed) {
        throw new Error('offline');
      } return globalThis.structuredClone(d);
    },
    getFreshSystemData: async () => {
      model.hook?.(); return client.getSystemData();
    },
    requestZoneState: async () => assert.fail('Unexpected HVAC write'),
    requestThing: async (id, value) => {
      writes.push(['garage', id, value]); d.myThings.things[id].value = value;
    },
    requestLight: async (id, field, value) => {
      writes.push(['ordinary', id, field, value]); d.myLights.lights[id][field] = field === 'state' ? value ? 'on' : 'off' : value;
    },
    requestThingLight: async (id, value) => {
      writes.push(['lighting', id, value]);
      if (model.mode === 'reject') {
        throw new AirconCommandRejectedError('rejected');
      }
      if (model.mode !== 'never') {
        d.myThings.things[id].value = value;
      }
      if (model.mode === 'ambiguous') {
        throw new Error('lost response');
      }
    },
  };
  const c = new ControllerCoordinator(client, () => {}, m => warnings.push(m), e => events.push(e),
    () => model.sending?.(), undefined, { ...policy(), overrides: () => model.overrides });
  c.start(); await flush(); t.after(() => c.stop());
  const advance = async ms => {
    for (let n = 0; n < ms; n += 100) {
      t.mock.timers.tick(100); await flush();
    }
  };
  const edit = (field, value) => c.requestThingLight(identity('a'), field, value);
  return { c, d, writes, model, warnings, events, advance, edit };
}
for (const [label, edits, expected] of [
  ['on brightness', [['state', true], ['value', 65]], 65],
  ['brightness on', [['value', 65], ['state', true]], 65],
  ['positive off', [['value', 65], ['state', false]], 0],
  ['off positive', [['state', false], ['value', 1]], 1],
  ['on', [['state', true]], 100], ['zero', [['value', 0]], 0],
]) {
  test('coherent unsent target: ' + label, async t => {
    const f = await setup(t);
    for (const [field, value] of edits) {
      f.edit(field, value);
    }
    assert.equal(f.c.readThingLight(identity('a'), 'state'), expected > 0);
    assert.equal(f.c.readThingLight(identity('a'), 'value'), expected);
    await flush(); await f.advance(1500);
    assert.deepEqual(f.writes, expected === 0 ? [] : [['lighting', 'a', expected]]);
  });
}
test('already On preserves confirmed percentage; duplicate targets do not write', async t => {
  const f = await setup(t, { value: 35 }); f.edit('state', true); await flush(); await f.advance(1000);
  assert.deepEqual(f.writes, []); assert.equal(f.c.readThingLight(identity('a'), 'value'), 35);
});
test('dispatched target remains immutable and later target follows confirmation', async t => {
  const f = await setup(t); f.edit('value', 65); await flush(); assert.equal(f.writes.length, 1);
  f.edit('state', false); await f.advance(2500);
  assert.deepEqual(f.writes, [['lighting', 'a', 65], ['lighting', 'a', 0]]);
});
for (const mode of ['ambiguous', 'reject', 'never']) {
  test('bounded reconciliation without resend: ' + mode, async t => {
    const f = await setup(t); f.model.mode = mode; f.edit('value', 1); await flush(); await f.advance(mode === 'never' ? 31000 : 1500);
    assert.equal(f.writes.length, 1);
    assert.equal(f.c.executing, undefined);
    if (mode === 'ambiguous') {
      assert.equal(f.events[0].outcome, 'confirmed');
    } else {
      assert(f.warnings.some(w => w.startsWith('Light command failed'))); assert.throws(() => f.c.readThingLight(identity('a'), 'value'));
    }
  });
}
for (const change of ['capability', 'identity', 'invert', 'collision', 'disabled', 'missing']) {
  for (const phase of ['preflight', 'dispatch', 'confirmation']) {
    test(phase + ' revalidates ' + change, async t => {
      const f = await setup(t);
      const mutate = () => {
        if (change === 'capability') {
          f.d.myThings.things.a.channelDipState = 4;
        }
        if (change === 'identity') {
          f.d.system.mid = 'replacement';
        }
        if (change === 'invert' || change === 'disabled') {
          f.model.overrides = [{ controllerId: 'mid', id: 'a', [change]: true }];
        }
        if (change === 'missing') {
          delete f.d.myThings.things.a;
        }
        if (change === 'collision') {
          f.d.myLights = { lights: { a: { id: 'a', state: 'off', relay: true } } };
        }
      };
      if (phase === 'preflight') {
        f.model.hook = mutate;
      }
      if (phase === 'dispatch') {
        f.model.sending = mutate;
      }
      f.edit('value', 65); await flush();
      if (phase === 'confirmation') {
        mutate();
      }
      await f.advance(1500);
      // Snapshot fields mutated outside the coordinator only become authoritative on a read.
      const expected = phase === 'confirmation' || phase === 'dispatch' && !['invert', 'disabled'].includes(change) ? 1 : 0;
      assert.equal(f.writes.length, expected); assert.equal(f.events.length, 0);
    });
  }
}
test('one queue mixes families, denied cross-capability writes and shutdown', async t => {
  const f = await setup(t);
  f.d.myThings.things.g = { id: 'g', channelDipState: 3, value: 0 };
  f.d.myLights = { lights: { l: { id: 'l', relay: true, state: 'off' } } };
  await f.advance(30100);
  assert.throws(() => f.c.requestThing(identity('a'), true));
  assert.throws(() => f.c.requestThingLight(identity('g'), 'state', true));
  f.edit('value', 1); f.c.requestThing(identity('g'), true);
  f.c.requestLight(JSON.stringify(['AdvantageAir', 'mid', 'light', 'l']), 'state', true);
  await flush(); await f.advance(3500); assert.deepEqual(f.writes.map(w => w[0]), ['lighting', 'garage', 'ordinary']);
  f.c.stop(); assert.equal(f.c.executing, undefined); assert.throws(() => f.edit('state', false));
});


test('On cancels an unsent Off without replacing confirmed positive brightness', async t => {
  const f = await setup(t, { value: 35 }); f.edit('state', false); f.edit('state', true);
  assert.equal(f.c.readThingLight(identity('a'), 'value'), 35);
  await flush(); await f.advance(1500); assert.deepEqual(f.writes, []);
});
test('On after dispatched Off requests full On without synthesising retained brightness', async t => {
  const f = await setup(t, { value: 35 }); f.edit('state', false); await flush();
  f.edit('state', true); await f.advance(2500);
  assert.deepEqual(f.writes, [['lighting', 'a', 0], ['lighting', 'a', 100]]);
});
test('non-finite freshness and partial inventory cannot authorise lighting', () => {
  for (const timestamp of [NaN, Infinity, -Infinity]) {
    assert.throws(() => eligibleThingLight({ ...state(data()), lastSuccessAt: timestamp }, identity('a'), policy()));
  }
  const d = data(); d.myThings.things.bad = { id: 'wrong' };
  assert.throws(() => eligibleThingLight(state(d), identity('a'), policy()));
});

for (const initial of [0, 35]) {
  test('executing target survives superseding queued intents from ' + initial, async t => {
    const f = await setup(t, { value: initial });
    f.model.mode = 'never';
    f.edit('value', initial === 0 ? 65 : 0); await flush();
    assert.equal(f.writes.length, 1);
    if (initial === 35) {
      f.edit('value', 70);
    }
    f.edit('state', false); f.edit('state', true);
    assert.equal(f.c.readThingLight(identity('a'), 'value'), initial === 0 ? 65 : 100);
    f.d.myThings.things.a.value = initial === 0 ? 65 : 0; f.model.mode = '';
    await f.advance(2500);
    assert.deepEqual(f.writes.map(w => w[2]), initial === 0 ? [65] : [0, 100]);
    assert.equal(f.c.executing, undefined);
  });
}
