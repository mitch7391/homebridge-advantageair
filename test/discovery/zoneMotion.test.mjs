import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverZoneMotion, motionCapability, motionDetected } from '../../dist/discovery/discoverZoneMotion.js';

const fixture = (mid = 'lab', count = 2) => ({
  system: { mid, noOfAircons: 1 },
  aircons: { ac1: { info: { uid: 'unit', noOfZones: count }, zones: Object.fromEntries(
    Array.from({ length: count }, (_, i) => ['z0' + (i + 1), {
      name: 'Motion ' + i, number: i + 1, type: i % 2, state: 'open', motionConfig: 2, motion: 20,
    }]),
  ) } },
});

test('strict capability and observation evidence, independent of control type', () => {
  for (const v of [-1, 2.2, '2', true, null, undefined, {}, Infinity, NaN]) {
    assert.equal(motionCapability(v), undefined);
  }
  for (const v of [0, 1, 2, 3, 999]) {
    assert.equal(motionCapability(v), v >= 2);
  }
  for (const v of [0, 1, '20', '21', true, null, undefined, {}, Infinity, NaN, 20.1, 23, 19]) {
    assert.equal(motionDetected(v), undefined);
  }
  assert.deepEqual([20, 21, 22].map(motionDetected), [true, false, false]);
  const data = fixture();
  assert.equal(discoverZoneMotion(data).zones.size, 2);
  const zone = data.aircons.ac1.zones.z01;
  delete zone.motionConfig;
  zone.rssi = 80;
  assert.equal(discoverZoneMotion(data).zones.size, 1);
  assert.equal(discoverZoneMotion(data).complete, false);
});

test('ambiguous numbers and duplicate units are quarantined, controller and unit namespaces are distinct', () => {
  const data = fixture();
  data.aircons.ac2 = globalThis.structuredClone(data.aircons.ac1);
  data.system.noOfAircons = 2;
  assert.equal(discoverZoneMotion(data).zones.size, 0);
  data.aircons.ac2.info.uid = 'second';
  const first = discoverZoneMotion(data);
  assert.equal(first.zones.size, 4);
  assert.ok(first.complete);
  data.aircons.ac2.zones.z02.number = 1;
  assert.equal(discoverZoneMotion(data).zones.size, 2);
  assert.equal(discoverZoneMotion(data).complete, false);
  assert.ok([...discoverZoneMotion(fixture('other')).zones.keys()].every(k => !first.zones.has(k)));
});
