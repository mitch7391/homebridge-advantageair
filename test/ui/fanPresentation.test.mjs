import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { DiscoveryService } from '../../homebridge-ui/discovery-service.mjs';
import { thingCards } from '../../homebridge-ui/public/discovery.mjs';
import { Draft } from '../../homebridge-ui/public/draft.mjs';

const fixture = async () => JSON.parse(await readFile(new URL('../../dev/lab/fixtures/myplace-extras.json', import.meta.url)));
const controllerId = 'lab-myplace-extras';
const first = { controllerId, id: 'thingRelay1' };
const block = things => ({ platform: 'AdvantageAir', name: 'Extras', debug: false,
  devices: [{ ipAddress: '192.0.2.1', port: 2025, hidden: 4, ...(things ? { things } : {}) }] });

async function discover(data, things) {
  const source = { platforms: [block(things)] };
  const before = globalThis.structuredClone({ source, data });
  const service = new DiscoveryService(async () => source, { read: async () => data });
  const session = await service.session();
  const result = await service.discover(session.entries[0].token);
  assert.deepEqual({ source, data }, before);
  return result;
}

test('automatic fans stay outside configurable cards even with retained overrides', async () => {
  const data = await fixture();
  const existing = thingCards(await discover(data));
  const fan = { controllerId, id: 'fan1' };
  data.myThings.things.fan1 = { id: fan.id, channelDipState: 9, value: 0, name: 'Fan' };
  for (const things of [undefined, [{ ...fan, disabled: true, invert: true }], [{ ...fan, type: 'garage-door' }],
    [{ ...fan, disabled: 'yes' }], [fan, fan]]) {
    const result = await discover(data, things);
    const row = result.things.find(x => x.id === fan.id);
    assert.equal(row.capability, 'fan-capable');
    assert.equal(row.operational, true);
    assert.deepEqual(thingCards(result, things), existing);
    const input = [block(things)];
    const draft = new Draft(input, { enableSaveButton() {}, disableSaveButton() {}, async updatePluginConfig() {} }, () => {});
    await draft.editThing(0, controllerId, first.id, 'invert', true);
    const saved = draft.snapshot()[0].devices[0].things;
    assert.deepEqual(saved, [...(things ?? []), { ...first, invert: true }]);
    assert(!thingCards(result, saved).some(x => x.id === 'fan1'));
  }
  const offline = thingCards({ status: 'unavailable', things: [] }, [{ ...fan, invert: true }]);
  assert.equal(offline[0].capability, 'unknown');
  assert.equal(offline[0].override.invert, true);
  assert.equal(offline[0].operational, false);
});
