import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from './captions.js';

const cue = { id: 'a', start: 1, end: 3, words: [{ text: 'one', start: 1, end: 1.5 }, { text: 'two', start: 1.6, end: 2.2 }, { text: 'three', start: 2.3, end: 3 }] };
const ordered = (c) => c.words.every((w, i) => w.end >= w.start && (!i || w.start >= c.words[i - 1].start));

test('typo fix keeps timings', () => {
  const next = C.editText(cue, 'one too three');
  assert.equal(C.cueText(next), 'one too three');
  assert.equal(next.words[1].start, 1.6);
});
test('inserted and removed words keep neighbours', () => {
  const more = C.editText(cue, 'one and a two three');
  assert.equal(C.cueText(more), 'one and a two three');
  assert.ok(ordered(more));
  assert.equal(more.words.at(-1).start, 2.3);
  const less = C.editText(cue, 'one three');
  assert.equal(less.words[1].start, 2.3);
});
test('line breaks and emptying', () => {
  assert.equal(C.cueText(C.editText(cue, 'one two\nthree')), 'one two\nthree');
  assert.equal(C.editText(cue, '').words.length, 0);
});
test('split, merge, retime', () => {
  const [a, b] = C.split([cue], 'a', 1.55);
  assert.deepEqual([C.cueText(a), C.cueText(b)], ['one', 'two three']);
  assert.equal(C.mergeNext([a, b], 'a')[0].words.length, 3);
  const moved = C.retime(cue, 5, 7);
  assert.equal(moved.words[0].start, 5);
  assert.equal(moved.words.at(-1).end, 7);
});
test('no overlap when dragging', () => {
  const other = { id: 'b', start: 4, end: 5, words: [] };
  assert.deepEqual(C.fitRange([cue, other], 'a', 3.5, 5.5, 10, 'move'), [2, 4]);
  assert.deepEqual(C.fitRange([cue, other], 'a', 1, 4.5, 10, 'end'), [1, 4]);
  assert.equal(C.addCue([cue], 2, 10), null);
  assert.equal(C.addCue([cue], 8, 10).cue.end, 10);
});
test('time parsing', () => {
  assert.equal(C.parseTime('1:02.500'), 62.5);
  assert.equal(C.parseTime('x'), null);
  assert.equal(C.formatTime(62.5), '1:02.500');
});
