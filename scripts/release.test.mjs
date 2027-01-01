import assert from 'node:assert/strict'
import test from 'node:test'
import { bumpVersion, normalizeVersion, parseLatestVersion, validateVersion } from './release.mjs'

test('normalizeVersion trims whitespace and strips a single leading v', () => {
  assert.equal(normalizeVersion('  v0.26.0  '), '0.26.0')
  assert.equal(normalizeVersion('0.26.0'), '0.26.0')
  assert.equal(normalizeVersion('vv0.26.0'), 'v0.26.0')
})

test('parseLatestVersion picks the first strict semver tag and ignores prereleases', () => {
  const tags = ['web@v0.26.0-rc.1', 'web@v0.25.2', 'web@v0.25.1'].join('\n')
  assert.equal(parseLatestVersion(tags, 'web'), '0.25.2')
  assert.equal(parseLatestVersion('', 'web'), null)
  assert.equal(parseLatestVersion('web@v0.26.0-beta.1\n', 'web'), null)
})

test('bumpVersion increments patch, minor, and major and zeros lower segments', () => {
  assert.equal(bumpVersion('0.31.2', 'patch'), '0.31.3')
  assert.equal(bumpVersion('0.31.2', 'minor'), '0.32.0')
  assert.equal(bumpVersion('0.31.2', 'major'), '1.0.0')
  assert.equal(bumpVersion(null, 'patch'), '0.0.1')
  assert.equal(bumpVersion(null, 'minor'), '0.1.0')
  assert.equal(bumpVersion(null, 'major'), '1.0.0')
})

test('validateVersion validates semver format and rejects existing tags', () => {
  const existing = new Set(['web@v0.25.2'])
  assert.equal(validateVersion('0.26.0', existing, 'web'), true)
  assert.equal(validateVersion('v0.26.0', existing, 'web'), true)
  assert.equal(validateVersion('0.26', existing, 'web'), 'Must be X.Y.Z (e.g. 0.26.0)')
  assert.equal(validateVersion('abc', existing, 'web'), 'Must be X.Y.Z (e.g. 0.26.0)')
  assert.equal(validateVersion('vv0.26.0', existing, 'web'), 'Must be X.Y.Z (e.g. 0.26.0)')
  assert.equal(validateVersion('v0.25.2', existing, 'web'), 'Tag web@v0.25.2 already exists')
})
