#!/usr/bin/env node
/**
 * CollectiPay Adashe — ElevenLabs Multilingual Voiceover Generator
 *
 * Generates studio-quality narration MP3 tracks for the interactive
 * AdasheHowItWorksVideo component across all 5 Nigerian languages:
 *   public/audio/adashe-explainer-{en,ha,yo,ig,pcm}.mp3
 *
 * Synthesizes each of the 5 scenes with `previous_text` / `next_text` prosody
 * continuity, measures exact MPEG-1 Layer III frame durations, inserts a crisp
 * silent breath pause between scenes, stitches one clean MP3 per language, and
 * writes exact per-language scene timestamps back into `adasheExplainerScripts.json`
 * so animations & subtitles stay millisecond-locked to the voiceover!
 *
 * Usage:
 *   ELEVENLABS_API_KEY=sk_... node scripts/generate-adashe-elevenlabs-audio.mjs
 *
 * Or place ELEVENLABS_API_KEY (and optional ELEVENLABS_VOICE_ID / per-language
 * ELEVENLABS_VOICE_ID_EN, _HA, _YO, _IG, _PCM) in gitignored `.env.local`.
 *
 * Flags:
 *   --lang=en,ha,yo,ig,pcm   Only generate specific language(s)
 *   --voice-id=<id>          Override ElevenLabs voice ID for all languages
 *   --model=<model_id>       Override model (default: eleven_multilingual_v2)
 *   --force                  Regenerate even if MP3 already exists
 *   --no-timings             Do not update scene timings in adasheExplainerScripts.json
 *   --dry-run                Print exact scripts & targets without calling API
 *   --list-voices            Fetch and print available voices on your account
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const SCRIPTS_JSON_PATH = path.join(
  ROOT_DIR,
  "src",
  "components",
  "adashe",
  "adasheExplainerScripts.json"
);
const OUTPUT_DIR = path.join(ROOT_DIR, "public", "audio");

// Warm, clear, expressive studio narrator ("Chris" premade multilingual voice)
// Override via ELEVENLABS_VOICE_ID or per-language ELEVENLABS_VOICE_ID_<LANG>
const DEFAULT_VOICE_ID = "iP95p4xoKVk53GoZ742B";
const DEFAULT_MODEL_ID = "eleven_multilingual_v2";
const SUPPORTED_LANGS = ["en", "ha", "yo", "ig", "pcm"];

// MPEG-1 Layer III (44.1kHz, 128kbps) constants
const MPEG1_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MPEG1_SAMPLE_RATES = [44100, 48000, 32000, 0];
const INTER_SCENE_SILENCE_FRAMES = 18; // ~0.47s natural breath pause (18 * 1152 / 44100)

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function parseArgs(argv) {
  const opts = {
    langs: [...SUPPORTED_LANGS],
    voiceId: "",
    modelId: "",
    force: false,
    writeTimings: true,
    dryRun: false,
    listVoices: false,
  };

  for (const arg of argv) {
    if (arg === "--force") {
      opts.force = true;
    } else if (arg === "--no-timings") {
      opts.writeTimings = false;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--list-voices") {
      opts.listVoices = true;
    } else if (arg.startsWith("--lang=")) {
      const requested = arg
        .slice("--lang=".length)
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const invalid = requested.filter((l) => !SUPPORTED_LANGS.includes(l));
      if (invalid.length > 0) {
        throw new Error(
          `Unsupported language(s): ${invalid.join(", ")}. Supported: ${SUPPORTED_LANGS.join(", ")}`
        );
      }
      opts.langs = requested;
    } else if (arg.startsWith("--voice-id=")) {
      opts.voiceId = arg.slice("--voice-id=".length).trim();
    } else if (arg.startsWith("--model=")) {
      opts.modelId = arg.slice("--model=".length).trim();
    }
  }

  return opts;
}

function resolveVoiceIdForLang(lang, cliVoiceId) {
  if (cliVoiceId) return cliVoiceId;
  const perLangEnv = process.env[`ELEVENLABS_VOICE_ID_${lang.toUpperCase()}`];
  if (perLangEnv && perLangEnv.trim()) return perLangEnv.trim();
  if (process.env.ELEVENLABS_VOICE_ID && process.env.ELEVENLABS_VOICE_ID.trim()) {
    return process.env.ELEVENLABS_VOICE_ID.trim();
  }
  return DEFAULT_VOICE_ID;
}

/**
 * Extracts valid MPEG-1 Layer III audio frames from an MP3 buffer (stripping
 * ID3v2/ID3v1 tags and Xing/Info metadata frames) and returns clean audio bytes
 * plus exact duration in seconds.
 */
function extractMpegAudioFrames(buf) {
  let offset = 0;

  // Skip leading ID3v2 header if present
  if (buf.length >= 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    const id3Size =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f);
    offset = 10 + id3Size;
  }

  // Exclude trailing ID3v1 tag if present
  let end = buf.length;
  if (end >= 128 && buf[end - 128] === 0x54 && buf[end - 127] === 0x41 && buf[end - 126] === 0x47) {
    end -= 128;
  }

  const chunks = [];
  let durationSec = 0;
  let sampleHeader = null;

  while (offset + 4 <= end) {
    // Sync word: 11 set bits (0xFF followed by 0xE0 mask)
    if (buf[offset] !== 0xff || (buf[offset + 1] & 0xe0) !== 0xe0) {
      offset += 1;
      continue;
    }

    const versionBits = (buf[offset + 1] >> 3) & 0x03; // 3 = MPEG1
    const layerBits = (buf[offset + 1] >> 1) & 0x03; // 1 = Layer III
    const bitrateIdx = (buf[offset + 2] >> 4) & 0x0f;
    const sampleRateIdx = (buf[offset + 2] >> 2) & 0x03;
    const padding = (buf[offset + 2] >> 1) & 0x01;

    if (
      versionBits !== 3 ||
      layerBits !== 1 ||
      bitrateIdx === 0 ||
      bitrateIdx === 15 ||
      sampleRateIdx === 3
    ) {
      offset += 1;
      continue;
    }

    const bitrateKbps = MPEG1_BITRATES[bitrateIdx];
    const sampleRate = MPEG1_SAMPLE_RATES[sampleRateIdx];
    const frameLength = Math.floor((144000 * bitrateKbps) / sampleRate) + padding;

    if (frameLength <= 4 || offset + frameLength > end) {
      break;
    }

    const frameSlice = buf.subarray(offset, offset + frameLength);
    // Skip Xing / Info VBR metadata frame so concatenated durations decode accurately
    const isMetaFrame =
      frameSlice.includes(Buffer.from("Xing")) || frameSlice.includes(Buffer.from("Info"));

    if (!isMetaFrame) {
      if (!sampleHeader) {
        sampleHeader = Buffer.from(frameSlice.subarray(0, 4));
      }
      chunks.push(frameSlice);
      durationSec += 1152 / sampleRate;
    }

    offset += frameLength;
  }

  return {
    framesBuffer: Buffer.concat(chunks),
    durationSec,
    sampleHeader,
  };
}

/**
 * Creates a clean silent MPEG-1 Layer III frame sequence matching the exact
 * bitrate/sample-rate/channel header of the synthesized audio.
 */
function createSilentMpegFrames(sampleHeader, frameCount) {
  if (!sampleHeader || frameCount <= 0) {
    return { buffer: Buffer.alloc(0), durationSec: 0 };
  }
  const bitrateIdx = (sampleHeader[2] >> 4) & 0x0f;
  const sampleRateIdx = (sampleHeader[2] >> 2) & 0x03;
  const bitrateKbps = MPEG1_BITRATES[bitrateIdx] || 128;
  const sampleRate = MPEG1_SAMPLE_RATES[sampleRateIdx] || 44100;

  // Build an unpadded silent frame with identical header (clearing padding & CRC bits)
  const cleanHeader = Buffer.from(sampleHeader);
  cleanHeader[1] = cleanHeader[1] | 0x01; // protection_bit = 1 (no CRC)
  cleanHeader[2] = cleanHeader[2] & ~0x02; // padding = 0

  const frameLen = Math.floor((144000 * bitrateKbps) / sampleRate);
  const silentFrame = Buffer.alloc(frameLen, 0);
  cleanHeader.copy(silentFrame, 0);

  const buffers = [];
  for (let i = 0; i < frameCount; i += 1) {
    buffers.push(silentFrame);
  }
  return {
    buffer: Buffer.concat(buffers),
    durationSec: (frameCount * 1152) / sampleRate,
  };
}

async function listAvailableVoices(apiKey) {
  const res = await fetch("https://api.elevenlabs.io/v1/voices", {
    headers: { "xi-api-key": apiKey },
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`ElevenLabs /v1/voices failed (${res.status}): ${errText}`);
  }
  const data = await res.json();
  const voices = Array.isArray(data.voices) ? data.voices : [];
  console.log(`\nFound ${voices.length} ElevenLabs voice(s):\n`);
  for (const voice of voices) {
    const labels = voice.labels ? Object.values(voice.labels).join(", ") : "";
    console.log(`  ${voice.voice_id}  —  ${voice.name}${labels ? ` (${labels})` : ""}`);
  }
  console.log("");
}

async function synthesizeSegment({ apiKey, voiceId, modelId, text, previousText, nextText }) {
  const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
    voiceId
  )}?output_format=mp3_44100_128`;

  const payload = {
    text,
    model_id: modelId,
    voice_settings: {
      stability: 0.48,
      similarity_boost: 0.78,
      style: 0.35,
      use_speaker_boost: true,
    },
  };
  if (previousText) payload.previous_text = previousText;
  if (nextText) payload.next_text = nextText;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`ElevenLabs TTS failed (${response.status}): ${detail}`);
  }

  return Buffer.from(await response.arrayBuffer());
}

async function main() {
  loadEnvFile(path.join(ROOT_DIR, ".env.local"));
  loadEnvFile(path.join(ROOT_DIR, ".env"));

  const opts = parseArgs(process.argv.slice(2));
  const apiKey = (process.env.ELEVENLABS_API_KEY || "").trim();
  const modelId = opts.modelId || process.env.ELEVENLABS_MODEL_ID || DEFAULT_MODEL_ID;

  if (opts.listVoices) {
    if (!apiKey) {
      console.error("Missing ELEVENLABS_API_KEY in environment or .env.local.");
      process.exit(1);
    }
    await listAvailableVoices(apiKey);
    return;
  }

  if (!fs.existsSync(SCRIPTS_JSON_PATH)) {
    throw new Error(`Explainer scripts file not found: ${SCRIPTS_JSON_PATH}`);
  }

  const scriptsData = JSON.parse(fs.readFileSync(SCRIPTS_JSON_PATH, "utf8"));

  console.log("CollectiPay Adashe — ElevenLabs Explainer Audio Generator");
  console.log(`Model:      ${modelId}`);
  console.log(`Output dir: ${path.relative(ROOT_DIR, OUTPUT_DIR)}`);
  console.log(`Languages:  ${opts.langs.join(", ")}\n`);

  if (!opts.dryRun && !apiKey) {
    console.error("ERROR: ELEVENLABS_API_KEY is not set.");
    console.error(
      "Add ELEVENLABS_API_KEY=your_key to .env.local (never commit it) or pass it via env."
    );
    console.error(
      "Tip: run with --dry-run to preview the 5-scene scripts without calling ElevenLabs."
    );
    process.exit(1);
  }

  let timingsUpdated = false;

  for (const lang of opts.langs) {
    const langPack = scriptsData.languages?.[lang];
    if (!langPack || !Array.isArray(langPack.scenes) || langPack.scenes.length === 0) {
      console.warn(`[skip] No 5-scene script found for language "${lang}".`);
      continue;
    }

    const voiceId = resolveVoiceIdForLang(lang, opts.voiceId);
    const outFile = path.join(OUTPUT_DIR, `adashe-explainer-${lang}.mp3`);

    if (opts.dryRun) {
      console.log(
        `--- [${lang.toUpperCase()}] -> ${path.relative(ROOT_DIR, outFile)} (voice: ${voiceId}) ---`
      );
      langPack.scenes.forEach((scene, i) => {
        console.log(`  Scene ${i + 1}: ${scene.narration}`);
      });
      console.log("");
      continue;
    }

    if (fs.existsSync(outFile) && !opts.force) {
      const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(1);
      console.log(
        `[exists] ${path.relative(ROOT_DIR, outFile)} (${sizeKb} KB) — pass --force to regenerate.`
      );
      continue;
    }

    console.log(`[generating] ${lang.toUpperCase()} (${modelId}, voice ${voiceId})...`);

    const stitchedBuffers = [];
    const sceneTimings = [];
    let cursorSec = 0;

    for (let i = 0; i < langPack.scenes.length; i += 1) {
      const scene = langPack.scenes[i];
      const prevText = i > 0 ? langPack.scenes[i - 1].narration : undefined;
      const nextText = i < langPack.scenes.length - 1 ? langPack.scenes[i + 1].narration : undefined;

      process.stdout.write(`  Scene ${i + 1}/${langPack.scenes.length}... `);
      const rawBuf = await synthesizeSegment({
        apiKey,
        voiceId,
        modelId,
        text: scene.narration.trim(),
        previousText: prevText,
        nextText: nextText,
      });

      const { framesBuffer, durationSec, sampleHeader } = extractMpegAudioFrames(rawBuf);
      const startSec = Number(cursorSec.toFixed(2));
      stitchedBuffers.push(framesBuffer);
      cursorSec += durationSec;

      // Add a crisp breath pause between scenes (and slight tail pad after final scene)
      const pauseFrames =
        i < langPack.scenes.length - 1 ? INTER_SCENE_SILENCE_FRAMES : Math.round(INTER_SCENE_SILENCE_FRAMES * 0.6);
      const silence = createSilentMpegFrames(sampleHeader, pauseFrames);
      stitchedBuffers.push(silence.buffer);
      cursorSec += silence.durationSec;

      const endSec = Number(cursorSec.toFixed(2));
      sceneTimings.push({
        id: scriptsData.scenes[i]?.id || `scene_${i + 1}`,
        startSec,
        endSec,
      });

      console.log(`${durationSec.toFixed(2)}s (${startSec.toFixed(2)}s → ${endSec.toFixed(2)}s)`);
    }

    const finalMp3 = Buffer.concat(stitchedBuffers);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, finalMp3);

    const kb = (finalMp3.byteLength / 1024).toFixed(1);
    console.log(
      `  ✓ Saved ${path.relative(ROOT_DIR, outFile)} (${kb} KB, total ${cursorSec.toFixed(2)}s)\n`
    );

    if (opts.writeTimings) {
      langPack.audioDurationSec = Number(cursorSec.toFixed(2));
      langPack.audioSceneTimings = sceneTimings;
      fs.writeFileSync(SCRIPTS_JSON_PATH, `${JSON.stringify(scriptsData, null, 2)}\n`, "utf8");
      console.log(
        `  ✓ Synced ${lang.toUpperCase()} timings into ${path.relative(ROOT_DIR, SCRIPTS_JSON_PATH)}\n`
      );
      timingsUpdated = true;
    }
  }

  if (timingsUpdated) {
    console.log("All generated language timings synced.");
  }

  console.log("Done!");
}

main().catch((err) => {
  console.error(`\nFailed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
