import test from 'node:test';
import assert from 'node:assert/strict';
import { TagFilter } from '../src/tagfilter.js';

function run(chunks) {
  const f = new TagFilter();
  let text = '';
  const tags = [];
  for (const c of chunks) {
    const r = f.push(c);
    text += r.text;
    tags.push(...r.tags);
  }
  text += f.flush().text;
  return { text, tags };
}

test('strips a tag split across many chunks', () => {
  const r = run(['Ringing Room 3 ', 'for you now. [', '[con', 'nect:', '3]', ']']);
  assert.equal(r.text, 'Ringing Room 3 for you now. ');
  assert.deepEqual(r.tags, [{ name: 'connect', arg: '3' }]);
});

test('handles several tags and text after a tag', () => {
  const r = run(['I saw her. [[clue:figure_with_candle]] Then I ran. [[operator]]']);
  assert.equal(r.text, 'I saw her.  Then I ran. ');
  assert.deepEqual(r.tags.map(t => t.name), ['clue', 'operator']);
  assert.equal(r.tags[0].arg, 'figure_with_candle');
});

test('speaks a bracket that is not a tag', () => {
  const r = run(['Room [4] was locked', ' [sic].']);
  assert.equal(r.text, 'Room [4] was locked [sic].');
  assert.deepEqual(r.tags, []);
});

test('releases text before a possible tag immediately', () => {
  const f = new TagFilter();
  assert.equal(f.push('Hello [[').text, 'Hello ');
  assert.equal(f.push('notes]]').tags[0].name, 'notes');
});

test('drops an unfinished tag at the end of the stream', () => {
  const r = run(['Goodbye. [[oper']);
  assert.equal(r.text, 'Goodbye. ');
});
