// Sound effects synthesised at startup, so the project ships no third-party audio.
const RATE = 8000;

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => data.writeInt16LE(Math.max(-1, Math.min(1, s)) * 32767 | 0, i * 2));
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const seconds = s => Math.round(s * RATE);

function tone(freqs, dur, gain = 0.25) {
  return Array.from({ length: seconds(dur) }, (_, i) => {
    const t = i / RATE;
    const env = Math.min(1, i / 80, (seconds(dur) - i) / 80); // soft edges, no clicks
    return env * gain * freqs.reduce((a, f) => a + Math.sin(2 * Math.PI * f * t), 0) / freqs.length;
  });
}

const silence = dur => new Array(seconds(dur)).fill(0);

// A 1950s double ring (two short bursts), twice, then a pause before the guest answers.
function ring() {
  const burst = [...tone([400, 450], 0.4), ...silence(0.2), ...tone([400, 450], 0.4)];
  return wav([...burst, ...silence(1.4), ...burst, ...silence(0.6)]);
}

// The plug of a switchboard cord: a short noisy click and a faint line hum.
function click() {
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const snap = Array.from({ length: seconds(0.03) }, (_, i) => noise() * 0.6 * (1 - i / seconds(0.03)));
  return wav([...snap, ...silence(0.08), ...tone([120], 0.35, 0.05), ...silence(0.2)]);
}

export const SOUNDS = { ring: ring(), click: click() };
