// Streaming chat completions from any OpenAI-compatible endpoint
// (OpenAI, Groq, OpenRouter, Together, Ollama, Gemini's OpenAI endpoint...).

export function createLLM(env = process.env) {
  if (env.LLM_PROVIDER === 'mock' || !env.LLM_API_KEY) return mockLLM;
  return openAICompatible({
    baseUrl: env.LLM_BASE_URL || 'https://api.groq.com/openai/v1',
    apiKey: env.LLM_API_KEY,
    model: env.LLM_MODEL || 'llama-3.3-70b-versatile',
  });
}

export function openAICompatible({ baseUrl, apiKey, model }) {
  return async function* stream(messages, { signal } = {}) {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages, stream: true, temperature: 0.7, max_tokens: 220 }),
    });
    if (!res.ok || !res.body) throw new Error(`LLM HTTP ${res.status}: ${await res.text().catch(() => '')}`);
    const decoder = new TextDecoder();
    let pending = '';
    for await (const bytes of res.body) {
      pending += decoder.decode(bytes, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        const data = line.replace(/^data:\s*/, '').trim();
        if (!data || data === '[DONE]' || !line.startsWith('data:')) continue;
        const delta = JSON.parse(data).choices?.[0]?.delta?.content;
        if (delta) yield delta;
      }
    }
  };
}

// Deterministic stand-in used by tests and the offline simulator. It understands just
// enough of the game to drive every code path without a network or an API key.
export async function* mockLLM(messages, { signal } = {}) {
  const system = messages[0].content;
  const user = (messages.at(-1)?.content || '').toLowerCase();
  const isMabel = system.includes('You are Mabel Fitch');
  let reply;
  const room = user.match(/room\s*(\d)/);
  if (isMabel && /notes|learned|so far/.test(user)) reply = '[[notes]]';
  else if (isMabel && /(thief|did it|accuse|guilty)/.test(user)) {
    const who = ['colonel', 'dolly', 'felix', 'vera', 'ingrid'].find(n => user.includes(n) || (n === 'ingrid' && user.includes('hale')));
    reply = who ? `Understood, I'll note that down. [[accuse:${who}]]` : 'Oh my. Who do you say it was?';
  } else if (isMabel && room) reply = `Ringing Room ${room[1]} for you now. [[connect:${room[1]}]]`;
  else if (isMabel) reply = 'Which room would you like, dear?';
  else if (/operator|goodbye|bye/.test(user)) reply = 'Goodbye then. [[operator]]';
  else if (system.includes('You are Felix Hart') && /see|saw|hear/.test(user)) reply = 'Well, I did see a woman in a grey cardigan with a candle, near Room 4. [[clue:figure_with_candle]]';
  else if (system.includes('You are Vera Lindqvist') && /door/.test(user)) reply = 'My hall door was bolted! Only the connecting door to Room 5 was open. [[clue:bolted_door]]';
  else reply = 'I really could not say.';
  for (const piece of reply.match(/.{1,6}/gs)) {
    if (signal?.aborted) return;
    await new Promise(r => setTimeout(r, 2));
    yield piece;
  }
}
