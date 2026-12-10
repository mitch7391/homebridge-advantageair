import '../helpers/coordinatorClock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { acceptBlindTarget, eligibleThingBlind, planThingBlind, thingBlindPayload } from '../../dist/api/thingBlindCommand.js';
import { configureThings } from '../../dist/discovery/configureThings.js';
import { AdvantageAirClient, AirconCommandRejectedError } from '../../dist/api/advantageAirClient.js';
import { ControllerCoordinator } from '../../dist/api/controllerCoordinator.js';
import { eligibleThing, garageDoorPolicy } from '../../dist/api/thingCommand.js';
import { eligibleThingLight } from '../../dist/api/thingLightCommand.js';
const id = (key = 'blind1', mid = 'synthetic') => JSON.stringify(['AdvantageAir', mid, 'thing', key]);
const data = (dip = 1, value = 0) => ({ system: { mid: 'synthetic', hasLights: false }, aircons: {},
  myThings: { things: { blind1: { id: 'blind1', channelDipState: dip, value } } } });
const state = d => ({ data: d, lastAttemptFailed: false, lastSuccessAt: Date.now() });
const policy = overrides => ({ blinds: true, overrides: () => overrides, qualifies: () => false });
for (const dip of [1, 2]) {
  for (const invert of [false, true]) {
    for (const target of [0, 100]) {
      test('DIP ' + dip + ' inversion ' + invert + ' endpoint ' + target, () => {
        const d = data(dip), p = policy([{ controllerId: 'synthetic', id: 'blind1', invert }]);
        const accepted = acceptBlindTarget(state(d), id(), target, p);
        assert.equal(accepted.dip, dip); assert.equal(accepted.raw, invert ? 100 - target : target);
        assert.equal(eligibleThingBlind(state(d), id(), p).logical, invert ? 100 : 0);
        const plan = planThingBlind(state(d), accepted, p);
        d.myThings.things.blind1.value = accepted.raw;
        assert.equal(plan.matches(state(d)), true);
        assert.equal(configureThings(state(d)).things[0].operational, true);
      });
    }
  }
}
for (const value of [true, false, '0', '100', 1, 50, -1, 101, 0.5, NaN, Infinity, undefined, null]) {
  test('invalid endpoint never dispatches: ' + String(value), async t => {
    const calls = []; t.mock.method(globalThis, 'fetch', async (...a) => {
      calls.push(a);
    });
    const client = new AdvantageAirClient({ ipAddress: '192.0.2.1' });
    await assert.rejects(client.requestThingBlind('blind1', value));
    assert.throws(() => acceptBlindTarget(state(data()), id(), value, policy()));
    const d = data(); d.myThings.things.blind1.value = value;
    assert.throws(() => eligibleThingBlind(state(d), id(), policy())); assert.equal(calls.length, 0);
  });
}
for (const dip of [3, 4, 5, 8, 10, '1', '2', undefined]) {
  test('rejects unsupported DIP ' + dip, () => {
    const d = data(); d.myThings.things.blind1.channelDipState = dip;
    assert.throws(() => eligibleThingBlind(state(d), id(), policy()));
  });
}
test('default deny and cross-family isolation preserve production UI qualification', async () => {
  const s = state(data());
  assert.throws(() => eligibleThingBlind(s, id()));
  assert.throws(() => eligibleThing(s, id(), garageDoorPolicy(() => undefined)));
  assert.throws(() => eligibleThingLight(s, id(), { ...policy(), lighting: true }));
  const platform = await readFile(new URL('../../src/platform.ts', import.meta.url), 'utf8');
  assert.match(platform, /lighting: true, blinds: true/);
  assert.match(platform, /new BlindManager/);
  assert.equal(configureThings(s).things[0].operational, true);
});
const invalidStates = {
  stale: s => {
    s.lastSuccessAt -= 90000;
  }, future: s => {
    s.lastSuccessAt += 1;
  },
  missingTime: s => {
    delete s.lastSuccessAt;
  }, nanTime: s => {
    s.lastSuccessAt = NaN;
  },
  failed: s => {
    s.lastAttemptFailed = true;
  }, missing: s => {
    delete s.data.myThings;
  },
  malformed: s => {
    s.data.myThings.things = [];
  }, partial: s => {
    s.data.myThings.things.bad = {};
  },
  duplicate: s => {
    s.data.myThings.things.copy = { ...s.data.myThings.things.blind1 };
  },
  mid: s => {
    s.data.system.mid = 'replacement';
  },
  collision: s => {
    s.data.myLights = { lights: { blind1: { id: 'blind1', state: 'off', relay: true } } };
  },
};
for (const [name, mutate] of Object.entries(invalidStates)) {
  test('invalid snapshot ' + name + ' and fresh recovery', t => {
    t.mock.timers.enable({ apis: ['Date'], now: 1000 });
    const s = state(data()); mutate(s); assert.throws(() => eligibleThingBlind(s, id(), policy()));
    assert.equal(eligibleThingBlind(state(data()), id(), policy()).reported, 0);
  });
}
for (const override of [{ disabled: true }, { type: 'gate' }, { invert: 'true' }, { future: true }]) {
  test('incompatible override ' + JSON.stringify(override), () => {
    const o = [{ controllerId: 'synthetic', id: 'blind1', ...override }], before = JSON.stringify(o);
    assert.throws(() => eligibleThingBlind(state(data()), id(), policy(o))); assert.equal(JSON.stringify(o), before);
  });
}
test('duplicate and malformed overrides are refused', () => {
  const o = { controllerId: 'synthetic', id: 'blind1' };
  for (const overrides of [[o, o], {}, [null]]) {
    assert.throws(() => eligibleThingBlind(state(data()), id(), policy(overrides)));
  }
});
test('exact encoded keyed transport and explicit rejection without fallback', async t => {
  const calls = []; let reject = false;
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(new URL(url)); return new globalThis.Response(JSON.stringify({ ack: !reject }), { status: 200 });
  });
  const client = new AdvantageAirClient({ ipAddress: '192.0.2.1' });
  await client.requestThingBlind('blind_1-x', 100);
  assert.equal(calls[0].pathname, '/setThings');
  assert.equal(calls[0].searchParams.get('json'), '{"blind_1-x":{"id":"blind_1-x","value":100}}');
  assert.match(calls[0].search, /%7B/);
  for (const bad of ['', '../x', 'x&', 'a'.repeat(65), 1]) {
    await assert.rejects(client.requestThingBlind(bad, 0));
  }
  assert.equal(calls.length, 1); reject = true;
  await assert.rejects(client.requestThingBlind('blind1', 0), AirconCommandRejectedError);
  assert.equal(calls.length, 2); assert.equal(thingBlindPayload('blind1', 0), '{"blind1":{"id":"blind1","value":0}}');
});
const flush = async () => {
  for (let n = 0; n < 100; n++) {
    await Promise.resolve();
  }
};
async function setup(t, dip = 1, value = 0) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const d = data(dip, value), writes = [], events = [], warnings = [], snapshots = [], sending = [];
  const m = { overrides: undefined, mode: '', preflight: undefined, sending: undefined, update: undefined, hold: undefined };
  const client = {
    getSystemData: async () => globalThis.structuredClone(d),
    getFreshSystemData: async () => {
      m.preflight?.(); if (m.hold) {
        await m.hold;
      } m.latestRead = globalThis.structuredClone(d); return m.latestRead;
    },
    requestZoneState: async () => assert.fail('unexpected'),
    requestThingBlind: async (key, raw) => {
      writes.push(['blind', key, raw]);
      if (m.mode === 'reject') {
        throw new AirconCommandRejectedError('no');
      }
      if (m.mode !== 'mismatch') {
        d.myThings.things[key].value = raw;
      }
      if (m.mode === 'ambiguous') {
        throw new Error('lost response');
      }
    },
    requestThingLight: async (key, raw) => {
      writes.push(['light', key, raw]); d.myThings.things[key].value = raw;
    },
    requestThing: async (key, raw) => {
      writes.push(['garage', key, raw]); d.myThings.things[key].value = raw;
    },
    requestLight: async (key, field, value) => {
      writes.push(['ordinary', key, value]); d.myLights.lights[key][field] = value ? 'on' : 'off';
    },
    requestThermostatPatch: async (key, patch) => {
      writes.push(['hvac', key]); Object.assign(d.aircons[key].info, patch.info);
    },
  };
  const c = new ControllerCoordinator(client, s => {
    snapshots.push(s); m.update?.(s);
  }, w => warnings.push(w), undefined,
  (name, target) => {
    sending.push([name, target]); m.sending?.();
  }, undefined, { ...policy(), garageDoors: true, lighting: true,
    overrides: () => m.overrides, onBlindConfirmation: e => events.push(e) });
  c.start(); await flush(); t.after(() => c.stop());
  const advance = async ms => {
    for (let n = 0; n < ms; n += 100) {
      t.mock.timers.tick(100); await flush();
    }
  };
  return { c, d, m, writes, events, warnings, snapshots, sending, advance, edit: v => c.requestThingBlind(id(), v) };
}
for (const dip of [1, 2]) {
  test('DIP ' + dip + ' repeated explicit target and pending coalescing', async t => {
    const f = await setup(t, dip); f.edit(0); f.edit(0); await flush(); await f.advance(1500);
    assert.equal(f.writes.length, dip === 1 ? 0 : 1); assert.equal(f.events.length, 1);
    f.edit(0); await flush(); await f.advance(1500); assert.equal(f.writes.length, dip === 1 ? 0 : 2);
  });
}
for (const [dip, initial, mode, confirmed] of [[1, 0, '', true], [1, 0, 'ambiguous', true], [2, 100, '', true],
  [2, 100, 'ambiguous', false], [2, 0, 'ambiguous', true], [1, 0, 'reject', false], [1, 0, 'mismatch', false]]) {
  test('delivery DIP ' + dip + ' from ' + initial + ' mode ' + mode, async t => {
    const f = await setup(t, dip, initial); f.m.mode = mode; f.edit(100); await flush(); await f.advance(31000);
    assert.equal(f.writes.length, 1); assert.equal(f.events.length, confirmed ? 1 : 0);
    if (!confirmed) {
      assert(f.warnings.some(w => w.startsWith('Blind command failed')));
    }
  });
}
for (const phase of ['preflight', 'dispatch', 'confirmation']) {
  for (const change of ['dip', 'invert', 'identity', 'missing']) {
    test(phase + ' retains accepted ' + change, async t => {
      const f = await setup(t);
      const mutate = (snapshot = f.d) => {
        if (change === 'dip') {
          snapshot.myThings.things.blind1.channelDipState = 2;
        }
        if (change === 'invert') {
          f.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', invert: true }];
        }
        if (change === 'identity') {
          snapshot.system.mid = 'replacement';
        }
        if (change === 'missing') {
          delete snapshot.myThings.things.blind1;
        }
      };
      if (phase === 'preflight') {
        f.m.preflight = mutate;
      }
      if (phase === 'dispatch') {
        f.m.sending = () => mutate(f.m.latestRead);
      }
      f.edit(100); await flush();
      if (phase === 'confirmation') {
        mutate();
      }
      await f.advance(1500);
      // Mutate the actual returned preflight snapshot to exercise the final dispatch guard.
      assert.equal(f.writes.length, phase === 'confirmation' ? 1 : 0);
      assert.equal(f.events.length, 0);
      if (phase === 'confirmation') {
        assert.deepEqual(f.snapshots.at(-1).data, f.d);
        assert(f.snapshots.some(s => JSON.stringify(s.data) === JSON.stringify(f.d)));
        assert.throws(() => f.c.readThingBlind(id(), true));
      }
    });
  }
}
test('opposing unsent intents supersede, dispatched intent remains immutable', async t => {
  const f = await setup(t); f.edit(100); f.edit(0); await flush(); await f.advance(1500); assert.equal(f.writes.length, 0);
  f.edit(100); await flush(); f.edit(0); await f.advance(2500);
  assert.deepEqual(f.writes.map(w => w[2]), [100, 0]);
});
test('publication cancellation prevents a late confirmation', async t => {
  const f = await setup(t); f.edit(100); await flush(); f.m.update = () => f.c.stop(); await f.advance(1500);
  assert.equal(f.events.length, 0); assert.throws(() => f.edit(0));
});
test('local refusal preserves unrelated queued work; unresolved delivery cancels it', async t => {
  const f = await setup(t); f.d.myThings.things.other = { id: 'other', channelDipState: 1, value: 0 }; await f.advance(30100);
  f.m.sending = () => {
    f.m.overrides = [{ controllerId: 'synthetic', id: 'blind1', disabled: true }];
  };
  f.edit(100); f.c.requestThingBlind(id('other'), 100); await flush(); await f.advance(1500);
  assert.deepEqual(f.writes.map(w => w[1]), ['other']);
  f.m.sending = undefined; f.m.overrides = undefined; f.m.mode = 'mismatch';
  f.edit(100); f.c.requestThingBlind(id('other'), 0); await flush(); await f.advance(31000);
  assert.deepEqual(f.writes.map(w => w[1]), ['other', 'blind1']); assert(f.warnings.some(w => w.includes('Cancelled')));
});
test('capacity, queue expiry and shutdown retain existing bounds', async t => {
  const f = await setup(t); for (let n = 0; n < 65; n++) {
    f.d.myThings.things['b' + n] = { id: 'b' + n, channelDipState: 1, value: 0 };
  }
  await f.advance(30100);
  for (let n = 0; n < 64; n++) {
    f.c.requestThingBlind(id('b' + n), 100);
  }
  assert.throws(() => f.c.requestThingBlind(id('b64'), 100));
  t.mock.timers.tick(60001); await flush(); assert.equal(f.writes.length, 0); assert(f.warnings.some(w => w.includes('expired')));
  f.c.stop(); assert.throws(() => f.edit(100));
});
test('single queue schedules blinds, lighting, garage, ordinary light and HVAC', async t => {
  const f = await setup(t); f.d.myThings.things.l = { id: 'l', channelDipState: 5, value: 0 };
  f.d.myThings.things.g = { id: 'g', channelDipState: 3, value: 0 };
  f.d.myLights = { lights: { o: { id: 'o', relay: true, state: 'off' } } };
  f.d.aircons.ac1 = { info: { uid: 'unit1', name: 'Synthetic', state: 'off', mode: 'cool', setTemp: 24, fan: 'low', myZone: 0 }, zones: {} };
  await f.advance(30100); f.edit(100); f.c.requestThingLight(id('l'), 'value', 1); f.c.requestThing(id('g'), true);
  f.c.requestLight(JSON.stringify(['AdvantageAir', 'synthetic', 'light', 'o']), 'state', true);
  f.c.requestThermostatMode(JSON.stringify(['AdvantageAir', 'synthetic', 'unit1', 'aircon']), 'cool');
  await flush(); await f.advance(6000); assert.deepEqual(f.writes.map(w => w[0]), ['blind', 'light', 'garage', 'ordinary', 'hvac']);
});

for (const mode of ['shutdown', 'deadline']) {
  test('pending preflight ' + mode + ' never dispatches late', async t => {
    const f = await setup(t); let release;
    f.m.hold = new Promise(resolve => {
      release = resolve;
    });
    f.edit(100); await flush();
    if (mode === 'shutdown') {
      f.c.stop();
    } else {
      await f.advance(10100);
    }
    release(); await flush(); await f.advance(1000);
    assert.equal(f.writes.length, 0); assert.equal(f.events.length, 0);
  });
}
test('in-flight shutdown cannot publish a late endpoint confirmation', async t => {
  const f = await setup(t, 2); f.edit(100); await flush(); assert.equal(f.writes.length, 1);
  f.c.stop(); await f.advance(31000); assert.equal(f.events.length, 0); assert.throws(() => f.edit(0));
});
test('pending desired endpoint remains separate from the controller observation', async t => {
  const f = await setup(t); f.m.mode = 'mismatch'; f.edit(100); await flush();
  assert.equal(f.c.readThingBlind(id()), 0); assert.equal(f.c.readThingBlind(id(), true), 100);
  await f.advance(30100); assert.throws(() => f.c.readThingBlind(id(), true));
  f.m.mode = ''; await f.advance(30100); assert.equal(f.c.readThingBlind(id()), 0);
});
test('coordinator without explicit blind policy refuses with zero writes', async t => {
  let writes = 0;
  const c = new ControllerCoordinator({ getSystemData: async () => data(), getFreshSystemData: async () => data(),
    requestZoneState: async () => {}, requestThingBlind: async () => {
      writes++;
    } }, () => {}, () => {});
  t.after(() => c.stop()); c.start(); await flush();
  assert.throws(() => c.requestThingBlind(id(), 100)); assert.equal(writes, 0);
});
test('DIP 2 ambiguous repeated endpoint publishes reads but cancels queued work without confirmation', async t => {
  const f = await setup(t, 2, 100); f.d.myThings.things.other = { id: 'other', channelDipState: 1, value: 0 };
  await f.advance(30100); const before = f.snapshots.length; f.m.mode = 'ambiguous';
  f.edit(100); f.c.requestThingBlind(id('other'), 100); await flush(); await f.advance(30100);
  assert.deepEqual(f.writes.map(w => w[1]), ['blind1']); assert.equal(f.events.length, 0);
  assert(f.snapshots.length > before); assert.equal(f.snapshots.at(-1).data.myThings.things.blind1.value, 100);
  assert(f.warnings.some(w => w.includes('Cancelled')));
});


test('each blind planner evaluation invokes the override provider exactly once', () => {
  const s = state(data()); let calls = 0;
  const p = { ...policy(), overrides: () => {
    calls++; return undefined;
  } };
  const accepted = acceptBlindTarget(s, id(), 100, p); assert.equal(calls, 1);
  calls = 0; const plan = planThingBlind(s, accepted, p); assert.equal(calls, 1);
  calls = 0; assert.equal(plan.matches(s), false); assert.equal(calls, 1);
  s.data.myThings.things.blind1.value = 100;
  calls = 0; assert.equal(plan.matches(s), true); assert.equal(calls, 1);
  s.data.myThings.things.blind1.channelDipState = 2;
  calls = 0; assert.throws(() => plan.matches(s)); assert.equal(calls, 1);
});

test('pending target read performs one fresh configuration evaluation', async t => {
  const f = await setup(t); f.edit(100); let calls = 0;
  Object.defineProperty(f.m, 'overrides', { get: () => {
    calls++; return undefined;
  } });
  assert.equal(f.c.readThingBlind(id(), true), 100); assert.equal(calls, 1);
});

test('blind command logging uses validated names and identity fallback without addressing by name', async t => {
  const f = await setup(t); f.d.myThings.things.blind1.name = 'Study Blind';
  f.d.myThings.things.other = { id: 'other', channelDipState: 1, value: 0 };
  await f.advance(30100); f.edit(100); f.c.requestThingBlind(id('other'), 100); await flush(); await f.advance(3000);
  assert.deepEqual(f.sending, [['Study Blind', 'controller endpoint 100'], ['Thing other', 'controller endpoint 100']]);
  assert.deepEqual(f.writes.map(w => w[1]), ['blind1', 'other']);
});

for (const change of ['dip', 'missing', 'identity']) {
  test('confirmation publishes changed ' + change + ' before the matcher faults', async t => {
    const f = await setup(t); f.edit(100); await flush(); let observed;
    if (change === 'dip') {
      f.d.myThings.things.blind1.channelDipState = 2;
    }
    if (change === 'missing') {
      delete f.d.myThings.things.blind1;
    }
    if (change === 'identity') {
      f.d.system.mid = 'replacement';
    }
    f.m.update = s => {
      if (!observed && JSON.stringify(s.data) === JSON.stringify(f.d)) {
        let pending;
        try {
          pending = { value: f.c.readThingBlind(id(), true) };
        } catch (error) {
          pending = { error: { name: error.constructor.name, message: error.message } };
        }
        observed = { data: globalThis.structuredClone(s.data), events: f.events.length, warnings: f.warnings.length, pending };
      }
    };
    await f.advance(1500);
    assert(observed); assert.equal(observed.events, 0); assert.equal(observed.warnings, 0);
    assert.deepEqual(observed.data, f.d); assert.equal(observed.pending.error?.name, 'ThingCommandError');
    assert.equal(f.events.length, 0); assert(f.warnings.some(w => w.startsWith('Blind command failed')));
    assert.equal(f.writes.length, 1);
  });
}
