import '../helpers/coordinatorClock.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ControllerCoordinator } from '../../dist/api/controllerCoordinator.js';
import { ControllerBusyError } from '../../dist/api/systemData.js';

const fixture = (mid = 'lab', count = 2) => ({
  system: { mid, noOfAircons: 1 },
  aircons: { ac1: { info: { uid: 'unit', noOfZones: count }, zones: Object.fromEntries(
    Array.from({ length: count }, (_, i) => ['z0' + (i + 1), {
      name: 'Motion ' + i, number: i + 1, type: i % 2, state: 'open', motionConfig: 2, motion: 20,
    }]),
  ) } },
});

async function advance(t, ms) {
  t.mock.timers.tick(ms);
  for (let i = 0; i < 60; ++i) {
    await Promise.resolve();
  }
}

function controller(t, data) {
  const requests = [];
  const errors = [];
  const client = {
    async getSystemData() {
      requests.push(Date.now());
      const error = errors.shift();
      if (error) {
        throw error;
      }
      return data;
    },
  };
  const c = new ControllerCoordinator(client, () => {}, assert.fail);
  t.after(() => c.stop());
  c.start();
  return { requests, errors, c };
}

test('independent controllers, shared cycle, unknown retention and complete last removal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const data = fixture();
  const zones = data.aircons.ac1.zones;
  zones.z01.motionConfig = 0;
  zones.z02.motionConfig = 1;
  const first = controller(t, data);
  const others = [1, 2, 10].map(n => controller(t, fixture('other' + n, n)));
  await advance(t, 0);
  zones.z01.motionConfig = 2;
  for (let i = 0; i < 6; i++) {
    await advance(t, 5000);
  }
  assert.deepEqual(first.requests, [0, 30000]);
  for (const other of others) {
    assert.deepEqual(other.requests, [0, 5000, 10000, 15000, 20000, 25000, 30000]);
  }
  zones.z02.motionConfig = 2;
  zones.z01.motionConfig = 0;
  await advance(t, 5000);
  zones.z02.motionConfig = '0';
  await advance(t, 5000);
  zones.z02.motionConfig = 0;
  data.aircons.ac1.info.noOfZones = 3;
  await advance(t, 5000);
  data.aircons.ac1.info.noOfZones = 2;
  await advance(t, 5000);
  await advance(t, 29999);
  await advance(t, 1);
  assert.deepEqual(first.requests, [0, 30000, 35000, 40000, 45000, 50000, 80000]);
});

test('busy retry, outage, fast recovery and stop', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { requests, errors, c } = controller(t, fixture());
  await advance(t, 0);
  errors.push(new ControllerBusyError('busy'), new Error('offline'));
  for (const ms of [5000, 1000, 5000, 5000]) {
    await advance(t, ms);
  }
  c.stop();
  await advance(t, 30000);
  assert.deepEqual(requests, [0, 5000, 6000, 11000, 16000]);
});
