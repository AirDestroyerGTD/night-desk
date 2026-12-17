import { CHARACTERS } from './story.js';

const escapeXml = s => String(s).replace(/[<>&'"]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[ch]));

// TwiML that hands the call to ConversationRelay. Every accent used by the cast is declared
// up front with a <Language> element, so switching voices mid-call is instant.
export function conversationRelayTwiml({ wsUrl, ttsProvider = 'Google' }) {
  const mabel = CHARACTERS.mabel;
  const langs = new Map();
  for (const c of Object.values(CHARACTERS)) if (!langs.has(c.lang)) langs.set(c.lang, c.voice);
  langs.set(mabel.lang, mabel.voice);
  const languageTags = [...langs]
    .map(([code, voice]) => `      <Language code="${code}" ttsProvider="${ttsProvider}" voice="${voice}" transcriptionProvider="Deepgram" speechModel="nova-3-general"/>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="/call-ended">
    <ConversationRelay url="${escapeXml(wsUrl)}"
      welcomeGreeting="${escapeXml(mabel.greeting)}"
      welcomeGreetingInterruptible="speech"
      language="${mabel.lang}" ttsLanguage="${mabel.lang}" transcriptionLanguage="en-US"
      ttsProvider="${ttsProvider}" voice="${mabel.voice}"
      interruptible="speech" dtmfDetection="true"
      hints="Pembrey,Colonel,Dolly,Reyes,Felix,Hart,Vera,Lindqvist,Ingrid,Hale,Mabel,cardigan,sapphire,Blue Widow">
${languageTags}
    </ConversationRelay>
  </Connect>
  <Say>The switchboard has closed. Thank you for calling the Halloway Hotel.</Say>
</Response>`;
}
