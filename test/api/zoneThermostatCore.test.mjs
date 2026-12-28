import '../helpers/coordinatorClock.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import test from 'node:test';
import { URL } from 'node:url';
import { AdvantageAirClient, TransientControllerReadError } from '../../dist/api/advantageAirClient.js';
import { ControllerCoordinator } from '../../dist/api/controllerCoordinator.js';
import { discoverDevices } from '../../dist/discovery/discoverDevices.js';
import { temperatureZone } from '../../dist/api/thermostatCommand.js';

const fixture = JSON.parse(readFileSync(new URL('../../dev/lab/fixtures/myzone.json', import.meta.url)));
const id = key => discoverDevices(fixture).find(d => d.zoneKey === key).identity;
const unit = id();
const nursery = id('z02'); // Controller number 7, not a positional address.
const independent = { mode: 'independent', exposed: [nursery] };
const all = { mode: 'all' };
const target = setTemp => ({ setTemp });
const both = v => ({ info: target(v), zones: { z01: target(v), z02: target(v) } });
const synced = (v, key = 'z02') => ({ info: target(v), zones: { [key]: target(v) } });
const single = v => ({ zones: { z02: target(v) } });

async function flush() {
  for (let i = 0; i < 100; i++) {
    await Promise.resolve();
  }
}

async function setup(t, { myZone = 0, central = 24, living = 24, bedroom = 24, fault, prepare } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const data = globalThis.structuredClone(fixture);
  const ac = data.aircons.ac1;
  Object.assign(ac.info, { myZone, setTemp: central });
  ac.zones.z01.setTemp = living;
  Object.assign(ac.zones.z02, { name: 'Nursery', setTemp: bedroom });
  prepare?.(ac, data);
  const trace = [];
  const writes = [];
  const events = [];
  const warnings = [];
  let offline = false;
  const record = (op, detail) => trace.push({ ms: Date.now() - 1000, op, detail: globalThis.structuredClone(detail) });
  const snapshot = () => ({
    mid: data.system.mid, uid: ac.info.uid, selection: ac.info.myZone, central: ac.info.setTemp,
    zones: Object.fromEntries(Object.entries(ac.zones).map(([k, z]) => [k, [z.number, z.type, z.setTemp, z.state]])),
  });
  const client = new AdvantageAirClient({ ipAddress: '127.0.0.1' });
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.pathname === '/getSystemData') {
      record('read', snapshot());
      return { ok: true, status: 200, text: async () => JSON.stringify(data) };
    }
    assert.equal(url.pathname, '/setAircon');
    const body = JSON.parse(url.searchParams.get('json'));
    writes.push(body);
    record(url.pathname, body);
    const [key, patch] = Object.entries(body)[0];
    const dest = data.aircons[key];
    if (fault !== 'zoneOnly') {
      Object.assign(dest.info, patch.info);
    }
    if (fault !== 'centralOnly') {
      for (const [zone, update] of Object.entries(patch.zones ?? {})) {
        Object.assign(dest.zones[zone], update);
      }
    }
    if (fault === 'selection') {
      dest.info.myZone = 1;
    }
    if (fault === 'outage' || fault === 'ambiguous') {
      offline = fault === 'outage';
      record('lost response', key);
      throw new Error('ambiguous delivery');
    }
    record('ack', true);
    return { ok: true, status: 200, text: async () => '{"ack":true}' };
  });
  const fresh = client.getFreshSystemData.bind(client);
  t.mock.method(client, 'getFreshSystemData', signal => {
    if (offline) {
      record('outage', true);
      throw new TransientControllerReadError('offline');
    }
    return fresh(signal);
  });
  const coordinator = new ControllerCoordinator(client, () => {}, message => {
    warnings.push(message);
    record('failure', message);
  }, event => {
    events.push(event);
    record('result', event);
  }, (name, value) => record('sending', { name, value }), step => record('selection', step));
  t.after(() => {
    coordinator.stop();
    if (process.env.AA_TARGET_TRACE) {
      globalThis.console.log('TARGET_TRACE ' + JSON.stringify({ name: t.name, trace }));
    }
  });
  coordinator.start();
  await flush();
  const advance = async seconds => {
    await flush();
    for (let i = 0; i < seconds; i++) {
      t.mock.timers.tick(1000);
      await flush();
    }
  };
  const main = (v, policy) => {
    record('central', { v, policy });
    coordinator.requestThermostatTemperature(unit, v, policy);
  };
  const zone = v => {
    record('individual', { v, nursery });
    coordinator.requestZoneTemperature(nursery, v);
  };
  const select = key => {
    record('select', key);
    coordinator.requestMyZoneSelection(unit, id(key));
  };
  return { coordinator, client, data, ac, writes, events, warnings, main, zone, select, advance };
}

// Expected patches include every intended field, even when only one needs changing.
for (const [name, initial, request, expected] of [
  ['CMD-01 equal central and zones', {}, c => c.main(24), []],
  ['CMD-02 equal central, divergent closed zone', { bedroom: 22 }, c => c.main(24), [both(24)]],
  ['CMD-03 divergent central only', { central: 22 }, c => c.main(24, all), [both(24)]],
  ['CMD-04 independent exposed difference', { bedroom: 22 }, c => c.main(24, independent), []],
  ['CMD-05 independent unexposed difference', { living: 22 }, c => c.main(24, independent), [synced(24, 'z01')]],
  ['CMD-06 active individual repairs central', { myZone: 7, central: 22 }, c => c.zone(24), [synced(24)]],
  ['CMD-07 active central overrides exclusion', { myZone: 7, bedroom: 22 }, c => c.main(24, independent), [synced(24)]],
  ['CMD-08 active targets match', { myZone: 7, living: 22 }, c => c.zone(24), []],
  ['CMD-11 ordinary target matches', { central: 20 }, c => c.zone(24), []],
  ['CMD-14 equal displayed central delivered', { bedroom: 22 }, c => {
    c.main(c.coordinator.readThermostatTemperature(unit), all);
  }, [both(24)]],
  ['CMD-15 central then individual', {}, c => {
    c.main(25, all);
    c.zone(26);
  }, [both(25), single(26)]],
  ['CMD-16 individual then central', {}, c => {
    c.zone(26);
    c.main(25, all);
  }, [single(26), both(25)]],
  ['CMD-17 independent preserves individual', {}, c => {
    c.zone(26);
    c.main(25, independent);
  }, [single(26), synced(25, 'z01')]],
  ['CMD-18 central individual equal central', {}, c => {
    c.main(25);
    c.zone(26);
    c.main(25);
  }, [both(25), single(26), both(25)]],
  ['CMD-19 individual central individual', {}, c => {
    c.zone(26);
    c.main(25);
    c.zone(27);
  }, [single(26), both(25), single(27)]],
  ['CMD-20 selection between targets and target between selections', { myZone: 1 }, c => {
    c.main(25);
    c.select('z02');
    c.zone(26);
    c.select('z01');
    c.main(27);
  }, [synced(25, 'z01'), { zones: { z02: { state: 'open' } } }, { info: { myZone: 7 } }, { info: target(24) },
    synced(26), { info: { myZone: 1 } }, { info: target(25) }, synced(27, 'z01')]],
  ['CMD-21 adjacent replacements only', {}, c => {
    c.zone(25);
    c.zone(26);
    c.zone(26);
    c.zone(27);
  }, [single(27)]],
]) {
  test(name, async t => {
    const c = await setup(t, initial);
    request(c);
    await c.advance(10);
    assert.deepEqual(c.warnings, []);
    assert.deepEqual(c.writes, expected.map(ac1 => ({ ac1 })));
    const count = name.startsWith('CMD-20') ? 5 : Math.max(1, expected.length);
    assert.deepEqual(c.events.map(e => e.outcome), Array(count).fill(expected.length ? 'confirmed' : 'unchanged'));
  });
}

for (const [name, fault] of [
  ['CMD-09 partial central', 'centralOnly'],
  ['CMD-10 partial zone', 'zoneOnly'],
  ['CMD-13 changed selection', 'selection'],
  ['CMD-22 outage after combined write', 'outage'],
]) {
  test(name, async t => {
    const c = await setup(t, { myZone: 7, fault });
    c.zone(27);
    c.main(28);
    await c.advance(fault === 'selection' ? 1 : 31);
    assert.deepEqual(c.writes, [{ ac1: synced(27) }]);
    assert.deepEqual(c.events, []);
    assert.equal(c.warnings.length, 2);
    assert.match(c.warnings[0], fault === 'selection' ? /selection changed/ : /confirm|deadline|timed out/i);
    assert.match(c.warnings[1], /Cancelled/);
    assert.throws(() => c.coordinator.readZoneTemperatureTarget(nursery), /confirmed/);
    if (fault === 'outage' || fault === 'selection') {
      await c.advance(31);
      assert.equal(c.coordinator.readZoneTemperatureTarget(nursery), 27);
      assert.equal(c.writes.length, 1);
    }
  });
}

test('CMD-12 queued target resolves new active selection on preflight', async t => {
  const c = await setup(t);
  c.main(25);
  c.zone(26);
  await flush();
  // First read confirms the central request. Selection changes before the queued preflight.
  const get = c.client.getFreshSystemData.bind(c.client);
  let reads = 0;
  t.mock.method(c.client, 'getFreshSystemData', signal => {
    if (++reads === 2) {
      c.ac.info.myZone = 7;
    }
    return get(signal);
  });
  await c.advance(3);
  assert.deepEqual(c.writes, [{ ac1: both(25) }, { ac1: synced(26) }]);
  assert.deepEqual(c.events.map(e => e.outcome), ['confirmed', 'confirmed']);
  assert.deepEqual(c.warnings, []);
});

for (const [state, mode, value] of [['off', 'cool', 16], ['on', 'dry', 32], ['on', 'vent', 25], ['on', 'heat', 26], ['on', 'cool', 27]]) {
  test('Closed zone only in ' + state + '/' + mode, async t => {
    const c = await setup(t, { myZone: 1, prepare: ac => Object.assign(ac.info, { mode, state }) });
    const before = globalThis.structuredClone(c.ac);
    assert.equal(c.coordinator.readZoneTemperatureTarget(nursery), 24);
    c.zone(value);
    await c.advance(2);
    before.zones.z02.setTemp = value;
    assert.deepEqual(c.writes, [{ ac1: single(value) }]);
    assert.deepEqual(c.ac, before);
    assert.equal(c.coordinator.readZoneTemperatureTarget(nursery), value);
    assert.equal(c.events[0].outcome, 'confirmed');
  });
}

test('Invalid targets, percentage zone with numeric fields, foreign identities and unsafe patches never dispatch', async t => {
  const c = await setup(t);
  for (const v of [15, 33, 24.5, '25', true, null, undefined, NaN, Infinity]) {
    assert.throws(() => c.zone(v));
    assert.throws(() => c.main(v));
  }
  for (const foreign of [id('z06'), nursery.replace('controller', 'other'), nursery.replace('ac1', 'ac2'), unit]) {
    assert.throws(() => c.coordinator.requestZoneTemperature(foreign, 25));
    assert.throws(() => c.coordinator.readZoneTemperatureTarget(foreign));
  }
  assert.throws(() => c.main(26, { mode: 'independent' }));
  for (const zones of [{}, { bad: target(25) }, { z02: target('25') }, { z02: target(25), z01: target(25) },
    { z02: { state: 'open', setTemp: 25 } }, { z02: target(15) }]) {
    await assert.rejects(c.client.requestThermostatPatch('ac1', { zones }));
  }
  await c.advance(2);
  assert.deepEqual(c.writes, []);
});

for (const [label, mutate] of [
  ['missing target', ac => delete ac.zones.z02.setTemp],
  ['malformed target', ac => ac.zones.z02.setTemp = '24'],
  ['percentage reclassification', ac => ac.zones.z02.type = 0],
  ['unknown type', ac => ac.zones.z02.type = '1'],
  ['missing zone', ac => delete ac.zones.z02],
  ['ambiguous number', ac => ac.zones.z01.number = 7],
  ['unknown selection', ac => ac.info.myZone = 11],
  ['changed unit', ac => ac.info.uid = 'other'],
  ['changed MID', (ac, data) => data.system.mid = 'other'],
]) {
  test('Fresh preflight refuses ' + label, async t => {
    const c = await setup(t);
    c.zone(25);
    mutate(c.ac, c.data);
    await c.advance(2);
    assert.equal(c.warnings.length, 1);
    assert.deepEqual(c.events, []);
    assert.deepEqual(c.writes, []);
  });
}

test('Failed observation and stale controller cannot authorise an individual request', async t => {
  const c = await setup(t);
  t.mock.method(c.client, 'getSystemData', async () => {
    throw new Error('unavailable');
  });
  await c.advance(31);
  assert.throws(() => c.zone(25), /unavailable/);
  assert.throws(() => c.coordinator.readZoneTemperatureTarget(nursery), /unavailable/);
  await c.advance(59);
  assert.throws(() => c.zone(25), /Fresh controller/);
  assert.deepEqual(c.writes, []);
});

test('Loss of measurement never changes logical membership or creates a policy write', async t => {
  const c = await setup(t);
  const policy = { mode: 'independent', exposed: [nursery] };
  policy.exposed.length = 0;
  policy.exposed.push(nursery);
  await c.advance(1);
  assert.deepEqual(c.writes, []);
  c.main(25, policy);
  policy.exposed.length = 0;
  for (const key of ['z01', 'z02']) {
    Object.assign(c.ac.zones[key], { error: 1, measuredTemp: null, tempSensorClash: true });
    assert.equal(temperatureZone(c.ac, key), true);
  }
  await c.advance(2);
  assert.equal(c.coordinator.readZoneTemperatureTarget(nursery), 24);
  c.main(25, all);
  await c.advance(2);
  assert.deepEqual(c.writes, [{ ac1: synced(25, 'z01') }, { ac1: both(25) }]);
  assert.deepEqual(c.warnings, []);
});

test('Overlapping policy change preserves earlier propagation, including a sensor fault', async t => {
  const c = await setup(t);
  c.main(25, all);
  c.main(26, independent);
  c.ac.zones.z02.error = 1;
  await c.advance(3);
  assert.deepEqual(c.writes, [{ ac1: both(25) }, { ac1: synced(26, 'z01') }]);
  assert.equal(c.coordinator.readZoneTemperatureTarget(nursery), 25);
});

test('Ambiguous zone delivery is confirmed by readback without replay', async t => {
  const c = await setup(t, { fault: 'ambiguous' });
  c.zone(25);
  await c.advance(2);
  assert.deepEqual(c.writes, [{ ac1: single(25) }]);
  assert.equal(c.events[0].outcome, 'confirmed');
});

test('Another air conditioner with identical keys has separate authority and membership', async t => {
  const c = await setup(t, { prepare(ac, data) {
    data.aircons.ac2 = globalThis.structuredClone(ac);
    data.aircons.ac2.info.uid = 'other';
    data.system.noOfAircons = 2;
  } });
  const other = discoverDevices(c.data).find(d => d.airconKey === 'ac2' && d.zoneKey === 'z02');
  c.coordinator.requestZoneTemperature(other.identity, 28);
  c.main(25, { mode: 'independent', exposed: [other.identity] });
  await c.advance(3);
  assert.deepEqual(c.writes, [{ ac2: single(28) }, { ac1: both(25) }]);
  assert.deepEqual(c.warnings, []);
});

test('Zone switch remains in FIFO order with central and individual edits', async t => {
  const c = await setup(t);
  c.main(25);
  c.coordinator.requestZone(nursery, true);
  c.zone(26);
  await c.advance(4);
  assert.deepEqual(c.writes, [{ ac1: both(25) }, { ac1: { zones: { z02: { state: 'open' } } } }, { ac1: single(26) }]);
  assert.equal(c.events.length, 3);
  assert.deepEqual(c.warnings, []);
});

test('An executing preflight cannot be replaced across another target', async t => {
  const c = await setup(t);
  const fresh = c.client.getFreshSystemData.bind(c.client);
  let release;
  const hold = new Promise(resolve => {
    release = resolve;
  });
  const mock = t.mock.method(c.client, 'getFreshSystemData', async signal => {
    await hold;
    return fresh(signal);
  });
  c.main(25);
  await flush();
  assert.equal(mock.mock.callCount(), 1);
  c.zone(26);
  c.main(27);
  assert.equal(c.coordinator.readThermostatTemperature(unit), 27);
  release();
  await c.advance(4);
  assert.deepEqual(c.writes, [{ ac1: both(25) }, { ac1: single(26) }, { ac1: both(27) }]);
  assert.equal(c.events.length, 3);
  assert.deepEqual(c.warnings, []);
});

test('Individual target readback remains observed until a successful confirmation', async t => {
  const c = await setup(t);
  c.zone(25);
  await flush();
  assert.equal(c.coordinator.readZoneTemperatureTarget(nursery), 24);
  assert.deepEqual(c.events, []);
  await c.advance(2);
  assert.equal(c.coordinator.readZoneTemperatureTarget(nursery), 25);
  assert.equal(c.events[0].outcome, 'confirmed');
});

test('A partial inventory cannot turn a central propagation request into a no-op', async t => {
  const c = await setup(t);
  c.main(24);
  delete c.ac.zones.z02;
  await c.advance(2);
  assert.deepEqual(c.events, []);
  assert.deepEqual(c.writes, []);
  assert.match(c.warnings[0], /incomplete/);
});

test('Changed active zone identity cannot confirm a non-reference target', async t => {
  const c = await setup(t, { myZone: 1 });
  c.zone(25);
  await flush();
  c.ac.zones.z03 = c.ac.zones.z01;
  delete c.ac.zones.z01;
  await c.advance(2);
  assert.deepEqual(c.writes, [{ ac1: single(25) }]);
  assert.deepEqual(c.events, []);
  assert.match(c.warnings[0], /ambiguous/);
});
