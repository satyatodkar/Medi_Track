// In-app preview of the reminder sounds. The same sounds are generated as WAV files for
// Android notifications by scripts/patch-android.mjs (keep the two in step).
let audioContext = null;
// The voice reminder is a recording (public/sounds), also copied into the Android app as res/raw.
const VOICE_FILE = 'sounds/meditrack_voice.wav';
let voiceAudio = null;

function tone(t, start, freq, length, decay) {
  const x = t - start;
  if (x < 0 || x > length) return 0;
  const attack = Math.min(1, x / 0.01);
  return attack * Math.exp(-x * decay) * (Math.sin(2 * Math.PI * freq * x) + 0.35 * Math.sin(4 * Math.PI * freq * x));
}

const SOUNDS = {
  chime: {
    seconds: 3.2,
    sample: t => {
      let s = 0;
      for (const offset of [0, 1.6]) {
        s += tone(t, offset + 0.00, 659.25, 1.2, 3.2);
        s += tone(t, offset + 0.22, 783.99, 1.2, 3.2);
        s += tone(t, offset + 0.44, 1046.5, 1.4, 2.6);
      }
      return s;
    }
  },
  alert: {
    seconds: 5.2,
    sample: t => {
      const cycle = t % 0.65;
      const freq = Math.floor(t / 0.65) % 2 === 0 ? 988 : 1319;
      if (cycle > 0.42) return 0;
      const env = Math.min(1, cycle / 0.01) * Math.min(1, (0.42 - cycle) / 0.02);
      const w = 2 * Math.PI * freq * cycle;
      return env * (Math.sin(w) + 0.45 * Math.sin(3 * w) + 0.25 * Math.sin(5 * w));
    }
  },
  // "Phone's default sound" cannot be played from the web view; a short ding stands in for it.
  default: {
    seconds: 1.2,
    sample: t => tone(t, 0, 880, 1.0, 4) + tone(t, 0.18, 1174.66, 1.0, 4)
  }
};

export function playReminderSound(style = 'voice') {
  try {
    if (style === 'voice') {
      voiceAudio?.pause();
      voiceAudio = new Audio(VOICE_FILE);
      voiceAudio.play().catch(() => { /* blocked until the user taps the page */ });
      if (navigator.vibrate) navigator.vibrate([200, 120, 200]);
      return true;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    audioContext = audioContext || new AudioCtx();
    if (audioContext.state === 'suspended') audioContext.resume();
    const sound = SOUNDS[style] || SOUNDS.chime;
    const rate = audioContext.sampleRate;
    const count = Math.round(sound.seconds * rate);
    const buffer = audioContext.createBuffer(1, count, rate);
    const data = buffer.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < count; i++) { data[i] = sound.sample(i / rate); peak = Math.max(peak, Math.abs(data[i])); }
    if (peak > 0) for (let i = 0; i < count; i++) data[i] *= 0.9 / peak;
    const source = audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContext.destination);
    source.start();
    if (navigator.vibrate) navigator.vibrate([200, 120, 200]);
    return true;
  } catch {
    return false;
  }
}
