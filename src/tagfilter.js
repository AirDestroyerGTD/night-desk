// Streaming filter that separates spoken text from silent control tags like [[connect:3]].
// LLM tokens arrive in arbitrary pieces ("[[con", "nect:3]] Hi"), so we buffer only
// what could still turn out to be a tag and release everything else immediately.

const TAG_RE = /^\[\[([a-z_]+)(?::([a-z0-9_]+))?\]\]/i;
const MAX_TAG_LEN = 40;

export class TagFilter {
  constructor() {
    this.buffer = '';
  }

  // Returns { text, tags } for this chunk. `text` is safe to speak now.
  push(chunk) {
    this.buffer += chunk;
    let text = '';
    const tags = [];
    while (this.buffer.length) {
      const start = this.buffer.indexOf('[');
      if (start === -1) {
        text += this.buffer;
        this.buffer = '';
        break;
      }
      text += this.buffer.slice(0, start);
      this.buffer = this.buffer.slice(start);
      const m = this.buffer.match(TAG_RE);
      if (m) {
        tags.push({ name: m[1].toLowerCase(), arg: m[2]?.toLowerCase() });
        this.buffer = this.buffer.slice(m[0].length);
        continue;
      }
      if (this.couldBecomeTag(this.buffer)) break; // wait for more tokens
      // A lone "[" that is not a tag: speak it and move on.
      text += this.buffer[0];
      this.buffer = this.buffer.slice(1);
    }
    return { text, tags };
  }

  // Call at the end of the stream. Anything left is not a valid tag; drop bracket noise.
  flush() {
    const rest = this.buffer.replace(/\[\[[^\]]*$/, '');
    this.buffer = '';
    return { text: rest, tags: [] };
  }

  couldBecomeTag(s) {
    if (s.length > MAX_TAG_LEN) return false;
    if (s === '[') return true;
    return /^\[\[[a-z_]*(?::[a-z0-9_]*)?\]?$/i.test(s);
  }
}

// Collapse whitespace left behind where tags were removed.
export function tidySpeech(text) {
  return text.replace(/\s+([.,!?;:])/g, '$1').replace(/[ \t]{2,}/g, ' ');
}
