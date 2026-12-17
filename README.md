# Night Desk — *The Blue Widow*

**Phone a 1952 hotel switchboard, question five guests in five different voices, and name the thief before dawn.**

Night Desk is a voice-first mystery game for the Twilio Voice AI Hackathon (Track 2: The Voice-First NPC). You call a real phone number. Mabel, the night operator, picks up and patches you through to the guests. Each one has a distinct voice, a personality, a public story, and a secret. Catch the lies, connect the clues, and make your accusation to Mabel.

- Call the number on the project page, or enter your number on the web page and the hotel rings you.
- Say *"Put me through to Room 3"*, or press **1–5**. Press **0** to get back to the operator, **\*** to have Mabel read your notes.
- You have seven connections before the police arrive.

## Why it's different

Most voice agents are one bot with one voice. Night Desk is an ensemble cast on a single call, and the game stays fair:

| Problem with LLM games | What Night Desk does |
| --- | --- |
| The model invents clues or a different culprit | The case file (`src/story.js`) is the single source of truth. Characters only voice their sheet; the **engine** decides who is guilty and scores your case. |
| The model "remembers" words the caller never heard | On every ConversationRelay `interrupt`, the reply is cut at `utteranceUntilInterrupt`, so each character's memory matches what was actually said. |
| One voice for everyone | Six characters, three accents (US, UK, Australian), switched mid-call with ConversationRelay `config` messages. All accents are declared up front with `<Language>` elements. |
| Tool calls add latency | Characters emit silent inline tags (`[[clue:dismissal]]`, `[[connect:3]]`). A streaming filter strips them token by token, so speech starts with the first words and the tags never reach TTS. |
| A dead silence when something fails | LLM errors become an in-world line ("the line crackled") instead of silence. |

Other details: DTMF navigation, synthesised ring and switchboard-click sound effects (generated in code, no third-party audio), Twilio signature validation on both the webhook and the WebSocket upgrade, and a live "case board" web page that lights up clues as you find them.

## Architecture

```mermaid
flowchart LR
  Caller((Caller's phone)) -- PSTN --> Twilio[Twilio number]
  Twilio -- POST /twiml --> Server
  Server -- "TwiML: Connect / ConversationRelay + Language x3" --> Twilio
  Twilio <-- "WebSocket /relay: prompt, interrupt, dtmf / text, config, play, end" --> Server
  subgraph Server [Night Desk server - Node.js]
    Session[CallSession: speaker, per-character memory, clues, connections]
    Filter[Streaming tag filter]
    Story[(Case file: facts, clues, culprit)]
    Session --> Filter
    Story --> Session
  end
  Session -- streamed chat completion --> LLM[Any OpenAI-compatible LLM]
  Server -- Server-Sent Events --> Board[Live case board web page]
  Board -- POST /call-me --> Server
  Server -- REST: create call --> Twilio
```

1. Twilio calls `POST /twiml`. The server answers with `<Connect><ConversationRelay>`, declaring an en-US, en-GB and en-AU `<Language>`, DTMF detection, speech interruption and name hints for transcription.
2. ConversationRelay opens a WebSocket to `/relay`. Each final `prompt` goes to the current character's chat history.
3. The reply streams from the LLM through the tag filter. Spoken text goes straight back as `text` tokens (the last one carries `last: true`). Tags are collected.
4. After the reply, the engine runs the tags: `connect` plays a ring, sends a `config` with the guest's voice, and has them pick up; `operator` and `hangup` return to Mabel; `notes` reads clues from the engine; `accuse` is judged by the engine, which speaks the verdict and sends `end`.

## Run it

Requires Node.js 20 or newer.

```bash
npm install
npm test                       # 19 tests, no network needed
```

**Play offline in the terminal** (no Twilio account, no API key):

```bash
LLM_PROVIDER=mock npm start    # terminal 1
npm run simulate               # terminal 2
```

The simulator speaks the same WebSocket protocol as ConversationRelay, so it exercises the real server. With `LLM_PROVIDER=mock` the characters use canned lines; set an API key for the real game.

**Run it on a real phone number:**

1. Copy `.env.example` to `.env` and fill in an LLM key (any OpenAI-compatible endpoint: Groq, OpenAI, OpenRouter...).
2. Expose the server publicly (for example `ngrok http 8080`) and set `PUBLIC_URL` to that https address.
3. In the Twilio Console, set your number's *A call comes in* webhook to `POST {PUBLIC_URL}/twiml`.
4. Optional: set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_PHONE_NUMBER` to validate signatures and enable the *Call me* button.
5. `npm start`, open `{PUBLIC_URL}` for the case board, and call your number.

Deploying to Render: `render.yaml` is included. Docker: `docker build -t night-desk . && docker run -p 8080:8080 --env-file .env night-desk`.

## Configuration

| Variable | Purpose |
| --- | --- |
| `LLM_API_KEY` | Key for the LLM endpoint. If unset, the mock model is used. |
| `LLM_BASE_URL` | OpenAI-compatible base URL. Default `https://api.groq.com/openai/v1` (fast, which matters on a phone). |
| `LLM_MODEL` | Default `llama-3.3-70b-versatile`. |
| `PUBLIC_URL` | Public https URL of this server. Used for the WebSocket URL, sound effects and signature checks. |
| `TTS_PROVIDER` | ConversationRelay TTS provider. Default `Google`; voices are set per character in `src/story.js`. |
| `TWILIO_AUTH_TOKEN` | Turns on `X-Twilio-Signature` validation for `/twiml` and the `/relay` upgrade. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_PHONE_NUMBER` | Enable the *Call me* outbound call button. |

## Writing your own case

Everything about the mystery is in `src/story.js`: the setting, the culprit, the clues (and which are *key* evidence), and one character sheet per guest with their public story, their secret, and what makes them crack. Swap the file and you have a new game. The engine, voices and phone handling don't change.

## License

MIT. The story, characters and sound effects are original to this project.
