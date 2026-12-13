import '../helpers/coordinatorClock.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { acceptRelayTarget, eligibleThingRelay, planThingRelay, thingRelayPayload } from '../../dist/api/thingRelayCommand.js';
import { eligibleThing, garageDoorPolicy, ThingCommandError } from '../../dist/api/thingCommand.js';
import { eligibleThingBlind } from '../../dist/api/thingBlindCommand.js';
import { eligibleThingLight } from '../../dist/api/thingLightCommand.js';
import { configureThings } from '../../dist/discovery/configureThings.js';
import { AdvantageAirClient, AirconCommandRejectedError, TransientControllerReadError } from '../../dist/api/advantageAirClient.js';
import { ControllerCoordinator } from '../../dist/api/controllerCoordinator.js';

const id = (key = 'relay1', mid = 'synthetic') => JSON.stringify(['AdvantageAir', mid, 'thing', key]);
const data = () => ({ system: { mid: 'synthetic', hasLights: false }, aircons: {}, myThings: { things: {
  relay1: { id: 'relay1', channelDipState: 8, value: 0 }, other: { id: 'other', channelDipState: 8, value: 0 },
} } });
const state = d => ({ data: d, lastAttemptFailed: false, lastSuccessAt: Date.now() });
const policy = overrides => ({ relays: true, overrides: () => overrides, qualifies: key => [id(), id('other')].includes(key) });

for (const invert of [false, true]) {
  for (const on of [false, true]) {
    test('relay logical target and observed state invert exactly once ' + invert + '/' + on, () => {
      const s = state(data()), p = policy([{ controllerId: 'synthetic', id: 'relay1', invert }]);
      const before = globalThis.structuredClone(s);
      const accepted = acceptRelayTarget(s, id(), on, p);
      assert(Object.isFrozen(accepted)); assert.equal(accepted.raw, on !== invert ? 100 : 0);
      assert.equal(eligibleThingRelay(s, id(), p).on, invert);
      assert.equal(eligibleThingRelay(s, id(), p).physicalState, 'unknown');
      const plan = planThingRelay(s, accepted, p);
      assert.equal(plan.unchanged, accepted.raw === 0); assert.deepEqual(s, before);
      s.data.myThings.things.relay1.value = accepted.raw;
      assert.equal(plan.matches(s), true); assert.equal(eligibleThingRelay(s, id(), p).on, on);
      s.data.myThings.things.relay1.value = 100 - accepted.raw;
      assert.equal(plan.matches(s), false);
    });
  }
}
for (const value of [true, false, '0', '100', 1, 50, -1, 101, 0.5, NaN, Infinity, undefined, null]) {
  test('invalid raw relay endpoint is rejected before transport: ' + String(value), async t => {
    const calls = []; t.mock.method(globalThis, 'fetch', async (...args) => calls.push(args));
    const client = new AdvantageAirClient({ ipAddress: '192.0.2.1' });
    await assert.rejects(client.requestThingRelay('relay1', value));
    assert.throws(() => thingRelayPayload('relay1', value));
    const d = data(); d.myThings.things.relay1.value = value;
    assert.throws(() => eligibleThingRelay(state(d), id(), policy())); assert.equal(calls.length, 0);
  });
}
for (const on of [0, 100, 50, 'true', 'false', null, undefined, NaN, {}]) {
  test('logical relay boundary rejects non-Boolean ' + String(on), () => {
    assert.throws(() => acceptRelayTarget(state(data()), id(), on, policy()));
  });
}
for (const dip of [1, 2, 3, 4, 5, 10, '8', undefined, null, 9, true]) {
  test('relay boundary rejects capability ' + String(dip), () => {
    const d = data(); d.myThings.things.relay1.channelDipState = dip;
    assert.throws(() => eligibleThingRelay(state(d), id(), policy()));
  });
}
const invalidStates = {
  stale: s => {
    s.lastSuccessAt -= 90000;
  },
  older: s => {
    s.lastSuccessAt -= 90001;
  },
  future: s => {
    s.lastSuccessAt++;
  },
  missingTime: s => {
    delete s.lastSuccessAt;
  },
  nanTime: s => {
    s.lastSuccessAt = NaN;
  },
  infiniteTime: s => {
    s.lastSuccessAt = Infinity;
  },
  failed: s => {
    s.lastAttemptFailed = true;
  },
  noData: s => {
    delete s.data;
  },
  invalidSystem: s => {
    s.data.system = null;
  },
  missingMid: s => {
    delete s.data.system.mid;
  },
  replacement: s => {
    s.data.system.mid = 'replacement';
  },
  missingCollection: s => {
    delete s.data.myThings;
  },
  malformed: s => {
    s.data.myThings.things = [];
  },
  partial: s => {
    s.data.myThings.things.bad = {};
  },
  empty: s => {
    s.data.myThings.things = {};
  },
  duplicate: s => {
    s.data.myThings.things.copy = { ...s.data.myThings.things.relay1 };
  },
  keyMismatch: s => {
    s.data.myThings.things.relay1.id = 'wrong';
  },
  invalidId: s => {
    s.data.myThings.things.relay1.id = 'bad/id';
  },
  collision: s => {
    s.data.myLights = { lights: { relay1: { id: 'relay1', relay: true, state: 'off' } } };
  },
  uncertainLights: s => {
    s.data.system.hasLights = true;
  },
};
for (const [name, mutate] of Object.entries(invalidStates)) {
  test('relay invalid observation ' + name + ' and recovery', t => {
    t.mock.timers.enable({ apis: ['Date'], now: 100000 });
    const s = state(data()); mutate(s);
    assert.throws(() => acceptRelayTarget(s, id(), true, policy()));
    const fresh = state(data()); fresh.lastSuccessAt -= 89999;
    assert.equal(eligibleThingRelay(fresh, id(), policy()).reported, 0);
  });
}
for (const override of [{ disabled: true }, { type: 'gate' }, { invert: 'true' }, { future: true }]) {
  test('invalid or excluded relay override ' + JSON.stringify(override), () => {
    const overrides = [{ controllerId: 'synthetic', id: 'relay1', ...override }], before = JSON.stringify(overrides);
    assert.throws(() => eligibleThingRelay(state(data()), id(), policy(overrides)));
    assert.equal(JSON.stringify(overrides), before);
  });
}
test('malformed and duplicate overrides cannot grant relay authority', () => {
  const o = { controllerId: 'synthetic', id: 'relay1' };
  for (const overrides of [[o, o], {}, [null]]) {
    assert.throws(() => eligibleThingRelay(state(data()), id(), policy(overrides)));
  }
});
test('relay explicit ownership policy and obsolete singular route cannot be bypassed', async () => {
  const s = state(data()), p = policy([{ controllerId: 'synthetic', id: 'relay1', disabled: false }]);
  assert.throws(() => eligibleThingRelay(s, id()));
  assert.throws(() => eligibleThingRelay(s, id(), { ...p, relays: undefined }));
  assert.throws(() => eligibleThingRelay(s, id(), { ...p, qualifies: () => false }));
  assert.throws(() => eligibleThingRelay(s, id('other', 'replacement'), { ...p, qualifies: () => true }));
  for (const other of [p, { ...p, garageDoors: true }, garageDoorPolicy(() => undefined)]) {
    assert.throws(() => eligibleThing(s, id(), other));
  }
  assert.throws(() => eligibleThingBlind(s, id(), { ...p, blinds: true }));
  assert.throws(() => eligibleThingLight(s, id(), { ...p, lighting: true }));
  assert(configureThings(s, p.overrides()).things.every(t => t.operational === true));
  const platform = await readFile(new URL('../../src/platform.ts', import.meta.url), 'utf8');
  assert.match(platform, /lighting: true, blinds: true/);
  assert.match(platform, /\.\.\.garageDoorPolicy\(\(\) => device.things\)/);
  assert.equal(garageDoorPolicy(() => undefined).qualifies(id()), false);
  assert.match(platform, /relays: true/);
  assert.match(platform, /qualifies: identity => relayManager\?\.qualifies\(identity\) === true/);
  assert.doesNotMatch(platform, /requestThingRelay\(/);
});
test('exact relay HTTP GET keyed payload and negative acknowledgements never fall back', async t => {
  const calls = []; let response = { ack: true };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: new URL(url), method: options?.method ?? 'GET' });
    return new globalThis.Response(JSON.stringify(response), { status: 200 });
  });
  const client = new AdvantageAirClient({ ipAddress: '192.0.2.1' });
  for (const value of [0, 100]) {
    await client.requestThingRelay('relay_1-x', value);
    const call = calls.at(-1); assert.equal(call.method, 'GET'); assert.equal(call.url.pathname, '/setThings');
    assert.equal(call.url.searchParams.get('json'), JSON.stringify({ 'relay_1-x': { id: 'relay_1-x', value } }));
    assert.deepEqual([...call.url.searchParams.keys()], ['json']); assert.match(call.url.search, /%7B%22/);
  }
  for (const bad of ['', '../x', 'x&', 'x y', 'x"', 'a'.repeat(65), 1, null]) {
    await assert.rejects(client.requestThingRelay(bad, 0));
  }
  assert.equal(calls.length, 2);
  for (response of [false, { ack: false }]) {
    await assert.rejects(client.requestThingRelay('relay1', 100), AirconCommandRejectedError);
  }
  assert.equal(calls.length, 4); assert(calls.every(c => c.url.pathname === '/setThings'));
});

const flush = async () => {
  for (let n = 0; n < 100; n++) {
    await Promise.resolve();
  }
};
async function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const d = data(), writes = [], events = [], warnings = [], snapshots = [];
  const m = { overrides: undefined, mode: '', reads: 0, enabled: true, ...options };
  const client = {
    getSystemData: async () => {
      if (m.pollFailure) {
        throw new Error('offline');
      }
      return globalThis.structuredClone(d);
    },
    getFreshSystemData: async () => {
      m.reads++; m.preflight?.();
      if (m.hold) {
        await m.hold;
      }
      if (m.readFailure) {
        throw m.readFailure;
      }
      m.latestRead = globalThis.structuredClone(d); return m.latestRead;
    },
    requestThingRelay: async (key, raw) => {
      writes.push(['relay', key, raw]);
      if (m.mode === 'reject' && key === 'relay1') {
        throw new AirconCommandRejectedError('no');
      }
      if (!['mismatch', 'ambiguousUnchanged'].includes(m.mode)) {
        d.myThings.things[key].value = raw;
      }
      if (m.mode.startsWith('ambiguous')) {
        throw new Error('response lost');
      }
    },
    requestThingBlind: async (key, raw) => {
      writes.push(['blind', key, raw]); d.myThings.things[key].value = raw;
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
    requestZoneState: async () => assert.fail('unexpected zone write'),
  };
  const p = { ...policy(), blinds: true, lighting: true, garageDoors: true, overrides: () => m.overrides,
    qualifies: key => m.enabled && policy().qualifies(key), onRelayConfirmation: e => events.push(e) };
  const c = new ControllerCoordinator(client, s => {
    snapshots.push(s); m.update?.(s);
  }, w => warnings.push(w), undefined,
  () => m.sending?.(), undefined, options.bare ? undefined : p);
  t.after(() => c.stop()); c.start(); await flush();
  const advance = async ms => {
    for (let n = 0; n < ms; n += 100) {
      t.mock.timers.tick(100); await flush();
    }
  };
  return { c, d, m, p, writes, events, warnings, snapshots, advance, edit: on => c.requestThingRelay(id(), on) };
}
test('default coordinator and singular path refuse relay commands with zero writes', async t => {
  const f = await setup(t, { bare: true });
  assert.throws(() => f.edit(true)); assert.throws(() => f.c.requestThing(id(), true)); assert.equal(f.writes.length, 0);
});
for (const dip of [1, 2, 3, 4, 5, 10, '8', 9]) {
  test('coordinator rejects cross-capability before any write ' + dip, async t => {
    const f = await setup(t); f.d.myThings.things.relay1.channelDipState = dip; await f.advance(30100);
    assert.throws(() => f.edit(true)); assert.equal(f.writes.length, 0);
  });
}
for (const [mode, confirms] of [['', true], ['ambiguous', true], ['ambiguousUnchanged', false], ['mismatch', false], ['reject', false]]) {
  test('relay delivery and bounded readback ' + mode, async t => {
    const f = await setup(t, { mode }); f.edit(true); await flush(); await f.advance(30100);
    assert.deepEqual(f.writes, [['relay', 'relay1', 100]]); assert.equal(f.events.length, confirms ? 1 : 0);
    if (!confirms) {
      assert(f.warnings.some(w => w.startsWith('Relay command failed')));
    }
  });
}
test('observed state and pending target remain separate; delayed readback confirms once', async t => {
  const f = await setup(t, { mode: 'mismatch' }); f.edit(true); f.edit(true); await flush(); await f.advance(1000);
  assert.equal(f.c.readThingRelay(id()), false); assert.equal(f.c.readThingRelay(id(), true), true);
  assert.equal(f.events.length, 0); f.d.myThings.things.relay1.value = 100; await f.advance(1000);
  assert.equal(f.events.length, 1); assert.equal(f.c.readThingRelay(id()), true); assert.equal(f.writes.length, 1);
});
for (const phase of ['queued', 'preflight', 'dispatch', 'confirmation']) {
  for (const change of ['capability', 'identity', 'invert', 'disabled', 'partial', 'collision']) {
    test('accepted relay interpretation revalidated ' + phase + '/' + change, async t => {
      const f = await setup(t);
      const mutate = (snapshot = f.d) => {
        if (change === 'capability') {
          snapshot.myThings.things.relay1.channelDipState = 4;
        }
        if (change === 'identity') {
          snapshot.system.mid = 'replacement';
        }
        if (change === 'invert') {
          f.m.overrides = [{ controllerId: 'synthetic', id: 'relay1', invert: true }];
        }
        if (change === 'disabled') {
          f.m.overrides = [{ controllerId: 'synthetic', id: 'relay1', disabled: true }];
        }
        if (change === 'partial') {
          snapshot.myThings.things.bad = {};
        }
        if (change === 'collision') {
          snapshot.myLights = { lights: { relay1: { id: 'relay1', relay: true, state: 'off' } } };
        }
      };
      if (phase === 'preflight') {
        f.m.preflight = mutate;
      }
      if (phase === 'dispatch') {
        f.m.sending = () => mutate(f.m.latestRead);
      }
      f.edit(true);
      if (phase === 'queued') {
        mutate();
      }
      await flush();
      if (phase === 'confirmation') {
        mutate();
      }
      await f.advance(1500);
      assert.equal(f.writes.length, phase === 'confirmation' ? 1 : 0); assert.equal(f.events.length, 0);
      assert(f.warnings.length > 0); assert.throws(() => f.c.readThingRelay(id(), true));
    });
  }
}
test('same-state suppression requires fresh execution preflight, not admission cache', async t => {
  const f = await setup(t); f.edit(false); f.edit(false); await flush();
  assert.equal(f.m.reads, 1); assert.equal(f.writes.length, 0); assert.equal(f.events[0].outcome, 'unchanged');
  f.d.myThings.things.relay1.value = 100; f.edit(false); await flush(); await f.advance(1000);
  assert.deepEqual(f.writes, [['relay', 'relay1', 0]]); assert.equal(f.events[1].outcome, 'confirmed');
});
test('failed last-good observation cannot suppress or admit same-state work', async t => {
  const f = await setup(t); f.m.pollFailure = true; await f.advance(30100);
  assert.throws(() => f.edit(false)); assert.equal(f.writes.length, 0);
  f.m.pollFailure = false; await f.advance(30100); f.edit(false); await flush();
  assert.equal(f.events[0].outcome, 'unchanged'); assert.equal(f.writes.length, 0);
});
for (const mode of ['shutdown', 'deadline']) {
  test('blocked relay preflight ' + mode + ' cannot dispatch late', async t => {
    const f = await setup(t); let release;
    f.m.hold = new Promise(resolve => {
      release = resolve;
    }); f.edit(true); await flush();
    if (mode === 'shutdown') {
      f.c.stop();
    } else {
      await f.advance(10100);
    }
    release(); await flush(); await f.advance(1000);
    assert.equal(f.writes.length, 0); assert.equal(f.events.length, 0);
    if (mode === 'deadline') {
      assert(f.warnings.some(w => w.includes('Preflight')));
    }
  });
}
test('64 pending relay slots expire without dispatch or resurrection', async t => {
  const f = await setup(t); f.p.qualifies = () => true;
  for (let n = 0; n < 65; n++) {
    f.d.myThings.things['r' + n] = { id: 'r' + n, channelDipState: 8, value: 0 };
  }
  await f.advance(30100);
  for (let n = 0; n < 64; n++) {
    f.c.requestThingRelay(id('r' + n), true);
  }
  assert.throws(() => f.c.requestThingRelay(id('r64'), true)); t.mock.timers.tick(60001); await flush();
  assert.equal(f.writes.length, 0); assert(f.warnings.some(w => w.includes('expired')));
});
test('explicit rejection preserves unrelated work while unresolved delivery cancels it', async t => {
  const f = await setup(t, { mode: 'reject' }); f.edit(true); f.c.requestThingRelay(id('other'), true);
  await flush(); await f.advance(1000);
  assert.deepEqual(f.writes, [['relay', 'relay1', 100], ['relay', 'other', 100]]);
  assert.equal(f.d.myThings.things.relay1.value, 0); assert.deepEqual(f.events.map(e => e.identity), [id('other')]);
  assert(f.warnings.some(w => w.includes('Controller rejected')));
  f.m.mode = 'ambiguousUnchanged'; f.edit(true); f.c.requestThingRelay(id('other'), false);
  await flush(); await f.advance(30100);
  assert.equal(f.writes.length, 3); assert(f.warnings.some(w => w.includes('Cancelled')));
});
for (const terminal of [false, true]) {
  test('confirmation read failure ' + (terminal ? 'terminal' : 'transient recovery'), async t => {
    const f = await setup(t); f.edit(true); await flush();
    f.m.readFailure = terminal ? new Error('bad response') : new TransientControllerReadError('temporarily offline');
    await f.advance(1000); assert.equal(f.events.length, 0);
    if (!terminal) {
      f.m.readFailure = undefined;
    }
    await f.advance(2100); assert.equal(f.events.length, terminal ? 0 : 1); assert.equal(f.writes.length, 1);
    if (terminal) {
      assert(f.warnings.length > 0);
    }
  });
}
for (const change of ['capability', 'identity', 'partial']) {
  test('relay confirmation publishes ' + change + ' before matching or failure', async t => {
    const f = await setup(t); f.edit(true); await flush(); let published;
    if (change === 'capability') {
      f.d.myThings.things.relay1.channelDipState = 4;
    }
    if (change === 'identity') {
      f.d.system.mid = 'replacement';
    }
    if (change === 'partial') {
      f.d.myThings.things.bad = {};
    }
    f.m.update = s => {
      if (!published && JSON.stringify(s.data) === JSON.stringify(f.d)) {
        let error;
        try {
          f.c.readThingRelay(id(), true);
        } catch (e) {
          error = e.constructor.name;
        }
        published = { data: globalThis.structuredClone(s.data), events: f.events.length, warnings: f.warnings.length, error };
      }
    };
    await f.advance(1000);
    assert(published); assert.deepEqual(published.data, f.d); assert.equal(published.events, 0); assert.equal(published.warnings, 0);
    assert.equal(published.error, ThingCommandError.name); assert.equal(f.events.length, 0); assert.equal(f.warnings.length, 1);
    assert.equal(f.writes.length, 1);
  });
}
test('publication-triggered shutdown cannot confirm or dispatch queued relays', async t => {
  const f = await setup(t); f.edit(true); await flush(); f.c.requestThingRelay(id('other'), true);
  f.m.update = () => f.c.stop(); await f.advance(1000);
  assert.equal(f.writes.length, 1); assert.equal(f.events.length, 0); assert.throws(() => f.edit(false));
});
test('relay shares one queue with blind, Things light, garage, ordinary light and HVAC', async t => {
  const f = await setup(t); f.d.myThings.things.b = { id: 'b', channelDipState: 1, value: 0 };
  f.d.myThings.things.l = { id: 'l', channelDipState: 5, value: 0 }; f.d.myThings.things.g = { id: 'g', channelDipState: 3, value: 0 };
  f.d.myLights = { lights: { o: { id: 'o', relay: true, state: 'off' } } };
  f.d.aircons.ac1 = { info: { uid: 'unit1', name: 'Synthetic', state: 'off', mode: 'cool', setTemp: 24, fan: 'low', myZone: 0 }, zones: {} };
  await f.advance(30100); f.edit(true); f.c.requestThingBlind(id('b'), 100); f.c.requestThingLight(id('l'), 'value', 1);
  f.c.requestThing(id('g'), true); f.c.requestLight(JSON.stringify(['AdvantageAir', 'synthetic', 'light', 'o']), 'state', true);
  f.c.requestThermostatMode(JSON.stringify(['AdvantageAir', 'synthetic', 'unit1', 'aircon']), 'cool');
  await flush(); await f.advance(7000);
  assert.deepEqual(f.writes, [['relay', 'relay1', 100], ['blind', 'b', 100], ['light', 'l', 1],
    ['garage', 'g', 100], ['ordinary', 'o', true], ['hvac', 'ac1']]);
  assert.equal(f.warnings.length, 0); assert.equal(f.events.length, 1);
});

test('late queued relay retains the existing admission-relative deadline and bounded confirmation', async t => {
  const f = await setup(t, { mode: 'mismatch' }); let release;
  f.m.hold = new Promise(resolve => {
    release = resolve;
  });
  const admittedAt = Date.now(); f.edit(true); t.mock.timers.tick(59000); await flush();
  await f.advance(9000); release(); f.m.hold = undefined; await flush();
  assert.equal(f.writes.length, 1); await f.advance(30100);
  assert.equal(f.events.length, 0); assert(f.warnings.some(w => w.includes('Confirmation')));
  assert(Date.now() - admittedAt < 100000); assert.equal(f.writes.length, 1);
});
test('relay coordinator rejects malformed logical requests without a write', async t => {
  const f = await setup(t);
  for (const value of [0, 100, 'true', null, undefined]) {
    assert.throws(() => f.edit(value));
  }
  assert.throws(() => f.c.requestThing(id(), true));
  assert.equal(f.writes.length, 0); assert.equal(f.m.reads, 0);
});
for (const outcome of ['accepted', 'rejected', 'ambiguous']) {
  test('coordinator and actual HTTP client relay boundary: ' + outcome, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
    const d = data(), requests = [], events = [], warnings = [];
    t.mock.method(globalThis, 'fetch', async (address, options) => {
      const url = new URL(address), method = options?.method ?? 'GET';
      requests.push({ method, path: url.pathname, payload: url.searchParams.get('json') });
      if (url.pathname === '/getSystemData') {
        return new globalThis.Response(JSON.stringify(d));
      }
      if (url.pathname !== '/setThings') {
        throw new Error('Unexpected endpoint');
      }
      const payload = JSON.parse(url.searchParams.get('json'));
      if (outcome === 'rejected') {
        return new globalThis.Response('{"ack":false}');
      }
      d.myThings.things.relay1.value = payload.relay1.value;
      if (outcome === 'ambiguous') {
        throw new Error('response lost after controller applied endpoint');
      }
      return new globalThis.Response('{"ack":true}');
    });
    const client = new AdvantageAirClient({ ipAddress: '192.0.2.1' });
    const c = new ControllerCoordinator(client, () => {}, w => warnings.push(w), undefined, undefined, undefined,
      { ...policy(), onRelayConfirmation: e => events.push(e) });
    t.after(() => c.stop()); c.start(); await flush(); c.requestThingRelay(id(), true); await flush();
    for (let n = 0; n < 20; n++) {
      t.mock.timers.tick(100); await flush();
    }
    assert.deepEqual(requests.filter(r => r.path !== '/getSystemData'), [
      { method: 'GET', path: '/setThings', payload: '{"relay1":{"id":"relay1","value":100}}' },
    ]);
    assert.equal(d.myThings.things.relay1.value, outcome === 'rejected' ? 0 : 100);
    assert.equal(events.length, outcome === 'rejected' ? 0 : 1);
    assert.equal(warnings.length, outcome === 'rejected' ? 1 : 0);
    assert.equal(requests.filter(r => r.path === '/getSystemData').length, outcome === 'rejected' ? 2 : 3);
    if (outcome === 'rejected') {
      assert.throws(() => c.readThingRelay(id()));
    } else {
      assert.equal(c.readThingRelay(id()), true); assert.equal(events[0].outcome, 'confirmed');
    }
  });
}
