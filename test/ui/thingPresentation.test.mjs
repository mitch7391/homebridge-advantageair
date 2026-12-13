import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import assert from 'node:assert/strict';
import { ThingSelection, thingCards, lightsOnly, hasUnusableLightingValues } from '../../homebridge-ui/public/discovery.mjs';
import { Draft, DraftStatusPresentation } from '../../homebridge-ui/public/draft.mjs';

const observation = id => ({ id, controllerId: 'mid', name: 'Same name',
  qualification: 'supported', capability: 'garage-gate-capable', status: 'automatic-candidate' });
const result = things => ({ status: 'present', things });
const fixture = () => [{ platform: 'AdvantageAir', name: 'Log', future: true, devices: [
  { ipAddress: '192.0.2.1', hidden: 7, things: [{ controllerId: 'mid', id: 'a', invert: true, disabled: true }] },
  { ipAddress: '192.0.2.2', things: [{ controllerId: 'other', id: 'a', type: 'gate' }] },
] }, { platform: 'Other', keep: true }];
const api = () => ({ enableSaveButton() {}, disableSaveButton() {}, async updatePluginConfig() {} });

test('named large inventories retain independent identity selection across rename and reorder', () => {
  const state = new ThingSelection();
  const source = Array.from({ length: 25 }, (_, i) => observation(String(i)));
  const cards = thingCards(result(source));
  assert.equal(cards.length, 25);
  assert.equal(new Set(cards.map(t => t.key)).size, 25);
  state.choose(1, cards[10].key);
  state.choose(2, cards[2].key);
  const changed = thingCards(result(source.reverse().map(t => ({ ...t, name: 'Renamed' }))));
  assert.equal(state.current(1, changed), cards[10].key);
  assert.equal(state.current(2, changed), cards[2].key);
  assert.equal(state.current(1, []), undefined);
  assert.equal(state.current(1, changed), cards[10].key);
  assert.equal(state.current(1, changed.filter(t => t.key !== cards[10].key)), changed[0].key);
});

test('failure and partial inventories retain saved identities without creating overrides', () => {
  const overrides = fixture()[0].devices[0].things;
  const before = globalThis.structuredClone(overrides);
  for (const status of ['loading', 'unavailable', 'partial', 'absent']) {
    const cards = thingCards({ status, things: [] }, overrides);
    assert.equal(cards[0].name, 'Thing a');
    assert.equal(cards[0].discoveryStatus, 'unavailable');
    assert.equal(cards[0].configurationStatus, 'excluded');
    assert.equal(cards[0].operational, false);
  }
  assert.deepEqual(overrides, before);
  assert.deepEqual(thingCards({ status: 'loading', things: [] }), []);
});

test('ambiguous, invalid and unknown hardware never becomes qualified', () => {
  for (const status of ['invalid-override', 'ambiguous-lighting']) {
    assert.equal(thingCards(result([{ ...observation('a'), status }])).length, 0);
    const [card] = thingCards(result([{ ...observation('a'), status }]), [{ controllerId: 'mid', id: 'a' }]);
    assert.equal(card.editable, false);
    assert.equal(card.operational, false);
  }
  assert.equal(thingCards(result([observation('a'), observation('a')])).length, 0);
  assert.equal(thingCards(result([{ ...observation('a'), capability: 'unknown' }])).length, 0);
});

test('draft status changes independently of the saved observation safety verdict', () => {
  const data = result([observation('a')]);
  const [card] = thingCards(data, [{ controllerId: 'mid', id: 'a', type: 'gate' }]);
  assert.equal(card.configurationStatus, 'gate');
  assert.equal(card.safetyStatus, 'automatic-candidate');
  assert.equal(card.qualification, 'supported');
  assert.equal(data.things[0].status, 'automatic-candidate');
});

test('keyed edits preserve complete objects, other controllers and sparse settings', async () => {
  const draft = new Draft(fixture(), api());
  await draft.editThing(0, 'mid', 'a', 'disabled', false);
  draft.select(1);
  await draft.editThing(0, 'mid', 'a', 'type', 'garage-door');
  const expected = fixture();
  expected[0].devices[0].things[0].disabled = false;
  expected[0].devices[0].things[0].type = 'garage-door';
  assert.deepEqual(draft.snapshot(), expected);
  await draft.editThing(0, 'replacement', 'a', 'invert', true);
  assert.equal(draft.snapshot()[0].devices[0].things.length, 2);
  const revision = draft.revision;
  await draft.editThing(1, 'other', 'new', 'disabled', false);
  assert.equal(draft.revision, revision);
  await draft.removeController(0);
  assert.throws(() => draft.editThing(0, 'mid', 'a', 'disabled', true));
});

test('rapid Thing edits use the existing serialized queue', async () => {
  let release;
  const sent = [];
  const host = api();
  host.updatePluginConfig = async snapshot => {
    sent.push(snapshot);
    if (sent.length === 1) {
      await new Promise(resolve => {
        release = resolve;
      });
    }
  };
  const draft = new Draft(fixture(), host);
  const first = draft.editThing(0, 'mid', 'a', 'disabled', false);
  const second = draft.editThing(0, 'mid', 'a', 'invert', false);
  release();
  await Promise.all([first, second]);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent.at(-1), draft.snapshot());
});


test('large mixed inventory hides automatic lighting and shows saved exceptions, garage, blind and relay tabs without saving defaults', () => {
  const lights = Array.from({ length: 120 }, (_, i) => ({
    ...observation('l' + i), capability: i % 2 ? 'dimmable-light-capable' : 'on-off-light-capable', status: 'automatic-candidate',
  }));
  const automatic = ['blind-capable', 'relay-capable', 'unknown'].map((capability, i) => ({
    ...observation('x' + i), capability, status: capability === 'unknown' ? 'unsupported' : 'automatic-candidate',
  }));
  const overrides = [{ controllerId: 'mid', id: 'l0', disabled: true }, { controllerId: 'old-mid', id: 'missing', invert: true }];
  const before = globalThis.structuredClone(overrides);
  const cards = thingCards(result([...lights, ...automatic, observation('door')]), overrides);
  assert.deepEqual(cards.map(t => t.id).sort(), ['door', 'l0', 'missing', 'x0', 'x1'].sort());
  const defaults = thingCards(result([...lights, ...automatic, observation('door')]));
  assert.deepEqual(defaults.map(t => t.id).sort(), ['door', 'x0', 'x1'].sort());
  assert(defaults.every(t => t.editable && t.override === undefined && t.operational === false));
  const ambiguous = { ...observation('relay'), capability: 'relay-capable', status: 'ambiguous-lighting' };
  assert.equal(thingCards(result([ambiguous])).length, 0);
  assert.equal(thingCards(result([ambiguous]), [{ controllerId: 'mid', id: 'relay', disabled: true }])[0].editable, false);
  assert.deepEqual(overrides, before);
  assert.equal(thingCards({ status: 'unavailable', things: [] }, overrides).length, 2);
});

test('clearing a newly created type-only exception restores sparsity but preserves existing entries', async () => {
  const initial = fixture();
  delete initial[0].devices[0].things;
  const draft = new Draft(initial, api());
  await draft.editThing(0, 'mid', 'a', 'type', 'gate');
  await draft.editThing(0, 'mid', 'a', 'type', undefined);
  assert.deepEqual(draft.snapshot(), initial);
  await draft.editThing(1, 'other', 'a', 'type', undefined);
  assert.deepEqual(draft.snapshot()[0].devices[1].things, [{ controllerId: 'other', id: 'a' }]);
  await draft.editThing(0, 'mid', 'b', 'type', 'gate');
  await draft.editThing(0, 'mid', 'b', 'invert', false);
  await draft.editThing(0, 'mid', 'b', 'type', undefined);
  assert.deepEqual(draft.snapshot()[0].devices[0].things, [{ controllerId: 'mid', id: 'b', invert: false }]);
});


test('Thing navigation wraps and focus restoration does not scroll unrelated fields', async () => {
  const html = await readFile(new URL('../../homebridge-ui/public/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../../homebridge-ui/public/app.mjs', import.meta.url), 'utf8');
  assert.match(html, /thing-tabs .*flex-wrap: wrap/);
  assert.match(html, /thing-tabs button .*white-space: normal; overflow-wrap: anywhere/);
  assert.doesNotMatch(html, /overflow-x: auto/);
  assert.doesNotMatch(app, /scrollIntoView/);
  assert.match(app, /contains\(focused\)/);
  assert.match(app, /preventScroll: true/);
});


test('Thing presentation uses native switches, concise labels and one development notice', async () => {
  const app = await readFile(new URL('../../homebridge-ui/public/app.mjs', import.meta.url), 'utf8');
  const html = await readFile(new URL('../../homebridge-ui/public/index.html', import.meta.url), 'utf8');
  assert.match(app, /'Disable Thing'/);
  assert.match(app, /'Invert'/);
  assert.match(app, /label.className = 'hb-uix-switch'/);
  assert.match(app, /Exclude this Thing from Apple Home/);
  assert(app.includes('Reverse open/closed commands and feedback'));
  assert.match(app, /'zoneControlType', 'port'/);
  assert.doesNotMatch(app, /Saved observation safety:|Physical state unknown|toLocaleTimeString|—/);
  assert.equal(html.split('Supported garage doors, gates, blinds, relays and lights use native HomeKit controls after saving and restarting.').length, 2);
  assert.match(html, /thing-tabs .nav-link { color: #fff/);
  assert(html.includes('var(--aa-recovery-colour, inherit)'));
  assert(html.includes('.thing-recovery:hover { text-decoration: underline; }'));
  assert(html.includes('.thing-recovery:focus-visible'));
});


test('status presentation suppresses fast progress and rejects stale callbacks after warnings, failure and close', () => {
  const callbacks = [];
  const renders = [];
  const cancelled = [];
  const presenter = new DraftStatusPresentation((...args) => renders.push(args), {
    schedule(callback, delay) {
      assert.equal(delay, 300);
      callbacks.push(callback);
      return callbacks.length;
    },
    cancel(id) {
      cancelled.push(id);
    },
  });
  presenter.show('Updating draft…');
  presenter.show('Updating draft…');
  assert.equal(callbacks.length, 1);
  presenter.show('');
  callbacks[0]();
  assert(renders.every(([, progress]) => !progress));
  presenter.show('Updating draft…');
  callbacks[1]();
  assert.deepEqual(renders.at(-1), ['Updating draft...', true]);
  presenter.show('Controller 1: invalid address');
  callbacks[1]();
  assert.deepEqual(renders.at(-1), ['Controller 1: invalid address', false]);
  presenter.show('Updating draft…');
  presenter.show('Draft update failed. Cancel and reopen; do not save.');
  callbacks[2]();
  assert.match(renders.at(-1)[0], /Draft update failed/);
  presenter.show('Updating draft…');
  presenter.close();
  const count = renders.length;
  callbacks[3]();
  presenter.show('Updating draft…');
  assert.equal(renders.length, count);
  assert.equal(cancelled.length, 4);
});

test('presentation delay leaves rapid configuration dispatch and native Save safeguards immediate', async () => {
  const callbacks = [];
  const visible = [];
  const presenter = new DraftStatusPresentation((...args) => visible.push(args), {
    schedule(callback, delay) {
      assert.equal(delay, 300);
      callbacks.push(callback);
      return callbacks.length;
    }, cancel() {},
  });
  const host = api();
  let enabled = false;
  let release;
  const sent = [];
  host.enableSaveButton = () => {
    enabled = true;
  };
  host.disableSaveButton = () => {
    enabled = false;
  };
  host.updatePluginConfig = async snapshot => {
    sent.push(snapshot);
    if (sent.length === 1) {
      await new Promise(resolve => {
        release = resolve;
      });
    }
  };
  const draft = new Draft(fixture(), host, message => presenter.show(message));
  assert.equal(enabled, true);
  const first = draft.edit('debug', true);
  assert.equal(enabled, false);
  assert.equal(sent.length, 1);
  const second = draft.editThing(0, 'mid', 'a', 'disabled', false);
  assert.equal(callbacks.length, 1);
  assert(visible.every(([, progress]) => !progress));
  release();
  await Promise.all([first, second]);
  assert.equal(enabled, true);
  assert.equal(sent.length, 2);
  callbacks[0]();
  assert.deepEqual(visible.at(-1), ['', false]);
});


test('saved garage support is displayed without letting draft edits enable an unsupported observation', () => {
  const source = result([{ ...observation('a'), operational: true }]);
  assert.equal(thingCards(source)[0].operational, true);
  assert.equal(thingCards(source)[0].configurationStatus, 'garage-door (default)');
  const disabled = [{ controllerId: 'mid', id: 'a', disabled: true }];
  assert.equal(thingCards(source, disabled)[0].operational, false);
  source.things[0].operational = false;
  assert.equal(thingCards(source, [{ controllerId: 'mid', id: 'a', disabled: false }])[0].operational, false);
  source.status = 'partial'; source.things[0].operational = true;
  assert.equal(thingCards(source)[0].operational, false);
});


test('lighting tabs expose Disable, hide inversion, and permit removing a saved unsupported inversion', async () => {
  const observations = ['on-off-light-capable', 'dimmable-light-capable'].map((capability, i) => ({
    ...observation('light' + i), capability, operational: true,
  }));
  const cards = thingCards(result(observations));
  assert.equal(cards.length, 0);
  const initial = fixture();
  initial[0].devices[0].things = [{ controllerId: 'mid', id: 'light0', invert: true, type: 'gate', disabled: false }];
  const source = result([{ ...observations[0], status: 'invalid-override', operational: false }]);
  const [bad] = thingCards(source, initial[0].devices[0].things);
  const duplicate = thingCards(source, [...initial[0].devices[0].things, ...initial[0].devices[0].things])[0];
  assert.equal(duplicate.removableType, false); assert.equal(duplicate.removableInvert, false);
  assert.equal(bad.operational, false); assert.equal(bad.removableInvert, true); assert.equal(bad.removableType, true);
  const draft = new Draft(initial, api());
  await draft.editThing(0, 'mid', 'light0', 'invert', undefined);
  const expected = globalThis.structuredClone(initial); delete expected[0].devices[0].things[0].invert;
  assert.deepEqual(draft.snapshot(), expected);
  await draft.editThing(0, 'mid', 'light0', 'type', undefined);
  delete expected[0].devices[0].things[0].type;
  assert.deepEqual(draft.snapshot(), expected);
  assert.equal(thingCards(source, draft.snapshot()[0].devices[0].things)[0].operational, false);
  const app = await readFile(new URL('../../homebridge-ui/public/app.mjs', import.meta.url), 'utf8');
  assert(!app.includes('Garage/gate type'));
  assert.doesNotMatch(app, /createElement\('select'\)/);
  assert(app.includes('Remove incompatible settings'));
  assert(!app.includes('Remove incompatible inversion override'));
  assert(!app.includes('Remove incompatible type override'));
  assert(app.includes('draft.removeThingSettings(controllerKey, thing.controllerId, thing.id, removableFields)'));
  assert(app.includes('new window.MutationObserver(updateRecoveryColour)'));
  assert(app.includes('themeObserver.disconnect()'));
  assert(app.includes('contrast >= 4.5'));
  assert(app.includes('btn btn-primary'));
  assert(app.includes('remove.append(icon, \'Remove incompatible settings\')'));
});

test('lights-only state requires complete successful supported observations without exceptions', () => {
  const lights = Array.from({ length: 120 }, (_, i) => ({ ...observation('l' + i),
    capability: i % 2 ? 'dimmable-light-capable' : 'on-off-light-capable', operational: true }));
  const source = result(lights);
  assert.equal(lightsOnly(source), true); assert.deepEqual(thingCards(source), []);
  for (const status of ['unavailable', 'loading', 'partial', 'absent', 'malformed']) {
    assert.equal(lightsOnly({ ...source, status }), false);
  }
  for (const things of [[], [null], [lights[0], lights[0]], [{ ...lights[0], operational: false }],
    [observation('garage')], [{ ...lights[0], status: 'ambiguous-lighting' }]]) {
    assert.equal(lightsOnly(result(things)), false);
  }
  assert.equal(lightsOnly({ ...source, counts: { invalid: 1 } }), false);
  assert.equal(lightsOnly(source, [{ controllerId: 'mid', id: 'l0', disabled: true }]), false);
  assert.equal(lightsOnly(source, {}), false);
});

test('lighting value diagnostics preserve automatic discovery and saved safety verdicts', async () => {
  for (const capability of ['on-off-light-capable', 'dimmable-light-capable']) {
    const healthy = { ...observation('light'), capability, operational: true };
    const invalid = { ...healthy, operational: false };
    assert.equal(hasUnusableLightingValues(result([healthy])), false);
    assert.equal(lightsOnly(result([healthy])), true);
    assert.equal(hasUnusableLightingValues(result([invalid])), true);
    assert.equal(lightsOnly(result([invalid])), false);
    assert.deepEqual(thingCards(result([invalid])), []);

    const mixed = result([invalid, observation('garage')]);
    assert.equal(hasUnusableLightingValues(mixed), true);
    assert.deepEqual(thingCards(mixed).map(t => t.id), ['garage']);

    for (const status of ['excluded', 'ambiguous-lighting', 'invalid-override', 'unsupported']) {
      assert.equal(hasUnusableLightingValues(result([{ ...invalid, status }])), false);
    }
    for (const status of ['loading', 'unavailable', 'partial', 'absent', 'malformed']) {
      assert.equal(hasUnusableLightingValues({ status, things: [invalid] }), false);
    }

    const frozen = Object.freeze(result(Object.freeze([Object.freeze(invalid)])));
    assert.equal(hasUnusableLightingValues(frozen), true);
  }

  assert.equal(hasUnusableLightingValues(result([])), false);
  assert.equal(hasUnusableLightingValues(result([null])), false);
  assert.equal(hasUnusableLightingValues(result([{ ...observation('garage'), operational: false }])), false);

  const app = await readFile(new URL('../../homebridge-ui/public/app.mjs', import.meta.url), 'utf8');
  assert(app.includes('if (hasUnusableLightingValues(result))'));
  assert(app.includes('Some lights have invalid or unavailable controller values. These are not operational until valid values are reported.'));
});

test('offline invalid fields recover independently without changing saved peers', async () => {
  const initial = fixture();
  initial[0].devices[0].things[0] = { controllerId: 'mid', id: 'a', type: 'bad', invert: 'bad', disabled: true };
  const source = { status: 'unavailable', things: [] };
  const card = thingCards(source, initial[0].devices[0].things)[0];
  assert.equal(card.removableType, true); assert.equal(card.removableInvert, true);
  assert.equal(card.editable, false);
  const draft = new Draft(initial, api());
  await draft.editThing(0, 'mid', 'a', 'type', undefined);
  await draft.editThing(0, 'mid', 'a', 'invert', undefined);
  await draft.editThing(0, 'mid', 'a', 'disabled', false);
  const expected = globalThis.structuredClone(initial);
  expected[0].devices[0].things[0] = { controllerId: 'mid', id: 'a', disabled: false };
  assert.deepEqual(draft.snapshot(), expected);
  assert.equal(thingCards(source, draft.snapshot()[0].devices[0].things)[0].operational, false);
});

test('name ordering uses stable identity ties without changing saved overrides or garage types', async () => {
  const source = result([{ ...observation('z'), name: 'Alpha' }, { ...observation('a'), name: 'alpha' },
    { ...observation('b'), name: 'Beta' }]);
  const overrides = [{ controllerId: 'mid', id: 'z', type: 'gate' }, { controllerId: 'mid', id: 'a', type: 'garage-door' }];
  const before = JSON.stringify(overrides);
  assert.deepEqual(thingCards(source, overrides).map(c => c.id), ['a', 'z', 'b']);
  assert.equal(JSON.stringify(overrides), before);
  const app = await readFile(new URL('../../homebridge-ui/public/app.mjs', import.meta.url), 'utf8');
  assert(app.includes('heading.textContent = thing.name'));
  assert(app.includes('Garage Door or Gate')); assert(app.includes('Dimmable Light'));
  assert(app.includes('small text-muted mb-3'));
  assert(app.includes('Independent movement and obstruction feedback is unavailable.'));
});

test('unknown capability preserves valid saved fields without weakening explicit recovery', () => {
  const saved = [{ controllerId: 'mid', id: 'a', type: 'gate', invert: true }];
  const before = globalThis.structuredClone(saved);

  for (const status of ['loading', 'unavailable', 'absent', 'malformed', 'partial']) {
    const [card] = thingCards({ status, things: [] }, saved);
    assert.equal(card.removableType, false);
    assert.equal(card.removableInvert, false);
    assert.equal(card.operational, false);
  }

  const [unknown] = thingCards(result([
    { ...observation('a'), capability: 'unknown', status: 'unsupported' },
  ]), saved);
  assert.equal(unknown.removableType, false);
  assert.equal(unknown.removableInvert, false);

  const [garage] = thingCards(result([observation('a')]), saved);
  assert.equal(garage.removableType, false);
  assert.equal(garage.removableInvert, false);

  for (const capability of ['on-off-light-capable', 'dimmable-light-capable']) {
    const light = { ...observation('a'), capability, status: 'invalid-override' };
    const [incompatible] = thingCards(result([light]), saved);
    assert.equal(incompatible.removableType, true);
    assert.equal(incompatible.removableInvert, true);
    assert.equal(incompatible.operational, false);

    const [ambiguous] = thingCards(result([
      { ...light, status: 'ambiguous-lighting' },
    ]), saved);
    assert.equal(ambiguous.removableType, false);
    assert.equal(ambiguous.removableInvert, false);

    const [duplicate] = thingCards(result([light]), [...saved, ...saved]);
    assert.equal(duplicate.removableType, false);
    assert.equal(duplicate.removableInvert, false);

    const [nonInverted] = thingCards(result([
      { ...light, status: 'automatic-candidate' },
    ]), [{ controllerId: 'mid', id: 'a', invert: false }]);
    assert.equal(nonInverted.removableInvert, false);
  }

  const offline = { status: 'unavailable', things: [] };

  const [badType] = thingCards(offline, [
    { controllerId: 'mid', id: 'a', type: 'invalid', invert: true },
  ]);
  assert.equal(badType.removableType, true);
  assert.equal(badType.removableInvert, false);

  const [badInvert] = thingCards(offline, [
    { controllerId: 'mid', id: 'a', type: 'gate', invert: 'invalid' },
  ]);
  assert.equal(badInvert.removableType, false);
  assert.equal(badInvert.removableInvert, true);

  assert.deepEqual(saved, before);
});


test('combined recovery removes both incompatible fields in one draft update', async () => {
  const initial = fixture();
  const saved = initial[0].devices[0].things;
  saved.push({
    controllerId: 'mid', id: 'light', disabled: true, invert: true, type: 'gate',
  });
  const sent = [];
  const host = api();
  host.updatePluginConfig = async snapshot => {
    sent.push(snapshot);
  };
  const draft = new Draft(initial, host);
  const before = draft.snapshot();
  const revision = draft.revision;

  await draft.removeThingSettings(0, 'mid', 'light', ['invert', 'type']);

  const expected = globalThis.structuredClone(before);
  delete expected[0].devices[0].things[1].invert;
  delete expected[0].devices[0].things[1].type;

  assert.deepEqual(draft.snapshot(), expected);
  assert.deepEqual(initial, before);
  assert.equal(draft.revision, revision + 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], expected);

  await draft.removeThingSettings(0, 'mid', 'light', ['invert', 'type']);
  assert.equal(draft.revision, revision + 1);
  assert.equal(sent.length, 1);
});

test('single-field recovery preserves valid fields and rejects unsafe field lists', async () => {
  const initial = fixture();
  initial[0].devices[0].things[0].type = 'gate';
  const draft = new Draft(initial, api());
  const revision = draft.revision;
  const before = draft.snapshot();

  for (const invalid of [
    [], ['disabled'], ['controllerId'], ['id'], ['invert', 'disabled'],
    ['type', 'type'], 'invert', null, new Array(1),
  ]) {
    assert.throws(
      () => draft.removeThingSettings(0, 'mid', 'a', invalid),
      /Invalid Thing recovery fields/,
    );
  }

  assert.equal(draft.revision, revision);
  assert.deepEqual(draft.snapshot(), before);

  await draft.removeThingSettings(0, 'mid', 'a', ['type']);

  const expected = globalThis.structuredClone(before);
  delete expected[0].devices[0].things[0].type;
  assert.deepEqual(draft.snapshot(), expected);
  assert.equal(draft.revision, revision + 1);

  await draft.removeThingSettings(0, 'mid', 'missing', ['type']);
  assert.equal(draft.revision, revision + 1);
  assert.deepEqual(draft.snapshot(), expected);
});

test('combined recovery retains identity protections and native Save failure handling', async () => {
  const duplicate = fixture();
  duplicate[0].devices[0].things.push({
    controllerId: 'mid', id: 'a', type: 'gate',
  });
  const ambiguous = new Draft(duplicate, api());
  const before = ambiguous.snapshot();

  assert.throws(
    () => ambiguous.removeThingSettings(0, 'mid', 'a', ['invert', 'type']),
    /Ambiguous Thing override/,
  );
  assert.deepEqual(ambiguous.snapshot(), before);
  assert.equal(ambiguous.revision, 0);

  const initial = fixture();
  initial[0].devices[0].things[0].type = 'gate';
  let saveEnabled = true;
  let attempts = 0;

  const draft = new Draft(initial, {
    enableSaveButton() {
      saveEnabled = true;
    },
    disableSaveButton() {
      saveEnabled = false;
    },
    async updatePluginConfig() {
      attempts++;
      throw new Error('Host update failed');
    },
  });

  await draft.removeThingSettings(0, 'mid', 'a', ['invert', 'type']);

  assert.equal(attempts, 1);
  assert.equal(draft.failed, true);
  assert.equal(saveEnabled, false);
  assert.equal(draft.revision, 1);
  assert.equal(draft.sent, 0);
});


for (const dip of [1, 2]) {
  test('supported blind presentation and sparse draft DIP ' + dip, async () => {
    const source = result([{ ...observation('blind'), capability: 'blind-capable', operational: true, qualification: 'supported', dip }]);
    const before = globalThis.structuredClone(source);
    const card = thingCards(source)[0]; assert.equal(card.qualification, 'supported'); assert.equal(card.operational, true);
    assert.equal(card.override, undefined); assert.equal(lightsOnly(source), false); assert.deepEqual(source, before);
    assert.equal(thingCards(source, [{ controllerId: 'mid', id: 'blind', type: 'gate' }])[0].operational, false);
    const initial = fixture(); const draft = new Draft(initial, api());
    await draft.editThing(0, 'mid', 'blind', 'invert', true);
    await draft.editThing(0, 'mid', 'blind', 'disabled', true);
    assert.deepEqual(draft.snapshot()[0].devices[0].things.at(-1), { controllerId: 'mid', id: 'blind', invert: true, disabled: true });
    await draft.editThing(0, 'mid', 'blind', 'disabled', undefined);
    assert.deepEqual(draft.snapshot()[0].devices[0].things.at(-1), { controllerId: 'mid', id: 'blind', invert: true });
    await draft.editThing(0, 'mid', 'blind', 'invert', undefined);
    assert.deepEqual(draft.snapshot(), initial);
  });
}
test('blind wording exposes configuration only and preserves wrapping native switches', async () => {
  const html = await readFile(new URL('../../homebridge-ui/public/index.html', import.meta.url), 'utf8');
  const app = await readFile(new URL('../../homebridge-ui/public/app.mjs', import.meta.url), 'utf8');
  assert.match(html, /garage doors, gates, blinds, relays and lights use native HomeKit controls/);
  assert.match(app, /'blind-capable': 'Blind'/); assert.match(app, /physical position and movement feedback are unavailable/);
  assert(app.includes('const sparse = [\'blind-capable\', \'relay-capable\'].includes(thing.capability)'));
  assert(app.includes('!input.checked && sparse ? undefined : input.checked'));
  assert.doesNotMatch(app, /HoldPosition|TargetPosition|setThings|requestThingBlind/);
});

// 3D.4-R2 regression coverage: saved blind overrides across draft sessions.
function r2DraftHost(initial) {
  const sent = [];
  const host = {
    enabled: false,
    enableSaveButton() {
      this.enabled = true;
    },
    disableSaveButton() {
      this.enabled = false;
    },
    async updatePluginConfig(snapshot) {
      sent.push(globalThis.structuredClone(snapshot));
    },
  };
  return { draft: new Draft(initial, host), sent, host };
}

function r2Config(overrides) {
  const initial = fixture();
  initial[0].devices[0].things = overrides;
  return initial;
}

function r2AssertDelivered(session, expected) {
  assert.deepEqual(session.draft.snapshot(), expected);
  assert.deepEqual(session.sent.at(-1), expected);
  assert.equal(session.draft.sent, session.draft.revision);
  assert.equal(session.host.enabled, true);
}

for (const field of ['invert', 'disabled']) {
  test('R2 saved blind clears final ' + field + ' after reopening', async () => {
    const initial = r2Config([]);
    const original = globalThis.structuredClone(initial);
    const first = r2DraftHost(initial);

    await first.draft.editThing(0, 'mid', 'a', field, true);

    const saved = globalThis.structuredClone(first.sent.at(-1));
    const savedBefore = globalThis.structuredClone(saved);
    const reopened = r2DraftHost(saved);

    assert.deepEqual(saved[0].devices[0].things,
      [{ controllerId: 'mid', id: 'a', [field]: true }]);
    assert.equal(reopened.sent.length, 0);

    await reopened.draft.editThing(0, 'mid', 'a', field, undefined, true);

    r2AssertDelivered(reopened, original);
    assert.equal(reopened.sent.length, 1);
    assert.deepEqual(saved, savedBefore);
    assert.deepEqual(initial, original);
  });
}

for (const firstField of ['invert', 'disabled']) {
  test('R2 combined saved blind preserves remaining setting when clearing ' + firstField, async () => {
    const secondField = firstField === 'invert' ? 'disabled' : 'invert';
    const initial = r2Config([{ controllerId: 'mid', id: 'a', invert: true, disabled: true }]);
    const original = globalThis.structuredClone(initial);
    const session = r2DraftHost(initial);

    await session.draft.editThing(0, 'mid', 'a', firstField, undefined, true);

    const intermediate = globalThis.structuredClone(original);
    delete intermediate[0].devices[0].things[0][firstField];
    r2AssertDelivered(session, intermediate);

    await session.draft.editThing(0, 'mid', 'a', secondField, undefined, true);

    const expected = globalThis.structuredClone(original);
    expected[0].devices[0].things = [];
    r2AssertDelivered(session, expected);
    assert.equal(session.sent.length, 2);
    assert.deepEqual(initial, original);
  });
}

test('R2 online offline online lifecycle removes both saved blind exceptions', async () => {
  const controllerId = 'lab-myplace-extras';
  const initial = r2Config([]);
  initial[0].devices[1].things = [{ controllerId: 'other', id: 'blind1', type: 'gate' }];
  const original = globalThis.structuredClone(initial);
  const online = r2DraftHost(initial);
  const observed = result(['blind1', 'blind2'].map(id => ({
    ...observation(id), controllerId, capability: 'blind-capable', operational: true,
  })));

  await online.draft.editThing(0, controllerId, 'blind1', 'invert', true);
  await online.draft.editThing(0, controllerId, 'blind2', 'invert', true);
  await online.draft.editThing(0, controllerId, 'blind2', 'disabled', true);

  const firstSaved = globalThis.structuredClone(online.sent.at(-1));
  const firstSavedBefore = globalThis.structuredClone(firstSaved);
  assert.deepEqual(firstSaved[0].devices[0].things, [
    { controllerId, id: 'blind1', invert: true },
    { controllerId, id: 'blind2', invert: true, disabled: true },
  ]);

  const offline = r2DraftHost(firstSaved);
  const offlineCards = thingCards(
    { status: 'unavailable', things: [] },
    offline.draft.block().devices[0].things,
  );
  assert.equal(offlineCards.length, 2);
  assert(offlineCards.every(card => card.capability === 'unknown' && card.editable));
  assert.equal(offline.sent.length, 0);

  // Unknown capability must retain the existing conservative edit behavior.
  await offline.draft.editThing(0, controllerId, 'blind2', 'disabled', false);

  const secondSaved = globalThis.structuredClone(offline.sent.at(-1));
  assert.deepEqual(secondSaved[0].devices[0].things, [
    { controllerId, id: 'blind1', invert: true },
    { controllerId, id: 'blind2', invert: true, disabled: false },
  ]);
  assert.deepEqual(firstSaved, firstSavedBefore);

  const secondSavedBefore = globalThis.structuredClone(secondSaved);
  const recovered = r2DraftHost(secondSaved);
  const recoveredCards = thingCards(observed, recovered.draft.block().devices[0].things);
  assert.equal(recoveredCards.length, 2);
  assert(recoveredCards.every(card =>
    card.capability === 'blind-capable' && card.discoveryStatus === 'present' && card.editable));
  assert.equal(recovered.sent.length, 0);
  assert.deepEqual(recovered.draft.snapshot(), secondSavedBefore);

  for (const id of ['blind1', 'blind2']) {
    await recovered.draft.editThing(0, controllerId, id, 'invert', undefined, true);
  }

  r2AssertDelivered(recovered, original);
  assert.equal(recovered.sent.length, 2);
  assert.deepEqual(secondSaved, secondSavedBefore);
  assert.deepEqual(initial, original);
  assert(thingCards(observed, recovered.draft.block().devices[0].things)
    .every(card => card.override === undefined));
  assert.deepEqual(thingCards({ status: 'unavailable', things: [] },
    recovered.draft.block().devices[0].things), []);
});

for (const defaults of [{}, { invert: false, disabled: false }]) {
  test('R2 explicit blind clear removes saved redundant fields ' + JSON.stringify(defaults), async () => {
    const initial = r2Config([{ controllerId: 'mid', id: 'a', ...defaults }]);
    const original = globalThis.structuredClone(initial);
    const session = r2DraftHost(initial);
    const expected = globalThis.structuredClone(initial);
    expected[0].devices[0].things = [];

    await session.draft.editThing(0, 'mid', 'a', 'invert', undefined, true);

    r2AssertDelivered(session, expected);
    assert.equal(session.sent.length, 1);
    const revision = session.draft.revision;

    await session.draft.editThing(0, 'mid', 'a', 'invert', undefined, true);

    assert.equal(session.sent.length, 1);
    assert.equal(session.draft.revision, revision);
    assert.deepEqual(session.draft.snapshot(), expected);
    assert.deepEqual(initial, original);
  });
}

test('R2 scoped blind clearing preserves legacy and unknown fields defensively', async () => {
  // Exercise the Draft boundary directly. Unknown fields may make a UI card
  // non-editable; this does not authorise editing such a card.
  for (const retained of [
    { type: 'gate' },
    { future: { keep: [1, 2] } },
    { type: 'garage-door', future: null },
  ]) {
    const initial = r2Config([
      { controllerId: 'mid', id: 'a', invert: true, ...retained },
      { controllerId: 'replacement', id: 'a', invert: true, disabled: false },
    ]);
    const original = globalThis.structuredClone(initial);
    const session = r2DraftHost(initial);
    const expected = globalThis.structuredClone(initial);
    delete expected[0].devices[0].things[0].invert;

    await session.draft.editThing(0, 'mid', 'a', 'invert', undefined, true);

    r2AssertDelivered(session, expected);
    assert.equal(session.sent.length, 1);
    assert.deepEqual(initial, original);
  }
});

test('R2 same-session blind clearing restores originally absent Things collection', async () => {
  const initial = fixture();
  delete initial[0].devices[0].things;
  const original = globalThis.structuredClone(initial);
  const session = r2DraftHost(initial);

  await session.draft.editThing(0, 'mid', 'a', 'disabled', true);
  await session.draft.editThing(0, 'mid', 'a', 'disabled', undefined, true);

  r2AssertDelivered(session, original);
  assert.equal(Object.hasOwn(session.draft.block().devices[0], 'things'), false);
  assert.equal(session.sent.length, 2);
  assert.deepEqual(initial, original);
});

test('R2 generic Thing edits retain existing preservation and explicit false semantics', async () => {
  const initial = r2Config([
    { controllerId: 'mid', id: 'door', invert: true },
    { controllerId: 'mid', id: 'light', disabled: true },
    { controllerId: 'mid', id: 'unavailable', disabled: true, invert: true },
  ]);
  const original = globalThis.structuredClone(initial);
  const session = r2DraftHost(initial);

  await session.draft.editThing(0, 'mid', 'door', 'invert', undefined);
  await session.draft.editThing(0, 'mid', 'light', 'disabled', false);
  await session.draft.editThing(0, 'mid', 'unavailable', 'disabled', false);

  const expected = globalThis.structuredClone(original);
  expected[0].devices[0].things = [
    { controllerId: 'mid', id: 'door' },
    { controllerId: 'mid', id: 'light', disabled: false },
    { controllerId: 'mid', id: 'unavailable', disabled: false, invert: true },
  ];

  r2AssertDelivered(session, expected);
  assert.equal(session.sent.length, 3);
  assert.deepEqual(initial, original);
});

test('R2 discarded blind draft leaves the saved configuration unchanged on reopening', async () => {
  const saved = r2Config([]);
  const original = globalThis.structuredClone(saved);
  const abandoned = r2DraftHost(saved);

  await abandoned.draft.editThing(0, 'mid', 'a', 'invert', true);
  assert.equal(abandoned.sent.length, 1);
  assert.notDeepEqual(abandoned.draft.snapshot(), original);

  // Model Cancel by discarding the host draft and reopening the saved input.
  const reopened = r2DraftHost(saved);
  assert.deepEqual(reopened.draft.snapshot(), original);
  assert.deepEqual(saved, original);
  assert.equal(reopened.sent.length, 0);
  assert.equal(reopened.draft.revision, 0);
  assert.equal(reopened.host.enabled, true);
});
