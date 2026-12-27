import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { discoverZoneMotion } from '../../dist/discovery/discoverZoneMotion.js';

const require = createRequire(import.meta.url);

test('synthetic fixture overlays preserve exact motion observations across independent simulator reads', async t => {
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
  const dir = await mkdtemp(join(tmpdir(), 'aa-motion-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const data = JSON.parse(await readFile(new URL('../../dev/lab/fixtures/myzone.json', import.meta.url)));
  const path = join(dir, 'motion.json');
  url.searchParams.set('load', path);
  data.system.noOfAircons = 2;
  data.aircons.ac2 = globalThis.structuredClone(data.aircons.ac1);
  data.aircons.ac2.info.uid = 'other';
  for (const unit of Object.values(data.aircons)) {
    unit.zones.z02.motionConfig = 1;
    unit.zones.z06.motionConfig = 2;
    unit.zones.z01.motionConfig = 3;
  }
  for (const motion of [20, 21, 22, 0, 19, '20', undefined, 20]) {
    data.aircons.ac1.zones.z01.motion = motion;
    await (await globalThis.fetch(base + '/reInit')).text();
    await writeFile(path, JSON.stringify(data));
    const response = await globalThis.fetch(url);
    assert.equal(response.status, 200);
    await response.text();
    const raw = await (await globalThis.fetch(base + '/getSystemData')).json();
    const inventory = discoverZoneMotion(raw);
    assert.equal(inventory.zones.size, 4);
    assert.equal([...inventory.zones.values()].find(z => z.name === 'Living Reference Motion').detected,
      motion === 20 ? true : [21, 22].includes(motion) ? false : undefined);
  }
});
