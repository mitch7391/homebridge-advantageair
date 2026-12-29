import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import process from 'node:process';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { AdvantageAirClient } from '../../dist/api/advantageAirClient.js';
import { ControllerCoordinator } from '../../dist/api/controllerCoordinator.js';
import { discoverDevices } from '../../dist/discovery/discoverDevices.js';

test('Loopback target commands use fresh keyed addresses and confirmed setAircon readback', async t => {
  const require = createRequire(import.meta.url);
  const { argv } = process;
  const port = process.env.PORT;
  const quiet = t.mock.method(globalThis.console, 'log', () => {});
  let server;
  try {
    process.env.PORT = '0';
    process.argv = [process.execPath, require.resolve('../../dev/lab/AirConServer.cjs')];
    server = await require('../../dev/lab/AirConServer.cjs');
  } finally {
    process.argv = argv;
    if (port === undefined) {
      delete process.env.PORT;
    } else {
      process.env.PORT = port;
    }
  }
  const trace = [];
  let coordinator;
  t.after(async () => {
    coordinator?.stop();
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    quiet.mock.restore();
    if (process.env.AA_TARGET_TRACE) {
      globalThis.console.log('TARGET_HTTP ' + JSON.stringify(trace));
    }
  });
  const address = server.address();
  const base = 'http://127.0.0.1:' + address.port;
  const load = new URL(base);
  load.searchParams.set('load', fileURLToPath(new URL('../../dev/lab/fixtures/myzone.json', import.meta.url)));
  for (const url of [base + '/reInit', load]) {
    const response = await globalThis.fetch(url);
    assert.equal(response.status, 200);
    await response.text();
  }
  const fetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.origin, base);
    const row = { path: url.pathname, body: JSON.parse(url.searchParams.get('json')), start: Date.now() };
    trace.push(row);
    const response = await fetch(url, options);
    const json = await response.clone().json();
    const ac = json.aircons?.ac1;
    row.end = Date.now();
    row.status = response.status;
    row.response = ac ? {
      myZone: ac.info.myZone, central: ac.info.setTemp, living: ac.zones.z01.setTemp,
      bedroom: ac.zones.z02.setTemp, state: ac.zones.z02.state, number: ac.zones.z02.number,
    } : json;
    return response;
  });
  const client = new AdvantageAirClient({ ipAddress: '127.0.0.1', port: address.port });
  let snapshot;
  const warnings = [];
  const events = [];
  coordinator = new ControllerCoordinator(client, (state, reason) => {
    if (reason === 'read') {
      snapshot = state.data;
    }
  }, message => warnings.push(message), event => {
    trace.push({ result: event, time: Date.now() });
    events.push(event);
  });
  const until = async ready => {
    const end = Date.now() + 35000;
    while (!ready()) {
      assert.deepEqual(warnings, []);
      assert.ok(Date.now() < end, 'Simulator readback deadline');
      await wait(25);
    }
  };
  coordinator.start();
  await until(() => snapshot);
  const devices = discoverDevices(snapshot);
  const zone = key => devices.find(d => d.zoneKey === key).identity;
  assert.equal(snapshot.aircons.ac1.info.myZone, 1);
  coordinator.requestZoneTemperature(zone('z02'), 25);
  coordinator.requestZoneTemperature(zone('z01'), 26);
  await until(() => events.length === 2);
  const writes = trace.filter(row => row.path === '/setAircon');
  assert.deepEqual(writes.map(row => row.body), [
    { ac1: { zones: { z02: { setTemp: 25 } } } },
    { ac1: { info: { setTemp: 26 }, zones: { z01: { setTemp: 26 } } } },
  ]);
  assert.deepEqual(events.map(e => e.outcome), ['confirmed', 'confirmed']);
  assert.deepEqual(warnings, []);
  assert.equal(snapshot.aircons.ac1.info.setTemp, 26);
  assert.equal(snapshot.aircons.ac1.zones.z02.state, 'close');
  assert.equal(coordinator.readZoneTemperatureTarget(zone('z02')), 25);
  assert.equal(coordinator.readZoneTemperatureTarget(zone('z01')), 26);
});
