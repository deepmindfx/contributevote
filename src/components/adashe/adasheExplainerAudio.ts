import type { AdasheLanguageCode } from "@/lib/adasheI18n";

export type ExplainerAudioMode = "checking" | "elevenlabs" | "fallback";

export type MotionCueName =
  | "scene_whoosh"
  | "shield_slam"
  | "member_pop"
  | "lock_snap"
  | "coin_drop"
  | "payout_burst"
  | "stamp_thump";

const availabilityCache = new Map<AdasheLanguageCode, boolean>();

export function getExplainerAudioUrl(lang: AdasheLanguageCode): string {
  return `/audio/adashe-explainer-${lang}.mp3`;
}

/**
 * Checks whether the pre-rendered ElevenLabs MP3 track exists on the server.
 * Caches results per language so switching back is instantaneous.
 */
export async function probeExplainerAudioTrack(lang: AdasheLanguageCode): Promise<boolean> {
  const cached = availabilityCache.get(lang);
  if (typeof cached === "boolean") {
    return cached;
  }

  try {
    const res = await fetch(getExplainerAudioUrl(lang), { method: "HEAD" });
    const contentType = res.headers.get("content-type") || "";
    // Guard against Vite/Netlify SPA fallback returning text/html 200 for missing files
    const isAudio =
      res.ok &&
      (contentType.includes("audio") ||
        contentType.includes("mpeg") ||
        contentType.includes("octet-stream"));
    availabilityCache.set(lang, isAudio);
    return isAudio;
  } catch {
    // Do not permanently cache transient network/abort errors as unavailable
    return false;
  }
}

/**
 * Crisp studio-quality Web Audio synthesizer for subtle motion chimes & foley
 * (zero external assets required; lazily unlocked on user interaction).
 */
export class ExplainerSoundEngine {
  private ctx: AudioContext | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  public unlock() {
    this.ensureContext();
  }

  public playCue(cue: MotionCueName, stepIndex = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    try {
      switch (cue) {
        case "scene_whoosh": {
          // Soft airy sine sweep
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sine";
          osc.frequency.setValueAtTime(240, now);
          osc.frequency.exponentialRampToValueAtTime(480, now + 0.16);
          gain.gain.setValueAtTime(0.001, now);
          gain.gain.linearRampToValueAtTime(0.045, now + 0.04);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.24);
          break;
        }

        case "shield_slam": {
          // Low emerald impact thump + crisp chime overtone
          const bass = ctx.createOscillator();
          const bassGain = ctx.createGain();
          bass.type = "triangle";
          bass.frequency.setValueAtTime(150, now);
          bass.frequency.exponentialRampToValueAtTime(48, now + 0.18);
          bassGain.gain.setValueAtTime(0.14, now);
          bassGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
          bass.connect(bassGain);
          bassGain.connect(ctx.destination);
          bass.start(now);
          bass.stop(now + 0.24);

          this.tone(ctx, 523.25, now + 0.03, 0.22, 0.05, "sine");
          this.tone(ctx, 783.99, now + 0.07, 0.28, 0.045, "sine");
          break;
        }

        case "member_pop": {
          // Gentle ascending pentatonic pluck for slots 1..5
          const notes = [440, 493.88, 587.33, 659.25, 783.99];
          const freq = notes[stepIndex % notes.length];
          this.tone(ctx, freq, now, 0.14, 0.045, "sine");
          break;
        }

        case "lock_snap": {
          // Crisp click + warm resolved fifth
          this.tone(ctx, 980, now, 0.05, 0.05, "triangle");
          this.tone(ctx, 587.33, now + 0.04, 0.24, 0.055, "sine");
          this.tone(ctx, 880, now + 0.09, 0.3, 0.05, "sine");
          break;
        }

        case "coin_drop": {
          // Bright crystalline coin chime climbing in pitch
          const notes = [659.25, 739.99, 880, 987.77, 1174.66];
          const freq = notes[stepIndex % notes.length];
          this.tone(ctx, freq, now, 0.16, 0.045, "sine");
          this.tone(ctx, freq * 1.5, now + 0.03, 0.14, 0.022, "triangle");
          break;
        }

        case "payout_burst": {
          // Uplifting emerald-lime major-9th sparkle arpeggio
          const chord = [523.25, 659.25, 783.99, 987.77, 1174.66];
          chord.forEach((freq, idx) => {
            this.tone(ctx, freq, now + idx * 0.055, 0.38, 0.048, "sine");
          });
          break;
        }

        case "stamp_thump": {
          // Crisp stamp punch + warm resolution
          const thud = ctx.createOscillator();
          const gain = ctx.createGain();
          thud.type = "sine";
          thud.frequency.setValueAtTime(175, now);
          thud.frequency.exponentialRampToValueAtTime(62, now + 0.12);
          gain.gain.setValueAtTime(0.11, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
          thud.connect(gain);
          gain.connect(ctx.destination);
          thud.start(now);
          thud.stop(now + 0.16);

          this.tone(ctx, 523.25, now + 0.06, 0.32, 0.04, "sine");
          this.tone(ctx, 659.25, now + 0.11, 0.36, 0.04, "sine");
          this.tone(ctx, 783.99, now + 0.16, 0.42, 0.04, "sine");
          break;
        }
      }
    } catch {
      // Ignore audio scheduling errors in restricted browser environments
    }
  }

  private tone(
    ctx: AudioContext,
    freq: number,
    startTime: number,
    duration: number,
    peakGain: number,
    type: OscillatorType
  ) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);
    gain.gain.setValueAtTime(0.0008, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  public dispose() {
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close().catch(() => undefined);
    }
    this.ctx = null;
  }
}

/**
 * Clean Web Speech synthesis fallback for narrating each scene when
 * pre-rendered ElevenLabs MP3 tracks have not been generated yet.
 */
export function speakSceneFallback(text: string, speechLang: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = speechLang;
    utterance.rate = 1.03;
    utterance.pitch = 1.0;
    utterance.volume = 0.92;

    const voices = window.speechSynthesis.getVoices();
    if (voices.length > 0) {
      const langPrefix = speechLang.split("-")[0].toLowerCase();
      const matched =
        voices.find((v) => v.lang.toLowerCase() === speechLang.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix)) ||
        voices.find((v) => v.lang.toLowerCase() === "en-ng") ||
        voices.find((v) => v.lang.toLowerCase().startsWith("en-gb")) ||
        voices.find((v) => v.lang.toLowerCase().startsWith("en"));
      if (matched) {
        utterance.voice = matched;
      }
    }

    window.speechSynthesis.speak(utterance);
  } catch {
    // Gracefully ignore blocked or unavailable speech synthesis
  }
}

export function stopSceneFallbackSpeech() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore
  }
}
