import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import { DiscoveryService } from '../../homebridge-ui/discovery-service.mjs';
import { thingCards, ThingSelection, lightsOnly } from '../../homebridge-ui/public/discovery.mjs';
import { Draft } from '../../homebridge-ui/public/draft.mjs';

const fixture = async () => JSON.parse(await readFile(new URL('../../dev/lab/fixtures/myplace-extras.json', import.meta.url)));
const controllerId = 'lab-myplace-extras';
const first = { controllerId, id: 'thingRelay1' };
const second = { controllerId, id: 'thingRelay2' };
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

test('shared discovery supports both relays while keeping saved and draft authority separate', async () => {
  const data = await fixture();
  const result = await discover(data);
  const relays = thingCards(result).filter(c => c.capability === 'relay-capable');
  assert.deepEqual(relays.map(c => c.id), [first.id, second.id]);
  assert(relays.every(c => c.editable && c.qualification === 'supported' && c.operational && !c.override));
  assert.equal(lightsOnly(result), false);
  const draft = [{ ...first, disabled: true }];
  assert.equal(thingCards(result, draft).find(c => c.id === first.id).operational, false);
  assert.equal(result.things.find(c => c.id === first.id).operational, true);
  const saved = await discover(data, draft);
  assert.equal(thingCards(saved, []).find(c => c.id === first.id).operational, false);
  const selection = new ThingSelection();
  selection.choose(0, relays[1].key);
  data.myThings.things[first.id].name = data.myThings.things[second.id].name = 'Fan';
  const renamed = thingCards(await discover(data));
  assert.equal(selection.current(0, renamed), relays[1].key);
  assert.deepEqual(renamed.filter(c => c.name === 'Fan').map(c => c.id), [first.id, second.id]);
  data.system.mid = 'replacement';
  const replaced = thingCards(await discover(data, draft), draft).filter(c => c.id === first.id);
  assert.equal(replaced.length, 2);
  assert.equal(replaced.find(c => c.controllerId === 'replacement').override, undefined);
  assert.equal(replaced.find(c => c.controllerId === controllerId).operational, false);
});

for (const [reason, change] of [
  ['text DIP', r => r.channelDipState = '8'], ['unknown DIP', r => r.channelDipState = 99],
  ['invalid endpoint', r => r.value = 50], ['string endpoint', r => r.value = '100'],
  ['partial inventory', (_, d) => d.myThings.things.broken = null],
  ['lighting collision', (r, d) => d.myLights.lights[r.id] = { ...d.myLights.lights.relay1, id: r.id }],
]) {
  test('relay UI refuses operational projection for ' + reason, async () => {
    const data = await fixture();
    change(data.myThings.things[first.id], data);
    const result = await discover(data);
    const card = thingCards(result).find(c => c.id === first.id);
    assert(!card?.operational);
    assert(result.things.some(c => c.id === second.id));
    if (reason.includes('DIP') || reason === 'lighting collision') {
      assert.equal(card, undefined);
    } else {
      assert.equal(card.qualification, 'supported');
    }
  });
}

for (const [reason, things] of [
  ['duplicate', [first, first]], ['incompatible type', [{ ...first, type: 'gate', invert: true }]],
  ['malformed', [{ ...first, disabled: 'yes' }]], ['unknown field', [{ ...first, future: 1 }]],
]) {
  test('relay override quarantine preserves ' + reason, async () => {
    const result = await discover(await fixture(), things);
    const card = thingCards(result, things).find(c => c.id === first.id);
    assert.equal(card.operational, false);
    assert.equal(card.editable, false);
    assert.equal(card.removableType, reason === 'incompatible type');
    if (card.removableType) {
      const draft = new Draft([block(things)], { enableSaveButton() {}, disableSaveButton() {}, async updatePluginConfig() {} }, () => {});
      await draft.removeThingSettings(0, controllerId, first.id, ['type']);
      assert.deepEqual(draft.snapshot()[0].devices[0].things, [{ ...first, invert: true }]);
    }
  });
}

// Exercise the actual app event handlers with an in-memory DOM and Homebridge draft host.
function element(tag) {
  return { tag, children: [], events: {}, classList: { toggle() {} },
    setAttribute() {}, focus() {}, contains: () => false, querySelectorAll: () => [], querySelector: () => null,
    append(...nodes) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    addEventListener(name, fn) {
      this.events[name] = fn;
    } };
}
const walk = node => typeof node === 'string' ? [] : [node, ...node.children.flatMap(walk)];
let sessionNumber = 0;
async function open(t, saved) {
  const data = await fixture();
  const initial = globalThis.structuredClone(saved);
  const service = new DiscoveryService(async () => ({ platforms: saved }), { read: async () => data });
  const roots = Object.fromEntries(['inventory', 'inventory-label', 'status', 'controller', 'platform', 'tabs', 'things']
    .map(key => [key, element('div')]));
  const find = id => roots[id] || Object.values(roots).flatMap(walk).find(n => n.id === id);
  const updates = [], requests = [], close = [];
  const schema = JSON.parse(await readFile(new URL('../../config.schema.json', import.meta.url)));
  globalThis.document = { body: element('body'), createElement: element, getElementById: find };
  globalThis.window = {
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    addEventListener(event, callback) {
      if (event === 'pagehide') {
        close.push(callback);
      }
    },
    homebridge: {
      enableSaveButton() {}, disableSaveButton() {},
      async getPluginConfig() {
        return saved;
      },
      async getPluginConfigSchema() {
        return schema;
      },
      async updatePluginConfig(value) {
        updates.push(globalThis.structuredClone(value));
      },
      request(path, body) {
        requests.push(path);
        if (path === '/things/session') {
          return service.session();
        }
        if (path === '/things/read') {
          return service.discover(body.token);
        }
        throw new Error('Unexpected request');
      },
    },
  };
  const discard = () => {
    for (const fn of close.splice(0)) {
      fn();
    }
  };
  t.after(() => {
    discard(); delete globalThis.window; delete globalThis.document;
  });
  await import('../../homebridge-ui/public/app.mjs?relay=' + ++sessionNumber);
  const select = name => walk(roots.inventory).find(n => n.textContent === name)?.events.click();
  const ready = () => walk(roots.inventory).some(n => n.textContent === 'General Relay 1');
  const deadline = Date.now() + 5000;
  while (!ready() && Date.now() < deadline) {
    await setImmediate();
  }
  assert(ready(), roots.status.textContent || roots['inventory-label'].textContent);
  select('General Relay 1');
  assert.equal(updates.length, 0);
  const check = async (field, value) => {
    const input = find('thing-option-' + field);
    assert.equal(input.disabled, false);
    input.checked = value;
    input.events.change();
    await setImmediate();
    assert.equal(find(input.id).checked, value);
    assert.deepEqual(saved, initial);
    assert.deepEqual(requests, ['/things/session', '/things/read']);
    return updates.at(-1)?.[0].devices[0].things;
  };
  return { find, check, select, updates, discard };
}

test('rendered Relay controls are generic, sparse and independent through tabs, discard and reopening', async t => {
  const saved = [block()];
  const ui = await open(t, saved);
  const nodes = walk(ui.find('thing-card'));
  assert.deepEqual(nodes.filter(n => ['input', 'select', 'button'].includes(n.tag)).map(n => [n.id, n.type, n.checked]),
    [['thing-option-disabled', 'checkbox', false], ['thing-option-invert', 'checkbox', false]]);
  const text = nodes.map(n => n.textContent).join(' ');
  for (const phrase of ['Relay', 'generic Switch', 'On and Off reflect controller reports', 'connected equipment',
    'no independent physical feedback', 'Disable Thing', 'Exclude this Thing', 'Invert', 'Reverse On/Off']) {
    assert(text.includes(phrase), text);
  }
  assert.doesNotMatch(text, /outlet|fan|lightbulb|pulse|percentage|pending implementation/i);
  await ui.check('disabled', false);
  assert.equal(ui.updates.length, 0);
  assert.deepEqual(await ui.check('disabled', true), [{ ...first, disabled: true }]);
  assert.deepEqual(await ui.check('invert', true), [{ ...first, disabled: true, invert: true }]);
  assert.deepEqual(await ui.check('disabled', false), [{ ...first, invert: true }]);
  ui.select('General Relay 2');
  assert.equal(ui.find('thing-option-invert').checked, false);
  assert.deepEqual(await ui.check('disabled', true), [{ ...first, invert: true }, { ...second, disabled: true }]);
  ui.select('General Relay 1');
  assert.equal(ui.find('thing-option-invert').checked, true);
  ui.discard();
  const reopened = await open(t, saved);
  assert.equal(reopened.find('thing-option-invert').checked, false);
  await reopened.check('invert', true);
  const snapshot = reopened.updates.at(-1);
  assert.equal(await reopened.check('invert', false), undefined);
  assert.deepEqual(reopened.updates.at(-1), saved);
  reopened.discard();
  const restored = await open(t, snapshot);
  assert.equal(restored.find('thing-option-invert').checked, true);
  await restored.check('disabled', true);
  assert.deepEqual(await restored.check('invert', false), [{ ...first, disabled: true }]);
  assert.deepEqual(await restored.check('disabled', false), []);
});

test('explicit relay cleanup preserves unrelated legacy defaults, other devices and original containers', async () => {
  const other = { controllerId: 'other', id: first.id, invert: true };
  for (const things of [[], [{ ...first, invert: true, disabled: false }, { ...second, invert: false }, other]]) {
    const original = block(things);
    original.devices.push({ ipAddress: '192.0.2.2', things: [other] });
    const initial = [original, { platform: 'Other', hidden: true }];
    const draft = new Draft(initial, { enableSaveButton() {}, disableSaveButton() {}, async updatePluginConfig() {} }, () => {});
    await draft.editThing(0, controllerId, first.id, 'invert', true);
    await draft.editThing(0, controllerId, first.id, 'invert', undefined, true);
    const expected = globalThis.structuredClone(initial);
    expected[0].devices[0].things = things.filter(o => o.id !== first.id || o.controllerId !== controllerId);
    assert.deepEqual(draft.snapshot(), expected);
  }
});
