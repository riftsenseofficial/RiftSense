import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dangerLine, nameMatcher, sellFor, sellPhrase, splitForVoice, winConditionLine, type DangerSnapshot, type OwnedItem } from '../../src/engine/coach/coachLines.ts';

const re = nameMatcher(['Mortal Reminder', 'Infinity Edge', 'Edge', 'Zed', 'Lee Sin', 'Elder Dragon']);

test('Serbian lines: item and champion names go to the English voice', () => {
  assert.deepEqual(splitForVoice('Sledeći item: Mortal Reminder, protivnici se mnogo leče (Lee Sin i Zed).', 'sr', re), [
    { text: 'Sledeći item:', lang: 'sr' },
    { text: 'Mortal Reminder', lang: 'en' },
    { text: ', protivnici se mnogo leče (', lang: 'sr' },
    { text: 'Lee Sin', lang: 'en' },
    { text: 'i', lang: 'sr' },
    { text: 'Zed', lang: 'en' },
  ]);
  // Longest name first; not inside another word; English lines stay whole.
  assert.deepEqual(splitForVoice('Infinity Edge', 'sr', re), [{ text: 'Infinity Edge', lang: 'en' }]);
  assert.deepEqual(splitForVoice('Zedovi', 'sr', re), [{ text: 'Zedovi', lang: 'sr' }]);
  assert.equal(splitForVoice('Next item: Mortal Reminder.', 'en', re).length, 1);
});

const item = (id: number, slot: number, gold: number, o: Partial<OwnedItem> = {}): OwnedItem => ({ id, name: `I${id}`, gold, slot, boots: false, ...o });

test('sell only when all 6 slots are full: the cheapest item that is not boots or plan', () => {
  const five = [item(1, 0, 3000), item(2, 1, 3100), item(3, 2, 1100, { boots: true }), item(4, 3, 450), item(5, 4, 2900)];
  assert.equal(sellFor(five, new Set()), null);
  const six = [...five, item(6, 5, 1300), item(3340, 6, 0)];
  assert.deepEqual(sellFor(six, new Set()), { id: 4, name: 'I4', refund: 315 });
  assert.equal(sellFor(six, new Set([4]))?.id, 6, 'plan items are kept');
  assert.equal(sellPhrase('sr', 'Doran', 'Zhonya'), 'Slotovi su puni: prodaj Doran za Zhonya.');
});

const snap = (o: Partial<DangerSnapshot> = {}): DangerSnapshot => ({
  meAlive: true, meHpPct: 0.2, losingHp: true, myLevel: 7, myItemGold: 3000,
  opponent: { champion: 'Zed', level: 9, itemGold: 3100, dead: false }, ...o,
});

test('danger: low HP while losing HP and the lane opponent is ahead, as a fact', () => {
  assert.equal(dangerLine('sr', snap()), '20 posto HP-a. Zed je 2 nivoa iznad tebe.');
  assert.equal(dangerLine('en', snap({ opponent: { champion: 'Zed', level: 7, itemGold: 4000, dead: false } })), '20 percent HP. Zed has better items.');
  assert.equal(dangerLine('sr', snap({ meHpPct: 0.5 })), null);
  assert.equal(dangerLine('sr', snap({ losingHp: false })), null, 'recalled / healing: quiet');
  assert.equal(dangerLine('sr', snap({ opponent: { champion: 'Zed', level: 7, itemGold: 3200, dead: false } })), null, 'not ahead');
  assert.equal(dangerLine('sr', snap({ opponent: { champion: 'Zed', level: 9, itemGold: 3100, dead: true } })), null);
  for (const l of [dangerLine('sr', snap()), dangerLine('en', snap())]) assert.doesNotMatch(l!, /povuci|bježi|vrati|retreat|run|back/i);
});

test('win condition: who scales better, only when the gap is real', () => {
  assert.equal(winConditionLine('sr', 3.8, 2.9), 'Vaš sastav jača kasnije: skaliranje 3,8 prema 2,9. Njihov tim je jači rano.');
  assert.equal(winConditionLine('en', 2.5, 3.5), 'Their team scales better: 3.5 to 2.5. You are stronger early.');
  assert.equal(winConditionLine('sr', 3.1, 3.0), null);
});
