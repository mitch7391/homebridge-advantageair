import '../helpers/coordinatorClock.mjs';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import assert from 'node:assert/strict';
import { ControllerCoordinator } from '../../dist/api/controllerCoordinator.js';

function controller(t, mid, writes) {
  const fixture = name => JSON.parse(readFileSync(new URL('../../dev/lab/fixtures/' + name + '.json', import.meta.url)));
  const data = fixture('myplace-extras');
  Object.assign(data.system, { mid, hasAircons: true, noOfAircons: 1 });
  data.aircons = fixture('myzone').aircons;
  const unit = data.aircons.ac1;
  const address = (...suffix) => JSON.stringify(['AdvantageAir', mid, unit.info.uid, ...suffix]);
  const relay = JSON.stringify(['AdvantageAir', mid, 'thing', 'thingRelay1']);
  const warnings = [];
  let unavailable = false;
  const read = async () => {
    if (unavailable) {
      throw new Error('Offline');
    }
    return globalThis.structuredClone(data);
  };
  const client = {
    getSystemData: read, getFreshSystemData: read,
    async requestZoneState(ac, zone, state) {
      writes.push([mid, ac, zone, state]);
      unit.zones[zone].state = state;
    },
    async requestMyZoneSelection(ac, number) {
      writes.push([mid, ac, number]);
      unit.info.myZone = number;
    },
    async requestMyZoneTarget(ac, target) {
      writes.push([mid, ac, target]);
      unit.info.setTemp = target;
    },
    async requestThingRelay(id, value) {
      writes.push([mid, id, value]);
      data.myThings.things[id].value = value;
    },
    async requestThermostatPatch(ac, patch) {
      writes.push([mid, ac, patch.info.mode]);
      Object.assign(unit.info, patch.info);
      unavailable = true;
    },
  };
  const c = new ControllerCoordinator(client, () => {}, w => warnings.push(w), undefined, undefined, undefined,
    { relays: true, overrides: () => [], qualifies: key => key === relay });
  t.after(() => c.stop());
  c.start();
  return {
    select: () => c.requestMyZoneSelection(address('aircon'), address('zone', 'z02')),
    switchOn: () => c.requestThingRelay(relay, true),
    cool: () => c.requestThermostatMode(address('aircon'), 'cool'),
    recover() {
      unavailable = false;
    },
    warnings,
  };
}

async function advance(t, seconds) {
  for (let i = 0; i <= seconds; i++) {
    if (i) {
      t.mock.timers.tick(1000);
    }
    for (let j = 0; j < 100; j++) {
      await Promise.resolve();
    }
  }
}

test('MyZone defers the local relay while the other MID progresses', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10000 });
  const writes = [];
  const a = controller(t, 'A', writes);
  const b = controller(t, 'B', writes);
  await advance(t, 0);
  a.select();
  await advance(t, 0);
  a.switchOn();
  b.switchOn();
  await advance(t, 5);
  assert.deepEqual(writes, [['A', 'ac1', 'z02', 'open'], ['B', 'thingRelay1', 100],
    ['A', 'ac1', 7], ['A', 'ac1', 22], ['A', 'thingRelay1', 100]]);
  assert.deepEqual([...a.warnings, ...b.warnings], []);
});

test('unresolved HVAC cancels queued relay without replay after recovery', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 10000 });
  const writes = [];
  const a = controller(t, 'A', writes);
  await advance(t, 0);
  a.cool();
  a.switchOn();
  await advance(t, 31);
  assert.ok(a.warnings.some(w => w.includes('Cancelled because')));
  a.recover();
  await advance(t, 60);
  assert.deepEqual(writes, [['A', 'ac1', 'cool']]);
  a.switchOn();
  await advance(t, 2);
  assert.deepEqual(writes, [['A', 'ac1', 'cool'], ['A', 'thingRelay1', 100]]);
});
