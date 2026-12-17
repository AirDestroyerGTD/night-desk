import test from 'node:test';
import assert from 'node:assert/strict';
import { CallSession } from '../src/session.js';
import { mockLLM } from '../src/llm.js';
import { CHARACTERS } from '../src/story.js';

function makeSession(llm = mockLLM) {
  const sent = [];
  const events = [];
  const session = new CallSession({
    llm,
    audioBaseUrl: 'https://example.test',
    send: m => sent.push(m),
    log: (event, data) => events.push({ event, data }),
    endDelayMs: 0,
  });
  return { session, sent, events };
}

const spoken = sent => sent.filter(m => m.type === 'text').map(m => m.token).join('');
const say = (s, text) => s.handle({ type: 'prompt', voicePrompt: text, last: true });

test('operator connects to a room by voice, with ring and voice switch', async () => {
  const { session, sent } = makeSession();
  await say(session, 'Put me through to room 3 please');
  assert.equal(session.speaker, 'felix');
  assert.ok(sent.some(m => m.type === 'play' && m.source.endsWith('/audio/ring.wav')));
  const config = sent.find(m => m.type === 'config' && m.language.voice === CHARACTERS.felix.voice);
  assert.ok(config, 'switches to Felix voice');
  assert.equal(config.session.ttsLanguage, 'en-US');
  assert.match(spoken(sent), /Felix Hart speaking/);
  assert.doesNotMatch(spoken(sent), /\[\[/, 'tags are never spoken');
});

test('the final token of every reply carries last:true', async () => {
  const { session, sent } = makeSession();
  await say(session, 'room 4');
  const texts = sent.filter(m => m.type === 'text');
  assert.equal(texts.at(-1).last, true);
  assert.ok(texts.slice(0, -1).some(m => m.last === false));
});

test('clues are recorded and tags stay out of speech', async () => {
  const { session, sent, events } = makeSession();
  await say(session, 'room 3');
  await say(session, 'Did you see anything during the blackout?');
  assert.ok(session.discovered.has('figure_with_candle'));
  assert.ok(events.some(e => e.event === 'clue' && e.data.clueId === 'figure_with_candle'));
  assert.doesNotMatch(spoken(sent), /clue:/);
});

test('pressing 0 returns to the operator and digits dial rooms', async () => {
  const { session } = makeSession();
  await session.handle({ type: 'dtmf', digit: '5' });
  assert.equal(session.speaker, 'ingrid');
  await session.handle({ type: 'dtmf', digit: '0' });
  assert.equal(session.speaker, 'mabel');
});

test('interruption keeps only what the caller heard', async () => {
  let release;
  const slowLLM = async function* (messages, { signal }) {
    yield 'I was in my room all night, ';
    await new Promise(r => { release = r; signal.addEventListener('abort', r); });
    if (!signal.aborted) yield 'never left once.';
  };
  const { session } = makeSession(slowLLM);
  session.speaker = 'colonel';
  const pending = say(session, 'Where were you?');
  await new Promise(r => setTimeout(r, 10));
  session.handle({ type: 'interrupt', utteranceUntilInterrupt: 'I was in my room', durationUntilInterruptMs: 500 });
  await pending;
  const last = session.histories.colonel.at(-1);
  assert.equal(last.role, 'assistant');
  assert.match(last.content, /^I was in my room\.\.\. \(interrupted/);
  assert.doesNotMatch(last.content, /never left/);
});

test('accusing the right suspect with enough clues closes the case', async () => {
  const { session, sent, events } = makeSession();
  ['bolted_door', 'dismissal', 'figure_with_candle'].forEach(c => session.discover(c));
  await say(session, 'I know who the thief is. It was Ingrid Hale.');
  const verdict = events.find(e => e.event === 'accuse');
  assert.deepEqual({ ...verdict.data }, { suspect: 'ingrid', right: true, keyFound: 3 });
  assert.match(spoken(sent), /Case closed, detective/);
  await new Promise(r => setTimeout(r, 5));
  assert.ok(sent.some(m => m.type === 'end'));
  assert.equal(session.ended, true);
});

test('a wrong accusation loses and reveals the thief', async () => {
  const { session, sent, events } = makeSession();
  await say(session, 'The thief is the colonel');
  assert.equal(events.find(e => e.event === 'accuse').data.right, false);
  assert.match(spoken(sent), /Ingrid Hale's grey cardigan/);
});

test('connections are limited before dawn', async () => {
  const { session, sent } = makeSession();
  for (let i = 0; i < 7; i++) {
    await session.handle({ type: 'dtmf', digit: String((i % 5) + 1) });
    await session.handle({ type: 'dtmf', digit: '0' });
  }
  await session.handle({ type: 'dtmf', digit: '1' });
  assert.equal(session.speaker, 'mabel');
  assert.match(spoken(sent), /last line I can ring/);
});

test('notes are read back from the engine, not invented', async () => {
  const { session, sent } = makeSession();
  session.discover('dismissal');
  await say(session, 'Mabel, read me my notes');
  assert.match(spoken(sent), /dismiss her secretary/);
});

test('an LLM failure is spoken as a crackle instead of silence', async () => {
  const broken = async function* () { throw new Error('boom'); };
  const { session, sent } = makeSession(broken);
  await say(session, 'hello?');
  assert.match(spoken(sent), /line crackled/);
});
