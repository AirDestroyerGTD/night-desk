# Devpost submission — Twilio Voice AI Hackathon (Track 2: The Voice-First NPC)

**Project name:** Night Desk — The Blue Widow

**Tagline:** Phone a 1952 hotel switchboard, question five guests in five voices, and name the thief before dawn.

**Repository:** https://github.com/AirDestroyerGTD/night-desk

## Inspiration

Old radio dramas and party mystery games are built on voices: the pompous colonel, the nervous salesman, the cool secretary who says one word too many. We wanted a phone call that feels like stepping into one of those stories, where the characters react to what you say and can actually be caught out.

## What it does

You call a real phone number. Mabel, the night operator of the Halloway Hotel, answers and patches you through to the guests. A sapphire necklace vanished during a twenty-minute blackout, the victim's door was bolted, and the police arrive at dawn: you have seven connections.

Every guest has a distinct voice and accent, a public story, a secret, and something that makes them crack. Confront the singer with what the salesman saw and she gives up her alibi. Ask the secretary to describe the night, and she mentions the corridor was "pitch black", which is odd for someone who claims to have slept through it. When you are ready, tell Mabel who did it. The game judges your case and Mabel tells you how it ends.

Say "put me through to Room 3" or press 1 to 5. Press 0 for the operator, or star to hear your notes. A live case board web page lights up each clue as you find it, and its "Call me" button has the hotel ring your phone.

## How we built it

- **Twilio ConversationRelay** handles speech recognition, text-to-speech, interruptions and DTMF. Our Node.js server talks to it over a WebSocket.
- **An ensemble cast on one call.** All three accents (US, UK, Australian) are declared up front with `<Language>` elements. Switching characters sends a ConversationRelay `config` message with that guest's voice, after a synthesised ring or switchboard click (a `play` message). The sound effects are generated in code, so no third-party audio.
- **The engine owns the truth.** The case file holds the facts, the clues and the culprit. The LLM only voices character sheets; it never decides what is true or who is guilty. The verdict and the notebook come from the engine, so the game is fair and can't be talked into a different ending.
- **Silent inline tags instead of tool calls.** Characters append tags such as `[[clue:dismissal]]` or `[[connect:3]]`. A streaming filter strips them token by token, so speech starts with the first words and tags never reach the voice.
- **Interrupt-aware memory.** When the caller talks over a character, we cut that character's memory at ConversationRelay's `utteranceUntilInterrupt`. They remember only what you actually heard.
- **Any OpenAI-compatible LLM**, streamed. We default to a fast hosted Llama model because latency matters more than anything on a phone line.
- **Built to be trusted:** Twilio signature validation on the webhook and on the WebSocket upgrade, 19 automated tests, and a terminal simulator that speaks the ConversationRelay protocol, so the whole game can be played and tested without a phone.

## Challenges we ran into

- Keeping characters honest. Early versions happily invented clues. Moving every fact into the engine and giving each character a sheet of what they know, what they hide and what breaks them fixed it.
- Tags split across tokens (`[[con` + `nect:3]]`) had to be held back without delaying normal speech. The filter releases text the moment it can't be the start of a tag.
- Making a phone call feel like a cast instead of one bot: per-character memory, voices and greetings, plus ring and click sounds to mark each transfer.

## Accomplishments we're proud of

A complete, replayable mystery you can solve in about five minutes on any phone, with a fair, engine-judged ending and characters that can be caught in a lie.

## What we learned

On a phone, every design decision is about turn-taking: short replies, interruptions that really stop speech, and memory that matches what the caller heard.

## What's next

More cases, since the whole story lives in one file; a two-player mode where a friend plays a suspect; and Spanish and Portuguese casts using ConversationRelay's language switching.

## Built with

twilio, conversationrelay, node.js, websockets, llm, groq, javascript, server-sent-events

## Phone number

(to fill in: the Twilio number, in E.164 format)

## Testing instructions for judges

Call the number above, or open the case board link and use "Call me". Try asking Mabel to put you through to Room 4, then ask Mrs. Lindqvist how a thief could have got in.

---

# Demo video script (under 3 minutes)

| Time | Picture | Sound |
| --- | --- | --- |
| 0:00–0:12 | Title card "Night Desk — The Blue Widow", then the case board | Voice-over: "A necklace vanished in a blackout. You have one phone line and until dawn." |
| 0:12–0:25 | A phone dialing the number; the board shows Mabel live | Mabel answers: "Halloway Hotel switchboard, Mabel speaking..." |
| 0:25–0:55 | Board: Room 4 lights up, a clue appears | "Put me through to Room 4." Ring. Vera, British, about the bolted door and the connecting door. |
| 0:55–1:25 | Room 3, then the caller cuts in mid-sentence | Felix, nervous, describes the woman with the candle. Show an interruption that really stops him. |
| 1:25–1:50 | Room 2 | Confront Dolly; she admits the stairwell alibi. |
| 1:50–2:15 | Room 5 | Ingrid, Australian, lets slip "pitch black". Point it out; she gets flustered. |
| 2:15–2:35 | Board: verdict stamp | "Mabel, it was Ingrid Hale." The verdict is read. |
| 2:35–2:55 | Architecture diagram from the README | Voice-over: ConversationRelay, per-character voices with config, engine-owned truth, interrupt-aware memory. |
