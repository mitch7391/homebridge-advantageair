import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import test from 'node:test';
import { exerciseExtrasRelays } from '../helpers/extrasRelays.mjs';

const require = createRequire(import.meta.url);

test('Extras relay protocol rejects invalid writes atomically and confirms native Switch commands', async t => {
  const argv = process.argv;
  const port = process.env.PORT;
  let server;
  const traces = [];
  t.mock.method(globalThis.console, 'log', (...args) => traces.push(args.join(' ')));
  try {
    process.env.PORT = '0';
    process.argv = [process.execPath, fileURLToPath(new URL('../../dev/lab/AirConServer.cjs', import.meta.url))];
    server = await require('../../dev/lab/AirConServer.cjs');
  } finally {
    process.argv = argv;
    if (port === undefined) {
      delete process.env.PORT;
    } else {
      process.env.PORT = port;
    }
  }
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  const address = server.address();
  const base = 'http://127.0.0.1:' + address.port;
  const url = new URL(base);
  url.searchParams.set('load', fileURLToPath(new URL('../../dev/lab/fixtures/myplace-extras.json', import.meta.url)));
  const loaded = await globalThis.fetch(url); assert.equal(loaded.status, 200); await loaded.text();
  const read = async () => (await globalThis.fetch(base + '/getSystemData')).json();
  const first = 'thingRelay1', second = 'thingRelay2';
  const before = await read();
  assert.equal(before.system.mid, 'lab-myplace-extras');
  assert.deepEqual(before.aircons, {});
  assert.equal(new Set([...Object.keys(before.myLights.lights), ...Object.keys(before.myThings.things)]).size, 12);
  const command = (id, value) => ({ [id]: { id, value } });
  const send = async (data, path = '/setThings', method = 'GET') => {
    const target = new URL(base + path);
    target.searchParams.set('json', JSON.stringify(data));
    const response = await globalThis.fetch(target, { method });
    return [response.status, await response.json()];
  };
  for (const [id, name, value] of [[first, 'General Relay 1', 0], [second, 'General Relay 2', 100]]) {
    assert.deepEqual(before.myThings.things[id], { id, name, channelDipState: 8, value });
    for (const next of [100 - value, 100 - value, value]) {
      assert.deepEqual(await send(command(id, next)), [200, { ack: true }]);
      const expected = globalThis.structuredClone(before);
      expected.myThings.things[id].value = next;
      assert.deepEqual(await read(), expected);
    }
    assert.equal(traces.filter(line => line === '/setThings ' + id + ' endpoint ' + (100 - value)).length, 2);
    const [status, answer] = await send({ id, value: 100 - value }, '/setThing');
    assert.equal(status, 200);
    assert.equal(answer.ack, false);
    assert.deepEqual(await read(), before);
  }
  const invalid = [
    ...[-1, 101, 50, 0.5, '0', '100', true, false, null, undefined].map(v => command(first, v)),
    command('garage1', 100), command('gate1', 0), command('relay1', 100), command('missing', 100),
    { [first]: { id: second, value: 100 } }, { [first]: { id: first, value: 100, other: true } },
    { ...command(first, 100), ...command(second, 0) }, { ...command(first, 100), ...command(second, 1) },
  ];
  for (const data of invalid) {
    const [status, response] = await send(data);
    assert.equal(status, 400, JSON.stringify(data));
    assert.equal(response.ack, false);
    assert.deepEqual(await read(), before);
  }
  assert.equal((await send(command(first, 100), '/setThings', 'POST'))[0], 400);
  assert.deepEqual(await read(), before);
  t.diagnostic(JSON.stringify({ rejectedPlural: invalid.length + 1, rejectedSingular: 2,
    accepted: traces.filter(line => line.startsWith('/setThings thingRelay')) }));
  await exerciseExtrasRelays(t, address.port);
});
