/** Nada berikutnya selalu naik. Dalam Hz, detik mulai, dan lamanya. */
type Note = [frequency: number, start: number, length: number];

const tunes: Record<"incoming" | "ringing", { notes: Note[]; every: number; volume: number }> = {
  /** Dering panggilan masuk. */
  incoming: {
    notes: [
      [587, 0, 0.18],
      [784, 0.2, 0.18],
      [988, 0.4, 0.4],
      [784, 0.9, 0.18],
      [988, 1.1, 0.5],
    ],
    every: 2.6,
    volume: 0.25,
  },
  /** Nada tunggu selama belum diangkat. */
  ringing: { notes: [[440, 0, 1]], every: 4, volume: 0.08 },
};

/**
 * Berbunyi berulang sampai fungsi yang dikembalikan dipanggil. Dibuat langsung, jadi tidak perlu
 * file suara. Di browser, baru terdengar kalau halamannya pernah diklik.
 */
export function ring(name: keyof typeof tunes): () => void {
  const { notes, every, volume } = tunes[name];
  const context = new AudioContext();

  function play() {
    for (const [frequency, start, length] of notes) {
      const from = context.currentTime + start;
      const sound = context.createOscillator();
      const loudness = context.createGain();
      sound.frequency.value = frequency;
      // Naik dan turun perlahan, supaya tidak berbunyi "klik".
      loudness.gain.setValueAtTime(0, from);
      loudness.gain.linearRampToValueAtTime(volume, from + 0.02);
      loudness.gain.setValueAtTime(volume, from + length - 0.02);
      loudness.gain.linearRampToValueAtTime(0, from + length);
      sound.connect(loudness).connect(context.destination);
      sound.start(from);
      sound.stop(from + length);
    }
  }

  play();
  const timer = setInterval(play, every * 1000);
  return () => {
    clearInterval(timer);
    context.close();
  };
}
