import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { CallSession } from './session.js';
import { createLLM } from './llm.js';
import { conversationRelayTwiml } from './twiml.js';
import { SOUNDS } from './audio.js';
import { CLUES, CHARACTERS } from './story.js';

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

// Twilio signs each request with HMAC-SHA1(authToken, url + sorted POST params).
export function twilioSignature(authToken, url, params = {}) {
  const data = Object.keys(params).sort().reduce((acc, k) => acc + k + params[k], url);
  return crypto.createHmac('sha1', authToken).update(Buffer.from(data, 'utf-8')).digest('base64');
}

function signatureOk(authToken, url, params, header) {
  if (!authToken) return true; // validation disabled (local development)
  if (!header) return false;
  const expected = Buffer.from(twilioSignature(authToken, url, params));
  const got = Buffer.from(header);
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}

const readBody = req => new Promise((resolve, reject) => {
  let body = '';
  req.on('data', c => { body += c; if (body.length > 1e5) req.destroy(); });
  req.on('end', () => resolve(body));
  req.on('error', reject);
});

export function createServer(env = process.env) {
  const llm = createLLM(env);
  const publicUrl = (env.PUBLIC_URL || `http://localhost:${env.PORT || 8080}`).replace(/\/$/, '');
  const wsUrl = publicUrl.replace(/^http/, 'ws') + '/relay';
  const authToken = env.TWILIO_AUTH_TOKEN;
  const boardClients = new Set();
  const recentCalls = new Map(); // phone number -> last outbound call time

  const broadcast = (event, data) => {
    const line = `data: ${JSON.stringify({ event, data, at: Date.now() })}\n\n`;
    for (const res of boardClients) res.write(line);
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, publicUrl);
    try {
      if (req.method === 'POST' && url.pathname === '/twiml') {
        const params = Object.fromEntries(new URLSearchParams(await readBody(req)));
        if (!signatureOk(authToken, publicUrl + req.url, params, req.headers['x-twilio-signature'])) {
          res.writeHead(403).end('bad signature');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/xml' }).end(conversationRelayTwiml({ wsUrl, ttsProvider: env.TTS_PROVIDER || 'Google' }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/call-ended') {
        res.writeHead(200, { 'Content-Type': 'text/xml' }).end('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
        return;
      }
      if (req.method === 'POST' && url.pathname === '/call-me') {
        const { to } = JSON.parse((await readBody(req)) || '{}');
        const result = await placeOutboundCall({ env, to, publicUrl, recentCalls });
        res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
        return;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/audio/')) {
        const sound = SOUNDS[path.basename(url.pathname, '.wav')];
        if (!sound) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': sound.length, 'Cache-Control': 'public, max-age=86400' }).end(sound);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ event: 'hello', data: { clues: CLUES, cast: Object.fromEntries(Object.entries(CHARACTERS).map(([id, c]) => [id, { name: c.name, room: c.room ?? 0 }])), phone: env.TWILIO_PHONE_NUMBER || '' } })}\n\n`);
        boardClients.add(res);
        req.on('close', () => boardClients.delete(res));
        return;
      }
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(fs.readFileSync(path.join(PUBLIC_DIR, 'index.html')));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/health') {
        res.writeHead(200).end('ok');
        return;
      }
      res.writeHead(404).end('not found');
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500).end('error');
    }
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, publicUrl);
    if (url.pathname !== '/relay' || !signatureOk(authToken, wsUrl + url.search, {}, req.headers['x-twilio-signature'])) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
  });

  wss.on('connection', ws => {
    const callId = crypto.randomUUID().slice(0, 8);
    const log = (event, data) => {
      console.log(JSON.stringify({ call: callId, event, data }));
      broadcast(event, data);
    };
    const session = new CallSession({
      llm,
      audioBaseUrl: publicUrl,
      log,
      send: msg => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); },
    });
    broadcast('call-started', { callId });
    ws.on('message', raw => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      session.handle(msg).catch(err => log('session-error', err.message));
    });
    ws.on('close', () => { session.cancelReply(); broadcast('call-ended', { callId }); });
  });

  return server;
}

// Lets a judge trigger a call to their own phone from the web page.
async function placeOutboundCall({ env, to, publicUrl, recentCalls }) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_PHONE_NUMBER: from } = env;
  if (!sid || !token || !from) return { ok: false, error: 'Outbound calling is not configured on this server.' };
  if (!/^\+[1-9]\d{7,14}$/.test(String(to || ''))) return { ok: false, error: 'Use international format, for example +14155550100.' };
  const last = recentCalls.get(to) || 0;
  if (Date.now() - last < 120000) return { ok: false, error: 'Please wait two minutes between calls.' };
  recentCalls.set(to, Date.now());
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls.json`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: to, From: from, Url: `${publicUrl}/twiml` }),
  });
  const body = await res.json().catch(() => ({}));
  return res.ok ? { ok: true, sid: body.sid } : { ok: false, error: body.message || `Twilio error ${res.status}` };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const port = Number(process.env.PORT || 8080);
  createServer().listen(port, () => console.log(`Night Desk listening on :${port}`));
}
