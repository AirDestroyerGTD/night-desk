import { CASE, CHARACTERS, CLUES, ROOMS, systemPromptFor } from './story.js';
import { TagFilter } from './tagfilter.js';

const TTS_PROVIDER = process.env.TTS_PROVIDER || 'Google';
const MAX_TURNS_IN_CONTEXT = 24;

// One phone call. Receives ConversationRelay messages, sends replies through `send`.
export class CallSession {
  constructor({ send, llm, audioBaseUrl = '', log = () => {}, endDelayMs }) {
    this.send = send;
    this.llm = llm;
    this.audioBaseUrl = audioBaseUrl;
    this.log = log;
    this.endDelayMs = endDelayMs;
    this.speaker = 'mabel';
    this.histories = Object.fromEntries(Object.keys(CHARACTERS).map(id => [id, []]));
    this.discovered = new Set();
    this.connections = 0;
    this.reply = null; // { controller, spoken, character }
    this.ended = false;
    this.outOfTime = false;
    this.histories.mabel.push({ role: 'assistant', content: CHARACTERS.mabel.greeting });
  }

  async handle(msg) {
    if (this.ended) return;
    switch (msg.type) {
      case 'setup':
        this.callSid = msg.callSid;
        this.log('setup', { callSid: msg.callSid, from: msg.from });
        break;
      case 'prompt':
        if (msg.last) await this.onCallerSpoke(msg.voicePrompt || '');
        break;
      case 'interrupt':
        this.onInterrupt(msg.utteranceUntilInterrupt || '');
        break;
      case 'dtmf':
        await this.onDigit(msg.digit);
        break;
      case 'error':
        this.log('relay-error', msg.description);
        break;
      default:
        break;
    }
  }

  async onCallerSpoke(text) {
    if (!text.trim()) return;
    this.cancelReply();
    const history = this.histories[this.speaker];
    if (history.at(-1)?.role === 'assistant' && !history.at(-1).content.trim()) history.pop();
    this.log('caller', { to: this.speaker, text });
    this.histories[this.speaker].push({ role: 'user', content: text });
    await this.generateReply();
  }

  // The caller talked over us. Keep only what they actually heard, so the
  // character doesn't "remember" saying words that were cut off.
  onInterrupt(heard) {
    const r = this.reply;
    this.cancelReply();
    const history = this.histories[r?.character ?? this.speaker];
    const last = history.at(-1);
    if (last?.role === 'assistant') {
      last.content = heard.trim() ? `${heard.trim()}... (interrupted by the caller)` : '(interrupted by the caller before speaking)';
    }
    this.log('interrupt', { heard });
  }

  async onDigit(digit) {
    this.log('dtmf', digit);
    if (this.speaker === 'mabel' && ROOMS[digit]) return this.connect(Number(digit));
    if (this.speaker !== 'mabel' && digit === '0') return this.backToOperator('Switchboard again. Who shall I ring next?');
    if (digit === '*') return this.readNotes();
  }

  cancelReply() {
    if (this.reply) {
      this.reply.controller.abort();
      this.reply = null;
    }
  }

  async generateReply() {
    const character = this.speaker;
    const controller = new AbortController();
    const reply = { controller, character, spoken: '' };
    this.reply = reply;
    const history = this.histories[character];
    const messages = [
      { role: 'system', content: systemPromptFor(character, this.discovered) },
      ...history.slice(-MAX_TURNS_IN_CONTEXT),
    ];
    const filter = new TagFilter();
    const actions = [];
    let held = null; // last text chunk, held back so the final one can carry last:true
    const emit = text => {
      if (!text) return;
      if (held !== null) this.sendText(held, false);
      held = text;
      reply.spoken += text;
    };
    const onTags = tags => {
      for (const tag of tags) {
        if (tag.name === 'clue') this.discover(tag.arg);
        else actions.push(tag);
      }
    };

    history.push({ role: 'assistant', content: '' });
    const entry = history.at(-1);
    try {
      for await (const chunk of this.llm(messages, { signal: controller.signal })) {
        if (controller.signal.aborted) return;
        const { text, tags } = filter.push(chunk);
        emit(text);
        onTags(tags);
        entry.content = reply.spoken;
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      this.log('llm-error', err.message);
      emit(character === 'mabel' ? "Sorry dear, the line crackled. Could you say that again?" : 'Sorry, the line is terrible. What was that?');
    }
    if (controller.signal.aborted) return;
    const tail = filter.flush();
    emit(tail.text);
    if (held !== null) this.sendText(held, true);
    entry.content = reply.spoken + actions.map(a => ` [[${a.name}${a.arg ? ':' + a.arg : ''}]]`).join('');
    if (!entry.content.trim()) history.pop();
    this.reply = null;
    this.log('reply', { from: character, text: reply.spoken.trim(), actions });
    for (const action of actions) await this.runAction(action);
  }

  async runAction({ name, arg }) {
    if (name === 'connect' && this.speaker === 'mabel') return this.connect(Number(arg));
    if (name === 'operator') return this.backToOperator('Switchboard again. Who shall I ring next?');
    if (name === 'hangup') return this.backToOperator('Well! They hung up on you. Shall I try someone else?');
    if (name === 'notes') return this.readNotes();
    if (name === 'accuse' && this.speaker === 'mabel') return this.accuse(arg);
  }

  discover(clueId) {
    if (!CLUES[clueId] || this.discovered.has(clueId)) return;
    this.discovered.add(clueId);
    this.log('clue', { clueId, total: this.discovered.size });
  }

  async connect(room) {
    const id = ROOMS[room];
    if (!id) return;
    if (this.connections >= CASE.maxConnections) {
      this.outOfTime = true;
      return this.say('mabel', "I'm sorry, dear, that's the last line I can ring. The police car is pulling up. Who is your thief?");
    }
    this.connections++;
    this.playSound('ring');
    this.switchVoice(id);
    this.speaker = id;
    const c = CHARACTERS[id];
    const isReturn = this.histories[id].length > 0;
    const greeting = isReturn ? `${c.name} again. What now?` : c.greeting;
    this.histories[id].push({ role: 'assistant', content: greeting });
    this.sendText(greeting, true);
    this.log('connected', { room, character: id, connections: this.connections });
    this.log('reply', { from: id, text: greeting, actions: [] });
  }

  async backToOperator(line) {
    this.playSound('click');
    this.switchVoice('mabel');
    this.speaker = 'mabel';
    const left = CASE.maxConnections - this.connections;
    const extra = left <= 2 && left > 0 ? ` You've time for ${left === 1 ? 'one more call' : 'two more calls'} before the police arrive.` : '';
    await this.say('mabel', line + extra);
  }

  async readNotes() {
    const notes = [...this.discovered].map(id => CLUES[id].text);
    const line = notes.length
      ? `Here's what you've got so far. ${notes.join(' ')}`
      : "Your notebook's empty so far, dear. Try asking the guests where they were when the lights went out.";
    await this.say('mabel', line);
  }

  async accuse(suspect) {
    if (!CHARACTERS[suspect] || suspect === 'mabel') return;
    const keyFound = [...this.discovered].filter(id => CLUES[id].key).length;
    const right = suspect === CASE.culprit;
    let verdict;
    if (right && keyFound >= 3) {
      verdict = `Ingrid Hale. And with what you've found, the sergeant agrees. They've just found the Blue Widow sewn into the lining of her grey cardigan. She went through the connecting door by candlelight while Mrs. Lindqvist was in the bath. Case closed, detective. That was brilliant.`;
    } else if (right) {
      verdict = `Ingrid Hale. You're right, as it happens, they found the necklace in her cardigan lining. But you had only ${keyFound} solid ${keyFound === 1 ? 'clue' : 'clues'}, so the sergeant is calling it a lucky guess. Still, case closed.`;
    } else {
      const name = CHARACTERS[suspect].name;
      verdict = `${name}? Oh dear. The sergeant just found the Blue Widow sewn into Ingrid Hale's grey cardigan. The secretary slipped through the connecting door by candlelight. Better luck next time, detective.`;
    }
    this.log('accuse', { suspect, right, keyFound });
    await this.say('mabel', verdict);
    this.endCall({ suspect, right, keyFound });
  }

  endCall(result) {
    this.ended = true;
    const words = this.histories.mabel.at(-1)?.content.split(/\s+/).length || 20;
    const delay = this.endDelayMs ?? Math.min(30000, 1500 + words * 380);
    setTimeout(() => this.send({ type: 'end', handoffData: JSON.stringify({ reason: 'case-closed', ...result }) }), delay);
  }

  async say(character, text) {
    if (this.speaker !== character) {
      this.switchVoice(character);
      this.speaker = character;
    }
    this.histories[character].push({ role: 'assistant', content: text });
    this.sendText(text, true);
    this.log('reply', { from: character, text, actions: [] });
  }

  switchVoice(id) {
    const c = CHARACTERS[id];
    this.log('speaker', { character: id });
    this.send({
      type: 'config',
      language: { code: c.lang, ttsProvider: TTS_PROVIDER, voice: c.voice },
      session: { ttsLanguage: c.lang },
    });
  }

  playSound(name) {
    if (!this.audioBaseUrl) return;
    this.send({ type: 'play', source: `${this.audioBaseUrl}/audio/${name}.wav`, loop: 1, preemptible: false, interruptible: false });
  }

  sendText(token, last) {
    this.send({ type: 'text', token, last, interruptible: true, preemptible: false });
  }
}
