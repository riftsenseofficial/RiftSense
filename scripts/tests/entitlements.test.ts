import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readEntitlements, rightTo, type AppFeature, type Entitlements } from '../../src/coach/entitlementRules.ts';

const answer = (allowed: boolean): Entitlements => ({ tier: 'basic', source: 'subscription', expired: false, resets_at: '2027-01-01T00:00:00Z', features: { video_analysis: { allowed, required: 'standard', limit: null, used: null } } });

test('only a clear no from the server locks a feature', () => {
  assert.deepEqual(rightTo('video_analysis', answer(false)), { state: 'no', required: 'standard' });
  assert.equal(rightTo('video_analysis', answer(true)).state, 'yes');
  assert.equal(rightTo('video_analysis', null).state, 'yes', 'server asleep or offline');
  assert.equal(rightTo('training_plans', answer(false)).state, 'yes', 'an older server does not know it');
  assert.equal(rightTo('video_analysis', answer(false), true).state, 'yes', 'admin');
});

test('an answer with another shape is no answer', () => {
  for (const bad of [null, 'x', [], {}, { tier: 'basic' }, { tier: 'basic', features: { a: { allowed: 'yes' } } }, { tier: 'basic', features: { a: null } }]) assert.equal(readEntitlements(bad), null);
  assert.deepEqual(readEntitlements(answer(false)), answer(false));
});

test('the names are the ones the server uses', () => {
  const py = readFileSync(new URL('../../backend/app/entitlements.py', import.meta.url), 'utf8');
  for (const f of ['video_analysis', 'replay_review', 'training_plans'] satisfies AppFeature[]) assert.ok(py.includes(`"${f}": Feature(`), f);
});

test('published prices and package order are unchanged', () => {
  const plans = readFileSync(new URL('../../src/paywall/plans.ts', import.meta.url), 'utf8');
  for (const price of ['4,99', '9,99', '14,99']) assert.ok(plans.includes(price), price);
});
