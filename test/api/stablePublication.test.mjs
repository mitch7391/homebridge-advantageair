import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { URL } from 'node:url';
import { assertStablePackage, assertStablePublication } from '../../dev/stable-policy.mjs';
import { assertBetaPackage } from '../../dev/beta-policy.mjs';

const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url)));
const env = {
  AA_STABLE_RELEASE_PACKAGE: 'homebridge-advantageair',
  AA_STABLE_RELEASE_VERSION: '4.0.0',
  npm_config_tag: 'latest',
  npm_config_registry: 'https://registry.npmjs.org/',
};

test('stable publication requires matching metadata, effective settings and explicit acknowledgements', () => {
  assertStablePublication(pkg, env);
  assert.throws(() => assertBetaPackage(pkg));
  for (const key of Object.keys(env)) {
    const missing = { ...env };
    delete missing[key];
    assert.throws(() => assertStablePublication(pkg, missing));
    assert.throws(() => assertStablePublication(pkg, { ...env, [key]: 'wrong' }));
  }
  assert.throws(() => assertStablePublication(pkg, { ...env, npm_config_tag: 'beta' }));
  assert.throws(() => assertStablePublication(pkg, { ...env, npm_config_registry: 'https://example.invalid/' }));
});

test('local metadata permits private packing, never private publication or wrong identity', () => {
  assertStablePackage({ ...pkg, private: true });
  assert.throws(() => assertStablePublication({ ...pkg, private: true }, env));
  const config = pkg.publishConfig;
  for (const patch of [
    { name: 'homebridge-cmd4-advantageair' }, { name: 'other' },
    ...['4.0.1', '4.0.0-beta.4', '4.0.0-rc.1', '4.0.0+build', undefined].map(version => ({ version })),
    { private: undefined }, { private: 0 }, { private: 'false' }, { publishConfig: undefined },
    ...['beta', 'next', undefined].map(tag => ({ publishConfig: { ...config, tag } })),
    { publishConfig: { tag: 'latest' } }, { publishConfig: { ...config, registry: 'https://example.invalid/' } },
  ]) {
    assert.throws(() => assertStablePackage({ ...pkg, ...patch }));
    assert.throws(() => assertStablePublication({ ...pkg, ...patch }, env));
  }
});

test('only unset or explicitly false bypass settings are allowed', () => {
  for (const key of ['npm_config_ignore_scripts', 'npm_config_force']) {
    for (const value of [true, 'true', '1', '', '0', 0, null]) {
      assert.throws(() => assertStablePublication(pkg, { ...env, [key]: value }));
    }
    for (const value of [false, 'false']) {
      assertStablePublication(pkg, { ...env, [key]: value });
    }
  }
});

test('stable guard precedes lint and validation, packing retains clean builds', () => {
  assert.equal(pkg.scripts.prepublishOnly, 'node dev/stable-policy.mjs && npm run lint && npm run check:package');
  assert.equal(pkg.scripts.prepack, 'npm run build');
});
