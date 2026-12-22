import test from 'node:test';
import assert from 'node:assert/strict';
import { fromMatch, history, review } from '../../src/engine/tftReview.ts';

const raw = { metadata: { match_id: 'A' }, info: { queue_id: 1100, game_datetime: 123,
  participants: [{ puuid: 'other', placement: 1 }, { puuid: 'me', placement: 5, gold_left: 20, level: 8 }] } };
const a = fromMatch(raw, 'me');
test('keeps only personal finish metrics', () => {
  assert.deepEqual(a, { id: 'A', time: 123, place: 5, gold: 20, level: 8 });
});
test('rejects missing players and other queues', () => {
  assert.throws(() => fromMatch(raw, 'wrong'));
  assert.throws(() => fromMatch({...raw, info:{...raw.info,queue_id:1090}}, 'me'));
});
test('rejects invalid entries', () => {
  for (const x of [{place:9},{place:0},{level:NaN},{gold:-1},{time:0}])
    assert.throws(() => history([{...a,...x}]));
});
test('deduplicates, sorts and flags bottom four only', () => {
  const b = {...a,id:'B',place:4,time:222};
  const r = review([a,b,a]);
  assert.deepEqual(r?.recent,[b,a]);
  assert.equal(r?.average,4.5);
  assert.equal(r?.top,1);
  assert.deepEqual(r?.flagged,[a]);
});
test('empty and rolling windows', () => {
  assert.equal(review([]),null);
  const rows = history(Array.from({length:105},(_,i)=>({...a,id:String(i),time:i+1,place:1})));
  assert.equal(rows.length,100);
  assert.equal(review(rows)?.wins,20);
});
