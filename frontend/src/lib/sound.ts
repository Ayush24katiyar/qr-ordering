// Hinglish: kitchen ke new-order beep ke liye chhota Web Audio helper.
// Kya nahi karna: AudioContext module load pe mat banao — browser autoplay block karta hai.
// Pehle user gesture pe unlockAudio() call karo, phir hi playNewOrderBeep() awaaz karegi.

let audioCtx: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const Ctor = window.AudioContext;
    if (!Ctor) return null;
    try {
      audioCtx = new Ctor();
    } catch {
      // Audio device hi nahi hai to chup rehna theek hai.
      return null;
    }
  }
  return audioCtx;
}

/** User click/tap pe call karo. True matlab audio ready hai. */
export function unlockAudio(): boolean {
  const ctx = getContext();
  if (!ctx) return false;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {
      // Resume fail ho to next gesture pe phir try hoga.
    });
  }
  return true;
}

export function isAudioUnlocked(): boolean {
  return audioCtx !== null && audioCtx.state === "running";
}

/** Do-tone "ding-dong" — naya order aane pe kitchen board se call hota hai. */
export function playNewOrderBeep(): void {
  const ctx = getContext();
  if (!ctx) return;
  const start = () => {
    const tones = [880, 1174.66];
    tones.forEach((freq, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = ctx.currentTime + index * 0.22;
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, at);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.22);
    });
  };
  if (ctx.state === "suspended") {
    void ctx
      .resume()
      .then(start)
      .catch(() => {
        // Autoplay blocked — flash banner phir bhi dikhega.
      });
  } else {
    start();
  }
}
