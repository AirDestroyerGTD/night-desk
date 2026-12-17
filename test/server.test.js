import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createServer, twilioSignature } from '../src/server.js';

function listen(env) {
  const server = createServer({ LLM_PROVIDER: 'mock', ...env });
  return new Promise(resolve => server.listen(0, () => resolve({ server, port: server.address().port })));
}

test('serves TwiML with ConversationRelay and every cast accent', async () => {
  const { server, port } = await listen({ PUBLIC_URL: 'https://desk.example' });
  const res = await fetch(`http://localhost:${port}/twiml`, { method: 'POST', body: '' });
  const xml = await res.text();
  server.close();
  assert.equal(res.status, 200);
  assert.match(xml, /<ConversationRelay url="wss:\/\/desk\.example\/relay"/);
  for (const code of ['en-US', 'en-GB', 'en-AU']) assert.match(xml, new RegExp(`<Language code="${code}"`));
  assert.match(xml, /dtmfDetection="true"/);
});

test('rejects unsigned requests when an auth token is set', async () => {
  const { server, port } = await listen({ TWILIO_AUTH_TOKEN: 'secret', PUBLIC_URL: 'https://desk.example' });
  const bad = await fetch(`http://localhost:${port}/twiml`, { method: 'POST', body: 'CallSid=CA1' });
  const sig = twilioSignature('secret', 'https://desk.example/twiml', { CallSid: 'CA1' });
  const good = await fetch(`http://localhost:${port}/twiml`, { method: 'POST', body: 'CallSid=CA1', headers: { 'X-Twilio-Signature': sig, 'Content-Type': 'application/x-www-form-urlencoded' } });
  server.close();
  assert.equal(bad.status, 403);
  assert.equal(good.status, 200);
});

test('serves synthesised sound effects as WAV', async () => {
  const { server, port } = await listen({});
  const res = await fetch(`http://localhost:${port}/audio/ring.wav`);
  const buf = Buffer.from(await res.arrayBuffer());
  server.close();
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
});

test('a full call over the WebSocket: connect, question, hang up', async () => {
  const { server, port } = await listen({});
  const ws = new WebSocket(`ws://localhost:${port}/relay`);
  const received = [];
  ws.on('message', m => received.push(JSON.parse(m)));
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ type: 'setup', callSid: 'CA123', from: '+15550000000' }));
  ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'Connect me to room 4', last: true }));
  await new Promise(r => setTimeout(r, 200));
  ws.send(JSON.stringify({ type: 'prompt', voicePrompt: 'Tell me about the door', last: true }));
  await new Promise(r => setTimeout(r, 200));
  ws.close();
  server.close();
  const speech = received.filter(m => m.type === 'text').map(m => m.token).join('');
  assert.match(speech, /Have they found my necklace/);
  assert.match(speech, /connecting door to Room 5/);
  assert.ok(received.some(m => m.type === 'config'));
});
