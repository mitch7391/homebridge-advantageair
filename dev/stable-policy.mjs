import assert from 'node:assert/strict';
import fs from 'node:fs';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

export const stableVersion = '4.0.0';

export function assertStablePackage(manifest) {
  assert.equal(manifest.name, 'homebridge-advantageair');
  assert.equal(manifest.version, stableVersion);
  assert.equal(typeof manifest.private, 'boolean');
  assert.equal(manifest.publishConfig?.tag, 'latest', 'The default publication tag must be latest.');
  assert.equal(manifest.publishConfig?.registry, 'https://registry.npmjs.org/', 'Unexpected publication registry.');
}

// Packing checks metadata only. Publishing requires independent approval.
export function assertStablePublication(manifest, env) {
  assertStablePackage(manifest);
  assert.equal(manifest.private, false, 'Publication disabled: private remains true.');
  assert.equal(env.AA_STABLE_RELEASE_PACKAGE, manifest.name, 'Explicit standalone package acknowledgement required.');
  for (const key of ['npm_config_ignore_scripts', 'npm_config_force']) {
    assert.ok(env[key] === undefined || env[key] === false || env[key] === 'false', `Prohibited publication bypass: ${key}`);
  }
  assert.equal(env.AA_STABLE_RELEASE_VERSION, manifest.version, 'Explicit release-version acknowledgement required.');
  assert.equal(env.npm_config_tag, 'latest', 'Pass --tag latest explicitly.');
  assert.equal(env.npm_config_registry, manifest.publishConfig.registry, 'Pass --registry https://registry.npmjs.org/ explicitly.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assertStablePublication(manifest, process.env);
}
