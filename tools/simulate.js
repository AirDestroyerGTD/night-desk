// Play Night Desk in the terminal without a phone or a Twilio account.
// It connects to the server's WebSocket exactly like ConversationRelay does,
// so you exercise the real server code. Type what you would say; type a single
// digit to press a key; Ctrl+C to hang up.
//
//   npm start            (in one terminal, with LLM_API_KEY set, or LLM_PROVIDER=mock)
//   npm run simulate     (in another)
import readline from 'node:readline';
import WebSocket from 'ws';

const url = process.argv[2] || 'ws://localhost:8080/relay';
const ws = new WebSocket(url);
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
let voice = 'en-US-Neural2-F';
let line = '';

ws.on('open', () => {
  console.log('\n[Ringing the Halloway Hotel...]\n');
  console.log("Mabel: Halloway Hotel switchboard, Mabel speaking. Oh, you must be the insurance investigator. Who shall I ring for you first? Room 4 is Mrs. Lindqvist, the lady who was robbed.\n");
  ws.send(JSON.stringify({ type: 'setup', callSid: 'CAsimulated', from: '+15550000000', direction: 'inbound' }));
  rl.setPrompt('You: ');
  rl.prompt();
});

ws.on('message', raw => {
  const msg = JSON.parse(raw);
  if (msg.type === 'config') voice = msg.language?.voice || voice;
  if (msg.type === 'play') console.log(`  [sound: ${msg.source.split('/').pop()}]`);
  if (msg.type === 'text') {
    line += msg.token;
    if (msg.last) {
      console.log(`${voice.padEnd(16)} > ${line.trim()}\n`);
      line = '';
      rl.prompt();
    }
  }
  if (msg.type === 'end') {
    console.log('[The line goes quiet. Call ended.]', msg.handoffData);
    process.exit(0);
  }
});

rl.on('line', input => {
  const text = input.trim();
  if (/^[0-9*#]$/.test(text)) ws.send(JSON.stringify({ type: 'dtmf', digit: text }));
  else if (text) ws.send(JSON.stringify({ type: 'prompt', voicePrompt: text, lang: 'en-US', last: true }));
});

ws.on('close', () => { console.log('[Disconnected]'); process.exit(0); });
ws.on('error', err => { console.error('Could not reach the server:', err.message); process.exit(1); });
