import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BadgeCheck,
  Check,
  CheckCircle2,
  Coins,
  FileCheck2,
  Globe,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Subtitles,
  Users,
  Volume2,
  VolumeX,
  Vote,
  Wallet,
} from "lucide-react";
import { Link } from "react-router-dom";
import { ADASHE_LANGUAGES, type AdasheLanguageCode } from "@/lib/adasheI18n";
import { triggerHaptic } from "@/lib/haptics";
import {
  ExplainerSoundEngine,
  getExplainerAudioUrl,
  probeExplainerAudioTrack,
  speakSceneFallback,
  stopSceneFallbackSpeech,
  type ExplainerAudioMode,
} from "./adasheExplainerAudio";
import rawScripts from "./adasheExplainerScripts.json";
import "./adashe-explainer.css";

interface SceneTiming {
  id: string;
  startSec: number;
  endSec: number;
}

interface LocalizedSceneCopy {
  chapter: string;
  badge?: string;
  headline: string;
  narration: string;
}

export interface LocalizedExplainerPack {
  speechLang: string;
  badge: string;
  watchTitle: string;
  watchSubtitle: string;
  watchCta: string;
  replayCta: string;
  startCircleCta: string;
  endHeadline: string;
  endSubline: string;
  drawTerm: string;
  panicQuote: string;
  panicTag: string;
  shieldStamp: string;
  shieldSub: string;
  flyerMiniHeadline: string;
  flyerMiniPot: string;
  flyerMiniTag: string;
  lockedBadge: string;
  potLabel: string;
  paidAllBadge: string;
  instantCreditTag: string;
  voteTitle: string;
  voteTurnout: string;
  voteApproval: string;
  votePassed: string;
  receiptTitle: string;
  receiptStamp: string;
  howItWorksHeading: string;
  howItWorksSubheading: string;
  steps: { title: string; desc: string }[];
  scenes: LocalizedSceneCopy[];
  audioDurationSec?: number;
  audioSceneTimings?: SceneTiming[];
}

interface ExplainerScriptsFile {
  totalDurationSec: number;
  scenes: SceneTiming[];
  languages: Record<AdasheLanguageCode, LocalizedExplainerPack>;
}

const SCRIPTS = rawScripts as ExplainerScriptsFile;

export function getExplainerCopy(lang: AdasheLanguageCode): LocalizedExplainerPack {
  return SCRIPTS.languages[lang] || SCRIPTS.languages.en;
}

// Minimal valid 1-sample silent WAV used solely to unlock a reused HTMLAudioElement
// inside a synchronous user click gesture on iOS Safari while probing MP3 availability.
const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

const DEMO_MEMBERS = [
  { id: 1, name: "Hauwa", fullName: "Hauwa Bello", initials: "HB", angleDeg: -90 },
  { id: 2, name: "Tunde", fullName: "Tunde Adebayo", initials: "TA", angleDeg: -18 },
  { id: 3, name: "Chidinma", fullName: "Chidinma Okafor", initials: "CO", angleDeg: 54 },
  { id: 4, name: "Musa", fullName: "Musa Ibrahim", initials: "MI", angleDeg: 126 },
  { id: 5, name: "Ada", fullName: "Ada Eze", initials: "AE", angleDeg: 198 },
] as const;

function getSceneIndexForMs(ms: number, timings: SceneTiming[], totalSec: number): number {
  const sec = Math.max(0, Math.min(totalSec - 0.001, ms / 1000));
  const idx = timings.findIndex((s) => sec >= s.startSec && sec < s.endSec);
  return idx === -1 ? timings.length - 1 : idx;
}

function formatClock(ms: number, maxMs: number): string {
  const clamped = Math.max(0, Math.min(maxMs, ms));
  const totalSecs = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export interface AdasheHowItWorksVideoProps {
  lang?: AdasheLanguageCode;
  onLangChange?: (lang: AdasheLanguageCode) => void;
  ctaHref?: string;
  onStartCtaClick?: () => void;
  onOpenFlyerPreview?: () => void;
  allowExpand?: boolean;
  className?: string;
}

export function AdasheHowItWorksVideo({
  lang: controlledLang,
  onLangChange,
  ctaHref = "/create-group?type=adashe",
  onStartCtaClick,
  onOpenFlyerPreview,
  allowExpand = true,
  className = "",
}: AdasheHowItWorksVideoProps) {
  const [internalLang, setInternalLang] = useState<AdasheLanguageCode>(controlledLang ?? "en");
  const lang = controlledLang ?? internalLang;

  const setLang = useCallback(
    (next: AdasheLanguageCode) => {
      triggerHaptic("tap");
      if (controlledLang === undefined) {
        setInternalLang(next);
      }
      onLangChange?.(next);
    },
    [controlledLang, onLangChange]
  );

  const copy = useMemo(() => getExplainerCopy(lang), [lang]);

  // Playback state
  const [hasStarted, setHasStarted] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [muted, setMuted] = useState(false);
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [audioMode, setAudioMode] = useState<ExplainerAudioMode>("checking");
  const [sceneNonce, setSceneNonce] = useState(0);

  // Quantized timeline state for scene choreography (~10Hz updates for beats; 60fps via DOM ref for scrubber!)
  const [displayMs, setDisplayMs] = useState(0);

  // Refs for 60fps smooth timeline & audio orchestration
  const elapsedMsRef = useRef(0);
  const lastRafRef = useRef<number | null>(null);
  const lastUiSyncRef = useRef(0);
  const scrubFillRef = useRef<HTMLDivElement | null>(null);
  const scrubKnobRef = useRef<HTMLDivElement | null>(null);
  const scrubberTrackRef = useRef<HTMLDivElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const soundEngineRef = useRef<ExplainerSoundEngine | null>(null);
  const firedBeatsRef = useRef<Set<string>>(new Set());
  const lastSpokenSceneRef = useRef<number>(-1);
  const pendingMetadataCleanupRef = useRef<(() => void) | null>(null);
  const unmountedRef = useRef(false);

  // Expand / fullscreen (native Fullscreen API with fixed-overlay fallback for iOS Safari)
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState(false);

  const toggleExpanded = useCallback(() => {
    const el = shellRef.current;
    if (!el) return;
    if (expanded) {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }
      setExpanded(false);
      return;
    }
    setExpanded(true);
    if (typeof el.requestFullscreen === "function") {
      void el.requestFullscreen().catch(() => undefined);
    }
  }, [expanded]);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) setExpanded(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && expanded) {
        e.stopPropagation();
        if (document.fullscreenElement === shellRef.current) {
          void document.exitFullscreen().catch(() => undefined);
        }
        setExpanded(false);
      }
    };
    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [expanded]);

  useEffect(() => {
    return () => {
      if (shellRef.current && document.fullscreenElement === shellRef.current) {
        void document.exitFullscreen().catch(() => undefined);
      }
    };
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [expanded]);

  // Live state refs to avoid stale closures in async probe & loadedmetadata callbacks
  const isPlayingRef = useRef(false);
  const mutedRef = useRef(false);
  const hasStartedRef = useRef(false);
  const endedRef = useRef(false);
  const audioModeRef = useRef<ExplainerAudioMode>("checking");
  const sceneIndexRef = useRef(0);

  // Use exact measured ElevenLabs track timings when HD MP3 is active; fall back to crisp 40s schedule
  const useExactAudioTimings =
    audioMode === "elevenlabs" &&
    Array.isArray(copy.audioSceneTimings) &&
    copy.audioSceneTimings.length === SCRIPTS.scenes.length &&
    typeof copy.audioDurationSec === "number" &&
    copy.audioDurationSec > 0;

  const activeTimings = useMemo(
    () => (useExactAudioTimings ? copy.audioSceneTimings! : SCRIPTS.scenes),
    [useExactAudioTimings, copy.audioSceneTimings]
  );
  const totalDurationSec = useExactAudioTimings ? copy.audioDurationSec! : SCRIPTS.totalDurationSec;
  const totalDurationMs = totalDurationSec * 1000;

  const sceneIndex = getSceneIndexForMs(displayMs, activeTimings, totalDurationSec);
  const currentSceneTiming = activeTimings[sceneIndex];
  const currentSceneCopy = copy.scenes[sceneIndex];
  const sceneDurationSec = Math.max(1, currentSceneTiming.endSec - currentSceneTiming.startSec);
  const sceneLocalSec = Math.max(0, displayMs / 1000 - currentSceneTiming.startSec);
  const sceneProgress = Math.max(0, Math.min(1, sceneLocalSec / sceneDurationSec));

  isPlayingRef.current = isPlaying;
  mutedRef.current = muted;
  hasStartedRef.current = hasStarted;
  endedRef.current = ended;
  audioModeRef.current = audioMode;
  sceneIndexRef.current = sceneIndex;

  const ensureSoundEngine = useCallback(() => {
    if (!soundEngineRef.current) {
      soundEngineRef.current = new ExplainerSoundEngine();
    }
    return soundEngineRef.current;
  }, []);

  const ensureAudioEl = useCallback(() => {
    if (!audioElRef.current) {
      const el = new Audio();
      el.preload = "auto";
      audioElRef.current = el;
    }
    return audioElRef.current;
  }, []);

  const clearPendingMetadataListener = useCallback(() => {
    if (pendingMetadataCleanupRef.current) {
      pendingMetadataCleanupRef.current();
      pendingMetadataCleanupRef.current = null;
    }
  }, []);

  const unlockAudioOnGesture = useCallback(() => {
    ensureSoundEngine().unlock();
    const el = ensureAudioEl();
    if (!el.src && audioModeRef.current === "checking") {
      try {
        el.muted = true;
        el.src = SILENT_WAV_DATA_URI;
        const p = el.play();
        if (p) {
          void p
            .then(() => {
              if (el.src === SILENT_WAV_DATA_URI) {
                el.pause();
              }
            })
            .catch(() => undefined);
        }
      } catch {
        // Ignore gesture unlock errors
      }
    }
  }, [ensureAudioEl, ensureSoundEngine]);

  const startHtmlAudioAt = useCallback(
    (targetSec: number, isActiveCheck?: () => boolean) => {
      clearPendingMetadataListener();
      if (
        unmountedRef.current ||
        !isPlayingRef.current ||
        mutedRef.current ||
        endedRef.current ||
        audioModeRef.current !== "elevenlabs" ||
        (isActiveCheck && !isActiveCheck())
      ) {
        return;
      }
      const el = audioElRef.current;
      if (!el) return;

      const runPlay = () => {
        if (
          unmountedRef.current ||
          !isPlayingRef.current ||
          mutedRef.current ||
          endedRef.current ||
          audioModeRef.current !== "elevenlabs" ||
          (isActiveCheck && !isActiveCheck())
        ) {
          return;
        }
        try {
          el.muted = false;
          const maxSeek =
            Number.isFinite(el.duration) && el.duration > 0.1
              ? el.duration - 0.05
              : targetSec;
          el.currentTime = Math.max(0, Math.min(targetSec, maxSeek));
          const playPromise = el.play();
          if (playPromise) {
            void playPromise.catch((err: unknown) => {
              const errName = (err as { name?: string } | null)?.name;
              // AbortError happens normally during rapid play/pause/seek/lang switch — never downgrade HD audio!
              if (errName === "AbortError") return;
              if (
                unmountedRef.current ||
                !isPlayingRef.current ||
                mutedRef.current ||
                endedRef.current ||
                audioModeRef.current !== "elevenlabs" ||
                (isActiveCheck && !isActiveCheck())
              ) {
                return;
              }
              audioModeRef.current = "fallback";
              setAudioMode("fallback");
            });
          }
        } catch {
          if (
            !unmountedRef.current &&
            isPlayingRef.current &&
            !mutedRef.current &&
            audioModeRef.current === "elevenlabs" &&
            (!isActiveCheck || isActiveCheck())
          ) {
            audioModeRef.current = "fallback";
            setAudioMode("fallback");
          }
        }
      };

      if (el.readyState >= 1) {
        runPlay();
      } else {
        const onLoadedMetadata = () => {
          clearPendingMetadataListener();
          runPlay();
        };
        el.addEventListener("loadedmetadata", onLoadedMetadata, { once: true });
        pendingMetadataCleanupRef.current = () => {
          el.removeEventListener("loadedmetadata", onLoadedMetadata);
        };
      }
    },
    [clearPendingMetadataListener]
  );

  const updateScrubberDom = useCallback(
    (ms: number) => {
      const pct = Math.max(0, Math.min(100, (ms / totalDurationMs) * 100));
      if (scrubFillRef.current) {
        scrubFillRef.current.style.width = `${pct}%`;
      }
      if (scrubKnobRef.current) {
        scrubKnobRef.current.style.left = `${pct}%`;
      }
    },
    [totalDurationMs]
  );

  // Probe ElevenLabs MP3 availability whenever language changes
  useEffect(() => {
    let active = true;
    clearPendingMetadataListener();
    audioModeRef.current = "checking";
    setAudioMode("checking");
    stopSceneFallbackSpeech();

    // Pause any previously playing HTMLAudio element
    if (audioElRef.current) {
      audioElRef.current.pause();
    }

    const nextCopy = getExplainerCopy(lang);

    probeExplainerAudioTrack(lang).then((available) => {
      if (!active || unmountedRef.current) return;

      // Align timeline cleanly using LIVE refs (not stale closure values from before probe resolved)
      const nextTimings =
        available &&
        Array.isArray(nextCopy.audioSceneTimings) &&
        nextCopy.audioSceneTimings.length === SCRIPTS.scenes.length
          ? nextCopy.audioSceneTimings
          : SCRIPTS.scenes;
      const nextDurationSec =
        available && typeof nextCopy.audioDurationSec === "number" && nextCopy.audioDurationSec > 0
          ? nextCopy.audioDurationSec
          : SCRIPTS.totalDurationSec;
      const nextDurationMs = nextDurationSec * 1000;

      if (endedRef.current) {
        // Keep ended state synced to the newly selected language's duration & 100% scrubber
        elapsedMsRef.current = nextDurationMs;
        setDisplayMs(nextDurationMs);
        if (scrubFillRef.current) scrubFillRef.current.style.width = "100%";
        if (scrubKnobRef.current) scrubKnobRef.current.style.left = "100%";
      } else if (hasStartedRef.current) {
        const currentScene = Math.min(sceneIndexRef.current, nextTimings.length - 1);
        const alignedStartMs = Math.max(
          0,
          Math.min(nextDurationMs - 100, (nextTimings[currentScene]?.startSec ?? 0) * 1000)
        );
        elapsedMsRef.current = alignedStartMs;
        firedBeatsRef.current.clear();
        setDisplayMs(alignedStartMs);
        setSceneNonce((n) => n + 1);
        const pct = Math.max(0, Math.min(100, (alignedStartMs / nextDurationMs) * 100));
        if (scrubFillRef.current) scrubFillRef.current.style.width = `${pct}%`;
        if (scrubKnobRef.current) scrubKnobRef.current.style.left = `${pct}%`;
      }

      if (available) {
        audioModeRef.current = "elevenlabs";
        setAudioMode("elevenlabs");
        const el = ensureAudioEl();
        const targetUrl = getExplainerAudioUrl(lang);
        const urlChanged = !el.src.endsWith(targetUrl);
        if (urlChanged) {
          el.src = targetUrl;
          el.load();
        }
        el.muted = mutedRef.current;
        if (isPlayingRef.current && !mutedRef.current && !endedRef.current) {
          startHtmlAudioAt(elapsedMsRef.current / 1000, () => active);
        }
      } else {
        audioModeRef.current = "fallback";
        setAudioMode("fallback");
        lastSpokenSceneRef.current = -1;
      }
    });

    return () => {
      active = false;
      clearPendingMetadataListener();
    };
  }, [lang, clearPendingMetadataListener, ensureAudioEl, startHtmlAudioAt]);

  // Trigger Web Speech narration + Web Audio foley cues when in fallback mode
  useEffect(() => {
    if (!isPlaying || muted || ended) return;

    if (audioMode === "fallback") {
      if (lastSpokenSceneRef.current !== sceneIndex) {
        lastSpokenSceneRef.current = sceneIndex;
        ensureSoundEngine().playCue("scene_whoosh");
        speakSceneFallback(copy.scenes[sceneIndex].narration, copy.speechLang);
      }
    }
  }, [isPlaying, muted, ended, audioMode, sceneIndex, copy, ensureSoundEngine]);

  // Trigger synchronized studio motion foley beats on key visual moments (in fallback mode)
  useEffect(() => {
    if (!isPlaying || muted || audioMode !== "fallback") return;

    const fireOnce = (key: string, fn: () => void) => {
      if (!firedBeatsRef.current.has(key)) {
        firedBeatsRef.current.add(key);
        fn();
      }
    };

    const sfx = ensureSoundEngine();

    if (sceneIndex === 0 && sceneProgress >= 0.3) {
      fireOnce("s0-shield", () => sfx.playCue("shield_slam"));
    }

    if (sceneIndex === 1) {
      [0.08, 0.2, 0.34, 0.48, 0.62].forEach((p, idx) => {
        if (sceneProgress >= p) {
          fireOnce(`s1-m-${idx}`, () => sfx.playCue("member_pop", idx));
        }
      });
    }

    if (sceneIndex === 2 && sceneProgress >= 0.4) {
      fireOnce("s2-lock", () => sfx.playCue("lock_snap"));
    }

    if (sceneIndex === 3) {
      [0.08, 0.17, 0.26, 0.35, 0.44].forEach((p, idx) => {
        if (sceneProgress >= p) {
          fireOnce(`s3-coin-${idx}`, () => sfx.playCue("coin_drop", idx));
        }
      });
      if (sceneProgress >= 0.54) {
        fireOnce("s3-payout", () => sfx.playCue("payout_burst"));
      }
    }

    if (sceneIndex === 4 && sceneProgress >= 0.32) {
      fireOnce("s4-stamp", () => sfx.playCue("stamp_thump"));
    }
  }, [isPlaying, muted, audioMode, sceneIndex, sceneProgress, ensureSoundEngine]);

  // 60fps Master Timeline Clock (requestAnimationFrame)
  useEffect(() => {
    if (!isPlaying) {
      lastRafRef.current = null;
      return;
    }

    let rafId = 0;

    const tick = (now: number) => {
      if (lastRafRef.current === null) {
        lastRafRef.current = now;
      }
      const deltaMs = Math.min(100, now - lastRafRef.current);
      lastRafRef.current = now;

      // When ElevenLabs MP3 is actively playing (and not mid-seek), slave timeline directly to audio clock
      const el = audioElRef.current;
      const isElevenLabsActive = audioMode === "elevenlabs" && !muted && Boolean(el);
      const audioEnded = Boolean(isElevenLabsActive && el!.ended);
      const useAudioClock = Boolean(
        isElevenLabsActive &&
          !el!.paused &&
          !el!.seeking &&
          !el!.ended &&
          Number.isFinite(el!.currentTime)
      );

      const nextMs = useAudioClock
        ? el!.currentTime * 1000
        : elapsedMsRef.current + deltaMs;

      if (nextMs >= totalDurationMs || audioEnded) {
        elapsedMsRef.current = totalDurationMs;
        isPlayingRef.current = false;
        endedRef.current = true;
        clearPendingMetadataListener();
        updateScrubberDom(totalDurationMs);
        setDisplayMs(totalDurationMs);
        setIsPlaying(false);
        setEnded(true);
        if (el) {
          el.pause();
        }
        stopSceneFallbackSpeech();
        return;
      }

      elapsedMsRef.current = nextMs;
      updateScrubberDom(nextMs);

      // Sync React beat state smoothly every ~80ms (~12fps state ticks, 60fps GPU CSS & scrubber)
      if (now - lastUiSyncRef.current >= 80) {
        lastUiSyncRef.current = now;
        setDisplayMs(nextMs);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, audioMode, muted, totalDurationMs, updateScrubberDom, clearPendingMetadataListener]);

  // Clean up audio, metadata listeners & speech on unmount
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      isPlayingRef.current = false;
      clearPendingMetadataListener();
      stopSceneFallbackSpeech();
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current.removeAttribute("src");
        audioElRef.current.load();
        audioElRef.current = null;
      }
      soundEngineRef.current?.dispose();
      soundEngineRef.current = null;
    };
  }, [clearPendingMetadataListener]);

  const handleToggleMute = useCallback(() => {
    triggerHaptic("tap");
    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    setMuted(nextMuted);
    clearPendingMetadataListener();

    if (nextMuted) {
      if (audioElRef.current) {
        audioElRef.current.muted = true;
        audioElRef.current.pause();
      }
      stopSceneFallbackSpeech();
      return;
    }

    // Unmuting synchronously inside user click gesture (critical for iOS Safari)
    unlockAudioOnGesture();
    if (audioElRef.current) {
      audioElRef.current.muted = false;
    }
    if (isPlayingRef.current && !endedRef.current) {
      if (audioModeRef.current === "elevenlabs") {
        startHtmlAudioAt(elapsedMsRef.current / 1000);
      } else if (audioModeRef.current === "fallback") {
        const idx = getSceneIndexForMs(elapsedMsRef.current, activeTimings, totalDurationSec);
        lastSpokenSceneRef.current = idx;
        speakSceneFallback(copy.scenes[idx].narration, copy.speechLang);
      }
    }
  }, [
    activeTimings,
    clearPendingMetadataListener,
    copy,
    startHtmlAudioAt,
    totalDurationSec,
    unlockAudioOnGesture,
  ]);

  const handlePlayPause = useCallback(() => {
    triggerHaptic("tap");
    if (ended || elapsedMsRef.current >= totalDurationMs - 50) {
      // Restart from 0
      unlockAudioOnGesture();
      elapsedMsRef.current = 0;
      firedBeatsRef.current.clear();
      lastSpokenSceneRef.current = -1;
      endedRef.current = false;
      hasStartedRef.current = true;
      isPlayingRef.current = true;
      updateScrubberDom(0);
      setDisplayMs(0);
      setEnded(false);
      setHasStarted(true);
      setSceneNonce((n) => n + 1);
      setIsPlaying(true);
      stopSceneFallbackSpeech();
      if (audioElRef.current && audioElRef.current.readyState >= 1) {
        try {
          audioElRef.current.currentTime = 0;
        } catch {
          // Ignore seek error while metadata is loading
        }
      }
      if (audioModeRef.current === "elevenlabs" && !mutedRef.current) {
        startHtmlAudioAt(0);
      } else if (audioModeRef.current === "fallback" && !mutedRef.current) {
        lastSpokenSceneRef.current = 0;
        speakSceneFallback(copy.scenes[0].narration, copy.speechLang);
      }
      return;
    }

    if (isPlaying) {
      isPlayingRef.current = false;
      clearPendingMetadataListener();
      setIsPlaying(false);
      if (audioElRef.current) audioElRef.current.pause();
      stopSceneFallbackSpeech();
    } else {
      unlockAudioOnGesture();
      hasStartedRef.current = true;
      isPlayingRef.current = true;
      setHasStarted(true);
      setIsPlaying(true);
      if (audioModeRef.current === "elevenlabs" && !mutedRef.current) {
        startHtmlAudioAt(elapsedMsRef.current / 1000);
      } else if (audioModeRef.current === "fallback" && !mutedRef.current) {
        const idx = getSceneIndexForMs(elapsedMsRef.current, activeTimings, totalDurationSec);
        lastSpokenSceneRef.current = idx;
        speakSceneFallback(copy.scenes[idx].narration, copy.speechLang);
      }
    }
  }, [
    ended,
    isPlaying,
    copy,
    activeTimings,
    totalDurationSec,
    totalDurationMs,
    clearPendingMetadataListener,
    startHtmlAudioAt,
    unlockAudioOnGesture,
    updateScrubberDom,
  ]);

  const handleRestart = useCallback(() => {
    triggerHaptic("tap");
    unlockAudioOnGesture();
    elapsedMsRef.current = 0;
    firedBeatsRef.current.clear();
    lastSpokenSceneRef.current = -1;
    endedRef.current = false;
    hasStartedRef.current = true;
    isPlayingRef.current = true;
    updateScrubberDom(0);
    setDisplayMs(0);
    setEnded(false);
    setHasStarted(true);
    setSceneNonce((n) => n + 1);
    setIsPlaying(true);
    stopSceneFallbackSpeech();
    if (audioElRef.current && audioElRef.current.readyState >= 1) {
      try {
        audioElRef.current.currentTime = 0;
      } catch {
        // Ignore seek error while metadata is loading
      }
    }
    if (audioModeRef.current === "elevenlabs" && !mutedRef.current) {
      startHtmlAudioAt(0);
    } else if (audioModeRef.current === "fallback" && !mutedRef.current) {
      lastSpokenSceneRef.current = 0;
      speakSceneFallback(copy.scenes[0].narration, copy.speechLang);
    }
  }, [copy, startHtmlAudioAt, unlockAudioOnGesture, updateScrubberDom]);

  const seekToMs = useCallback(
    (targetMs: number, autoPlay = true) => {
      const clamped = Math.max(0, Math.min(totalDurationMs - 100, targetMs));
      const targetScene = getSceneIndexForMs(clamped, activeTimings, totalDurationSec);
      elapsedMsRef.current = clamped;
      firedBeatsRef.current.clear();
      lastSpokenSceneRef.current = -1;
      endedRef.current = false;
      hasStartedRef.current = true;
      clearPendingMetadataListener();
      updateScrubberDom(clamped);
      setDisplayMs(clamped);
      setEnded(false);
      setHasStarted(true);
      setSceneNonce((n) => n + 1);
      stopSceneFallbackSpeech();

      if (autoPlay) {
        unlockAudioOnGesture();
        isPlayingRef.current = true;
        setIsPlaying(true);
        if (audioModeRef.current === "elevenlabs" && !mutedRef.current) {
          startHtmlAudioAt(clamped / 1000);
        } else {
          if (audioElRef.current && audioElRef.current.readyState >= 1) {
            try {
              audioElRef.current.currentTime = clamped / 1000;
            } catch {
              // Ignore seek error while audio metadata is loading
            }
          }
          if (audioModeRef.current === "fallback" && !mutedRef.current) {
            lastSpokenSceneRef.current = targetScene;
            ensureSoundEngine().playCue("scene_whoosh");
            speakSceneFallback(copy.scenes[targetScene].narration, copy.speechLang);
          }
        }
      } else if (audioElRef.current && audioElRef.current.readyState >= 1) {
        try {
          audioElRef.current.currentTime = clamped / 1000;
        } catch {
          // Ignore seek error while audio metadata is loading
        }
      }
    },
    [
      copy,
      activeTimings,
      totalDurationSec,
      totalDurationMs,
      clearPendingMetadataListener,
      ensureSoundEngine,
      startHtmlAudioAt,
      unlockAudioOnGesture,
      updateScrubberDom,
    ]
  );

  const handleScrubPointer = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!scrubberTrackRef.current) return;
      const rect = scrubberTrackRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      seekToMs(ratio * totalDurationMs, true);
    },
    [seekToMs, totalDurationMs]
  );

  // Proportional visual beat markers — stay locked to narration in ALL 5 languages!
  const scene1ShieldLocked = sceneIndex === 0 && hasStarted && sceneProgress >= 0.3;
  const scene2JoinedCount =
    sceneIndex === 1
      ? Math.min(5, Math.max(1, Math.floor((sceneProgress - 0.04) / 0.14) + 1))
      : 5;
  const scene3Locked = sceneIndex === 2 && sceneProgress >= 0.4;
  const scene4PaidCount =
    sceneIndex === 3 ? Math.min(5, Math.max(0, Math.floor((sceneProgress - 0.03) / 0.095))) : 0;
  const scene4PayoutTriggered = sceneIndex === 3 && sceneProgress >= 0.54;
  const scene5BarsLoaded = sceneIndex === 4 && sceneProgress >= 0.08;
  const scene5StampVisible = sceneIndex === 4 && sceneProgress >= 0.32;

  const scene4PotAmount = scene4PaidCount * 20000;

  return (
    <div
      ref={shellRef}
      className={`cp-exp-shell ${expanded ? "is-expanded" : ""} ${className}`}
      role="region"
      aria-label={copy.watchTitle}
    >
      {/* Top Studio Header Bar + Language Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#eef2f5] bg-white px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e3f4ec] px-2.5 py-1 text-[11px] font-bold tracking-wide text-[#047857]">
            <span
              className={`h-2 w-2 rounded-full ${
                isPlaying ? "animate-pulse bg-[#059669]" : "bg-[#059669]"
              }`}
              aria-hidden="true"
            />
            {copy.badge}
          </span>
          {hasStarted && (
            <span className="hidden items-center gap-1 rounded-full bg-[#f4f6f8] px-2.5 py-0.5 text-[10.5px] font-semibold text-[#64717d] sm:inline-flex">
              {muted
                ? "Muted"
                : audioMode === "elevenlabs"
                  ? "Studio Audio"
                  : "Voice + SFX"}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
        {/* Interactive Culture / Language Switcher */}
        <div
          className="flex flex-wrap items-center gap-1 rounded-xl border border-[#e6ebef] bg-[#f4f6f8] p-1"
          role="tablist"
          aria-label="Explainer video language"
        >
          <span className="hidden items-center gap-1 px-1.5 text-[10.5px] font-bold text-[#64717d] md:inline-flex">
            <Globe size={12} aria-hidden="true" />
          </span>
          {ADASHE_LANGUAGES.map((item) => {
            const active = lang === item.code;
            return (
              <button
                key={item.code}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setLang(item.code)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-all ${
                  active
                    ? "bg-[#071913] text-white shadow-xs"
                    : "text-[#3d4a56] hover:bg-white"
                }`}
              >
                <span className="sm:hidden">{item.shortBadge}</span>
                <span className="hidden sm:inline">{item.nativeName}</span>
              </button>
            );
          })}
        </div>
        {allowExpand && (
        <button
          type="button"
          onClick={toggleExpanded}
          aria-label={expanded ? "Exit full screen" : "Expand video to full screen"}
          title={expanded ? "Exit full screen" : "Expand video"}
          className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-[#e3e8ec] bg-white px-2.5 text-[11px] font-bold text-[#0f1729] transition-colors hover:bg-[#f4f6f8]"
        >
          {expanded ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
          <span className="hidden sm:inline">{expanded ? "Close" : "Expand"}</span>
        </button>
        )}
        </div>
      </div>

      {/* Main 60fps Cinema Motion Stage */}
      <div
        className={`cp-exp-stage ${!isPlaying && hasStarted ? "is-paused" : ""}`}
        onClick={() => {
          if (hasStarted && !ended) {
            handlePlayPause();
          }
        }}
      >
        <div className="cp-exp-grid" aria-hidden="true" />
        <div className="cp-exp-orb cp-exp-orb--1" aria-hidden="true" />
        <div className="cp-exp-orb cp-exp-orb--2" aria-hidden="true" />

        {/* Stage Broadcast Watermark Bar */}
        <div className="pointer-events-none absolute inset-x-3.5 top-3 z-10 flex items-center justify-between gap-2 sm:inset-x-5 sm:top-4">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-[#072b21]/75 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs backdrop-blur-md">
            <span className="tabular-nums text-[#dbf5b4]">
              {sceneIndex + 1}/5
            </span>
            <span aria-hidden="true" className="text-white/40">
              ·
            </span>
            <span className="max-w-[165px] truncate sm:max-w-none">
              {currentSceneCopy.chapter}
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-[#072b21]/75 px-2.5 py-1 text-[10.5px] font-bold tracking-wide text-white shadow-xs backdrop-blur-md">
            <ShieldCheck size={12} className="text-[#dbf5b4]" aria-hidden="true" />
            <span>{currentSceneCopy.badge || "CollectiPay"}</span>
          </div>
        </div>

        {/* ================================================================
            ACTIVE MOTION-GRAPHICS SCENE
           ================================================================ */}
        <div key={`${sceneIndex}-${sceneNonce}`} className="cp-exp-scene">
          {/* Scene Headline */}
          <h3 className="cp-exp-headline mb-3 text-center text-base font-extrabold tracking-tight text-white drop-shadow-xs sm:mb-4 sm:text-xl lg:text-2xl">
            {currentSceneCopy.headline}
          </h3>

          {/* SCENE 1 (0-8s): THE HOOK — "NO MORE DECEMBER JAPA!" */}
          {sceneIndex === 0 && (
            <div className="relative flex w-full max-w-lg flex-col items-center justify-center">
              {/* Viral Panic Card */}
              <div
                className={`cp-exp-panic-card w-full rounded-2xl border border-[#fecdd3] bg-[#fff1f2] p-4 shadow-md sm:p-5 ${
                  scene1ShieldLocked ? "is-locked" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ffe4e6] px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#be123c]">
                    <ShieldAlert size={12} aria-hidden="true" />
                    {copy.panicTag}
                  </span>
                  <span
                    className="cp-exp-runner-icon inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-xs shadow-xs"
                    aria-hidden="true"
                  >
                    🏃‍♂️💨 🚨
                  </span>
                </div>

                <p className="mt-3 text-sm font-extrabold leading-snug text-[#4c0519] sm:text-base">
                  {copy.panicQuote}
                </p>

                <div className="mt-3 flex flex-wrap gap-1.5 text-[10.5px] font-semibold text-[#9f1239]">
                  <span className="rounded-lg bg-white/80 px-2 py-0.5">Phone switched off</span>
                  <span className="rounded-lg bg-white/80 px-2 py-0.5">No receipts</span>
                  <span className="rounded-lg bg-white/80 px-2 py-0.5">December stories</span>
                </div>
              </div>

              {/* CollectiPay Deep Ink BVN Security Shield SLAM */}
              {scene1ShieldLocked && (
                <div className="cp-exp-shield-slam absolute inset-x-2 top-1/2 z-20 -translate-y-1/2 sm:inset-x-6">
                  <div className="relative overflow-visible rounded-2xl border-2 border-[#86efac]/75 bg-[#071913] p-3.5 text-center shadow-[0_22px_48px_-14px_rgba(7,25,19,0.55)] sm:p-4">
                    <div className="cp-exp-shockwave" aria-hidden="true" />
                    <Sparkles
                      size={18}
                      aria-hidden="true"
                      className="cp-exp-spark-pop absolute -left-2.5 -top-2.5 text-[#dbf5b4]"
                    />
                    <Sparkles
                      size={16}
                      aria-hidden="true"
                      className="cp-exp-spark-pop absolute -bottom-2 -right-2 text-[#86efac]"
                    />
                    <div className="flex items-center justify-center gap-2.5">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#059669] text-white shadow-md">
                        <ShieldCheck size={22} strokeWidth={2.5} aria-hidden="true" />
                      </span>
                      <div className="text-left">
                        <p className="text-sm font-black uppercase tracking-wider text-white sm:text-base">
                          {copy.shieldStamp}
                        </p>
                        <p className="text-[10.5px] font-bold tracking-wide text-[#86efac] sm:text-xs">
                          {copy.shieldSub}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SCENE 2 (8-16s): GATHER 2-20 TRUSTED PEOPLE + FLOATING PROMO FLYER */}
          {sceneIndex === 1 && (
            <div className="flex w-full max-w-2xl flex-col items-center justify-center gap-4 sm:flex-row sm:gap-8">
              {/* Circular Member Slot Ring */}
              <div className="cp-exp-orbit-ring shrink-0">
                <div className="cp-exp-orbit-track" aria-hidden="true" />

                {/* Center Circle Hub */}
                <div className="absolute left-1/2 top-1/2 flex h-24 w-24 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border-2 border-[#059669]/25 bg-white shadow-[0_12px_28px_-10px_rgba(15,23,41,0.16)]">
                  <Users size={16} className="text-[#059669]" aria-hidden="true" />
                  <span className="mt-0.5 text-lg font-black text-[#0f1729] tabular-nums">
                    {scene2JoinedCount}/5
                  </span>
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-[#64717d]">
                    2–20 Slots
                  </span>
                </div>

                {/* 5 Orbital Member Nodes */}
                {DEMO_MEMBERS.map((member, idx) => {
                  const joined = idx < scene2JoinedCount;
                  const rad = (member.angleDeg * Math.PI) / 180;
                  const radiusPct = 42;
                  const leftPct = 50 + Math.cos(rad) * radiusPct;
                  const topPct = 50 + Math.sin(rad) * radiusPct;

                  return (
                    <div
                      key={member.id}
                      style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                      className={`cp-exp-slot-node ${joined ? "is-joined" : ""}`}
                    >
                      <div className="relative flex flex-col items-center">
                        <div
                          className={`grid h-11 w-11 place-items-center rounded-full border-2 text-xs font-extrabold shadow-md ${
                            joined
                              ? "border-white bg-[#059669] text-white"
                              : "border-[#dce3e8] bg-white text-[#94a3b8]"
                          }`}
                        >
                          {member.initials}
                        </div>
                        {joined && (
                          <span className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-[#071913] text-[#86efac] shadow-xs">
                            <BadgeCheck size={13} strokeWidth={2.7} aria-hidden="true" />
                          </span>
                        )}
                        <span className="mt-1 rounded-md border border-[#e6ebef] bg-white px-1.5 py-0.5 text-[9.5px] font-bold text-[#0f1729] shadow-2xs">
                          {member.name}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Floating Mini Promo Flyer Preview Card (Sleek #071913 accent card like landing widget) */}
              <div className="cp-exp-flyer-float w-44 shrink-0 rounded-2xl bg-[#071913] p-3.5 text-left text-white shadow-[0_20px_44px_-16px_rgba(7,25,19,0.45)] sm:w-48">
                <div className="flex items-center justify-between">
                  <span className="rounded-full bg-[#e3f4ec] px-2 py-0.5 text-[8.5px] font-black uppercase tracking-wider text-[#047857]">
                    {copy.flyerMiniHeadline}
                  </span>
                  <Sparkles size={12} className="text-[#86efac]" aria-hidden="true" />
                </div>

                <p className="mt-2.5 text-lg font-black tracking-tight text-white tabular-nums">
                  {copy.flyerMiniPot}
                </p>
                <p className="text-[10px] font-semibold text-[#94b8a8]">
                  5 × ₦20,000 · Monthly
                </p>

                {/* Mini Slot Progress Dots */}
                <div className="mt-2.5 flex items-center gap-1.5">
                  {DEMO_MEMBERS.map((m, idx) => (
                    <span
                      key={m.id}
                      className={`h-2 w-2 rounded-full transition-colors ${
                        idx < scene2JoinedCount ? "bg-[#34d399]" : "bg-white/20"
                      }`}
                    />
                  ))}
                  <span className="ml-auto text-[9px] font-bold text-[#86efac]">
                    {scene2JoinedCount}/5
                  </span>
                </div>

                <div className="mt-2.5 rounded-lg bg-white/10 px-2 py-1 text-[9px] font-bold text-[#d8f3e4]">
                  ✓ {copy.flyerMiniTag}
                </div>
              </div>
            </div>
          )}

          {/* SCENE 3 (16-24s): FAIR TURN DRAW — LOCKED FOREVER */}
          {sceneIndex === 2 && (
            <div className="flex w-full max-w-2xl flex-col items-center justify-center gap-4 sm:flex-row sm:gap-7">
              {/* Spinning Fair Draw Wheel */}
              <div className="relative flex flex-col items-center">
                {/* Top Pointer */}
                <div
                  className="z-10 -mb-2 h-0 w-0 border-x-[8px] border-t-[13px] border-x-transparent border-t-[#dbf5b4] drop-shadow"
                  aria-hidden="true"
                />
                <div className={`cp-exp-wheel ${scene3Locked ? "is-settled" : ""}`}>
                  {[1, 2, 3, 4, 5].map((num, idx) => {
                    const angle = idx * 72 + 36;
                    return (
                      <span
                        key={num}
                        style={{
                          transform: `translate(-50%, -50%) rotate(${angle}deg) translateY(-48px) rotate(-${angle}deg)`,
                        }}
                        className="absolute left-1/2 top-1/2 text-xs font-black text-white drop-shadow"
                      >
                        #{num}
                      </span>
                    );
                  })}
                  <div className="absolute left-1/2 top-1/2 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border-2 border-[#059669] bg-white text-center shadow-inner">
                    {scene3Locked ? (
                      <Lock size={18} className="cp-exp-padlock-snap text-[#059669]" />
                    ) : (
                      <Shuffle size={18} className="text-[#059669]" />
                    )}
                  </div>
                </div>
                <span className="mt-2.5 rounded-full border border-white/20 bg-white/15 px-2.5 py-0.5 text-[10.5px] font-bold text-white backdrop-blur-xs">
                  {copy.drawTerm}
                </span>
              </div>

              {/* Locked Turn Order Ladder #1 -> #5 */}
              <div className="w-full max-w-xs space-y-1.5">
                {DEMO_MEMBERS.map((member, idx) => (
                  <div
                    key={member.id}
                    style={{ animationDelay: `${scene3Locked ? idx * 75 : 0}ms` }}
                    className={`cp-exp-turn-row flex items-center justify-between rounded-xl border px-3 py-1.5 shadow-2xs ${
                      scene3Locked
                        ? idx === 0
                          ? "border-[#059669]/40 bg-[#e3f4ec]"
                          : "border-[#e3e8ec] bg-white"
                        : "border-[#e6ebef] bg-white/75 opacity-80"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`grid h-6 w-6 place-items-center rounded-lg text-[11px] font-black tabular-nums ${
                          scene3Locked && idx === 0
                            ? "bg-[#071913] text-white"
                            : "bg-[#f4f6f8] text-[#0f1729]"
                        }`}
                      >
                        #{idx + 1}
                      </span>
                      <span className="text-xs font-bold text-[#0f1729]">
                        {scene3Locked ? member.fullName : "Shuffling turns..."}
                      </span>
                    </div>
                    {scene3Locked ? (
                      <Lock size={12} className="text-[#059669]" aria-hidden="true" />
                    ) : (
                      <Shuffle size={12} className="animate-spin text-[#059669]" aria-hidden="true" />
                    )}
                  </div>
                ))}

                {scene3Locked && (
                  <div className="cp-exp-padlock-snap mt-2 flex items-center justify-center gap-1.5 rounded-xl bg-[#071913] px-3 py-1.5 text-[10.5px] font-extrabold tracking-wide text-white shadow-md">
                    <Lock size={12} strokeWidth={2.6} className="text-[#86efac]" aria-hidden="true" />
                    {copy.lockedBadge}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SCENE 4 (24-33s): EVERYONE CONTRIBUTES -> INSTANT TURN PAYOUT */}
          {sceneIndex === 3 && (
            <div className="flex w-full max-w-2xl flex-col gap-3 sm:grid sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.05fr)] sm:items-center sm:gap-4">
              {/* Member Wallets Dropping ₦20k (compact 5-chip row on mobile, vertical stack on sm+) */}
              <div className="grid grid-cols-5 gap-1 sm:grid-cols-1 sm:gap-1.5">
                {DEMO_MEMBERS.map((member, idx) => {
                  const hasPaid = idx < scene4PaidCount;
                  const justPaid = idx === scene4PaidCount - 1 && !scene4PayoutTriggered;
                  return (
                    <div
                      key={member.id}
                      className={`relative flex flex-col items-center justify-between gap-0.5 rounded-xl border px-1.5 py-1.5 text-[10px] transition-all sm:flex-row sm:gap-1 sm:px-2.5 sm:text-[10.5px] ${
                        hasPaid
                          ? "border-[#059669]/35 bg-[#e3f4ec] text-[#0f1729]"
                          : "border-[#e3e8ec] bg-white text-[#64717d]"
                      }`}
                    >
                      <span className="max-w-full truncate font-bold">{member.name}</span>
                      <span
                        className={`shrink-0 font-extrabold tabular-nums ${
                          hasPaid ? "text-[#047857]" : "text-[#94a3b8]"
                        }`}
                      >
                        {hasPaid ? "✓ ₦20k" : "₦20k"}
                      </span>

                      {justPaid && (
                        <span
                          aria-hidden="true"
                          style={{ ["--coin-y" as string]: `${(idx - 2) * 14}px` }}
                          className="cp-exp-coin-fly pointer-events-none absolute -right-3 top-1/2 z-20 hidden -translate-y-1/2 rounded-full bg-[#071913] px-1.5 py-0.5 text-[9px] font-black text-[#86efac] shadow-md sm:inline-block"
                        >
                          ₦20k
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Pot + Turn #1 Recipient Wallet (side-by-side on mobile, col 2 & 3 via contents on sm+) */}
              <div className="grid grid-cols-2 items-center gap-2.5 sm:contents">
                {/* Center: Circle Pot Card */}
                <div className="relative flex flex-col items-center justify-center">
                  <div
                    key={`pot-${scene4PaidCount}`}
                    className={`cp-exp-pot-core relative flex w-full max-w-[176px] flex-col items-center rounded-2xl border-2 px-2.5 py-3 text-center sm:px-3 sm:py-4 ${
                      scene4PayoutTriggered
                        ? "is-bursting border-[#86efac]/75 bg-[#071913] text-white"
                        : "is-pulsing border-[#059669]/30 bg-white text-[#0f1729] shadow-sm"
                    }`}
                  >
                    {scene4PayoutTriggered && (
                      <>
                        <Sparkles
                          size={16}
                          aria-hidden="true"
                          className="cp-exp-spark-pop absolute -left-2 -top-2 text-[#dbf5b4]"
                        />
                        <Sparkles
                          size={15}
                          aria-hidden="true"
                          className="cp-exp-spark-pop absolute -right-2 -top-1 text-[#86efac]"
                        />
                      </>
                    )}
                    <Coins
                      size={20}
                      className={scene4PayoutTriggered ? "text-[#86efac]" : "text-[#059669]"}
                      aria-hidden="true"
                    />
                    <p
                      className={`mt-1 text-[9px] font-extrabold uppercase tracking-wider ${
                        scene4PayoutTriggered ? "text-[#9ecab6]" : "text-[#64717d]"
                      }`}
                    >
                      {copy.potLabel}
                    </p>
                    <p className="mt-0.5 text-base font-black tabular-nums sm:text-xl">
                      ₦{scene4PotAmount.toLocaleString("en-NG")}
                    </p>
                    <span
                      className={`mt-1.5 rounded-full px-2 py-0.5 text-[9.5px] font-extrabold tabular-nums ${
                        scene4PaidCount === 5
                          ? "bg-[#059669] text-white"
                          : "bg-[#f4f6f8] text-[#3d4a56]"
                      }`}
                    >
                      {scene4PaidCount === 5 ? copy.paidAllBadge : `${scene4PaidCount}/5`}
                    </span>
                  </div>

                  {/* Animated Payout Energy Beam */}
                  {scene4PayoutTriggered && (
                    <div
                      aria-hidden="true"
                      className="cp-exp-payout-beam mt-2 flex items-center gap-1 rounded-full bg-[#e3f4ec] px-2.5 py-0.5 text-[9.5px] font-extrabold text-[#047857]"
                    >
                      <span>AUTO PAYOUT</span>
                      <ArrowRight size={11} />
                    </div>
                  )}
                </div>

                {/* Right: Turn #1's CollectiPay Wallet */}
                <div
                  className={`rounded-2xl border bg-white p-2.5 transition-all sm:p-3.5 ${
                    scene4PayoutTriggered
                      ? "cp-exp-wallet-payout border-[#059669] shadow-[0_14px_34px_-14px_rgba(5,150,105,0.32)]"
                      : "border-[#e3e8ec] opacity-80"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#e3f4ec] text-[#059669]">
                      <Wallet size={14} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[9.5px] font-extrabold uppercase tracking-wide text-[#047857] sm:text-[10px]">
                        Turn #1 Recipient
                      </p>
                      <p className="truncate text-xs font-bold text-[#0f1729]">Hauwa Bello</p>
                    </div>
                  </div>

                  <div
                    className={`mt-2 rounded-xl px-2 py-1.5 sm:mt-2.5 sm:px-2.5 sm:py-2 ${
                      scene4PayoutTriggered ? "bg-[#e3f4ec]" : "bg-[#f4f6f8]"
                    }`}
                  >
                    <p className="text-[9px] font-semibold uppercase tracking-wider text-[#64717d]">
                      Wallet Balance
                    </p>
                    <p
                      className={`mt-0.5 text-sm font-black tabular-nums sm:text-lg ${
                        scene4PayoutTriggered ? "text-[#047857]" : "text-[#64717d]"
                      }`}
                    >
                      {scene4PayoutTriggered ? "+₦99,000" : "Waiting 5/5..."}
                    </p>
                  </div>

                  {scene4PayoutTriggered && (
                    <p className="mt-1.5 inline-flex items-center gap-1 text-[9px] font-extrabold text-[#059669] sm:mt-2 sm:text-[9.5px]">
                      <CheckCircle2 size={11} className="shrink-0" aria-hidden="true" />
                      <span className="truncate">{copy.instantCreditTag}</span>
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SCENE 5 (33-40s): DEMOCRATIC VOTES & IMMUTABLE RECEIPTS */}
          {sceneIndex === 4 && (
            <div className="grid w-full max-w-2xl gap-3 sm:grid-cols-2 sm:gap-4">
              {/* Left Card: Democratic Governance Vote (70% / 60%) */}
              <div className="rounded-2xl border border-[#e3e8ec] bg-white p-3.5 shadow-sm sm:p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#0f1729]">
                    <Vote size={14} className="text-[#7c3aed]" aria-hidden="true" />
                    {copy.voteTitle}
                  </span>
                  {scene5StampVisible && (
                    <span className="rounded-full bg-[#e3f4ec] px-2 py-0.5 text-[9.5px] font-black text-[#047857]">
                      {copy.votePassed}
                    </span>
                  )}
                </div>

                {/* Participation Bar (70% quorum) */}
                <div className="mt-3">
                  <div className="flex items-center justify-between text-[10.5px] font-semibold text-[#64717d]">
                    <span>{copy.voteTurnout} (70% min)</span>
                    <span className="font-extrabold text-[#0f1729] tabular-nums">
                      {scene5BarsLoaded ? "80%" : "20%"}
                    </span>
                  </div>
                  <div className="relative mt-1 h-2.5 overflow-hidden rounded-full bg-[#eef2f5]">
                    <div
                      className="cp-exp-bar-fill h-full rounded-full bg-[#059669]"
                      style={{ width: scene5BarsLoaded ? "80%" : "18%" }}
                    />
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-0 left-[70%] w-0.5 bg-[#0f1729]/45"
                    />
                  </div>
                </div>

                {/* Approval Bar (60% yes) */}
                <div className="mt-2.5">
                  <div className="flex items-center justify-between text-[10.5px] font-semibold text-[#64717d]">
                    <span>{copy.voteApproval} (60% min)</span>
                    <span className="font-extrabold text-[#047857] tabular-nums">
                      {scene5BarsLoaded ? "85%" : "25%"}
                    </span>
                  </div>
                  <div className="relative mt-1 h-2.5 overflow-hidden rounded-full bg-[#eef2f5]">
                    <div
                      className="cp-exp-bar-fill h-full rounded-full bg-[#071913]"
                      style={{ width: scene5BarsLoaded ? "85%" : "22%" }}
                    />
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-0 left-[60%] w-0.5 bg-[#0f1729]/45"
                    />
                  </div>
                </div>
              </div>

              {/* Right Card: Immutable Official Receipt + Stamp */}
              <div className="relative overflow-hidden rounded-2xl border border-[#e3e8ec] bg-white p-3.5 shadow-sm sm:p-4">
                <div className="flex items-center gap-2">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[#e3f4ec] text-[#059669]">
                    <FileCheck2 size={16} aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-extrabold text-[#0f1729]">
                      {copy.receiptTitle}
                    </p>
                    <p className="text-[10px] text-[#64717d] tabular-nums">
                      REF #CP-ADS-10492 · Round 1
                    </p>
                  </div>
                </div>

                <div className="mt-3 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between text-[#64717d]">
                    <span>Pot Payout</span>
                    <strong className="font-extrabold text-[#0f1729] tabular-nums">₦99,000.00</strong>
                  </div>
                  <div className="flex items-center justify-between text-[#64717d]">
                    <span>Audit Ledger</span>
                    <strong className="inline-flex items-center gap-1 font-bold text-[#047857]">
                      <Check size={11} /> Locked &amp; Public to Circle
                    </strong>
                  </div>
                </div>

                {scene5StampVisible && (
                  <div className="cp-exp-receipt-stamp mt-3 inline-flex items-center gap-1.5 rounded-lg border-2 border-[#059669] bg-[#e3f4ec] px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[#047857]">
                    <ShieldCheck size={12} aria-hidden="true" />
                    {copy.receiptStamp}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ================================================================
            CINEMA-STYLE SYNCHRONIZED SUBTITLES
           ================================================================ */}
        {showSubtitles && hasStarted && !ended && (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center sm:inset-x-6 sm:bottom-4">
            <p
              key={`${lang}-${sceneIndex}`}
              aria-live="polite"
              className="cp-exp-subtitle-pill max-w-2xl rounded-2xl border border-[#dbf5b4]/30 bg-[#06241b]/92 px-3.5 py-2 text-center text-xs font-semibold leading-snug text-white shadow-xl backdrop-blur-md sm:px-5 sm:py-2.5 sm:text-sm"
            >
              {currentSceneCopy.narration}
            </p>
          </div>
        )}

        {/* ================================================================
            INITIAL INVITING POSTER OVERLAY (Before 1st Play)
           ================================================================ */}
        {!hasStarted && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0b3c2f]/80 p-5 text-center backdrop-blur-[3px]">
            <button
              type="button"
              onClick={handlePlayPause}
              aria-label={copy.watchCta}
              className="group flex flex-col items-center gap-3 focus-visible:outline-none"
            >
              <span className="grid h-16 w-16 place-items-center rounded-full bg-white text-[#0b3c2f] shadow-[0_18px_38px_-10px_rgba(4,24,18,0.55)] ring-4 ring-[#dbf5b4]/45 transition-transform duration-200 group-hover:scale-105 group-hover:bg-[#dbf5b4] group-active:scale-95 sm:h-20 sm:w-20">
                <Play size={30} className="ml-1 fill-current" aria-hidden="true" />
              </span>
              <div className="max-w-md space-y-1">
                <p className="text-lg font-extrabold tracking-tight text-white sm:text-2xl">
                  {copy.watchTitle}
                </p>
                <p className="text-xs leading-relaxed text-[#d7f3e5] sm:text-sm">
                  {copy.watchSubtitle}
                </p>
              </div>
              <span className="inline-flex items-center gap-2 rounded-full bg-[#dbf5b4] px-4 py-1.5 text-xs font-extrabold text-[#072920] shadow-xs transition-colors group-hover:bg-white">
                <Volume2 size={13} aria-hidden="true" />
                {copy.watchCta} · {formatClock(totalDurationMs, totalDurationMs)}
              </span>
            </button>
          </div>
        )}

        {/* ================================================================
            END-OF-VIDEO FINALE OVERLAY (At 40s)
           ================================================================ */}
        {ended && (
          <div
            className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#0b3c2f]/94 p-5 text-center backdrop-blur-md"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#dbf5b4] text-[#072920] shadow-md">
              <ShieldCheck size={24} strokeWidth={2.4} aria-hidden="true" />
            </span>
            <h4 className="mt-3 text-xl font-extrabold tracking-tight text-white sm:text-2xl">
              {copy.endHeadline}
            </h4>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[#d7f3e5] sm:text-sm">
              {copy.endSubline}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {onStartCtaClick ? (
                <button
                  type="button"
                  onClick={onStartCtaClick}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-[#dbf5b4] px-5 text-sm font-extrabold text-[#072920] shadow-sm transition-colors hover:bg-white"
                >
                  <span>{copy.startCircleCta}</span>
                  <ArrowRight size={15} strokeWidth={2.4} aria-hidden="true" />
                </button>
              ) : (
                <Link
                  to={ctaHref}
                  className="inline-flex h-11 items-center gap-2 rounded-full bg-[#dbf5b4] px-5 text-sm font-extrabold text-[#072920] shadow-sm transition-colors hover:bg-white"
                >
                  <span>{copy.startCircleCta}</span>
                  <ArrowRight size={15} strokeWidth={2.4} aria-hidden="true" />
                </Link>
              )}
              <button
                type="button"
                onClick={handleRestart}
                className="inline-flex h-11 items-center gap-2 rounded-full border border-white/25 bg-white/10 px-4 text-sm font-bold text-white transition-colors hover:bg-white/20"
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>{copy.replayCta}</span>
              </button>
              {onOpenFlyerPreview && (
                <button
                  type="button"
                  onClick={onOpenFlyerPreview}
                  className="inline-flex h-11 items-center gap-2 rounded-full border border-white/25 bg-white/10 px-4 text-sm font-bold text-white transition-colors hover:bg-white/20"
                >
                  <Sparkles size={14} aria-hidden="true" />
                  <span>Viral Flyers</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ====================================================================
          PLAYER SCRUBBER & TRANSPORT CONTROLS
         ==================================================================== */}
      <div className="border-t border-[#eef2f5] bg-white px-4 py-3.5 sm:px-5">
        {/* Scrubbable Progress Timeline with Scene Chapter Ticks */}
        <div
          ref={scrubberTrackRef}
          role="slider"
          tabIndex={0}
          aria-label="Explainer video timeline"
          aria-valuemin={0}
          aria-valuemax={Math.round(totalDurationSec)}
          aria-valuenow={Math.round(displayMs / 1000)}
          onClick={handleScrubPointer}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") seekToMs(elapsedMsRef.current + 3000, isPlaying);
            if (e.key === "ArrowLeft") seekToMs(elapsedMsRef.current - 3000, isPlaying);
          }}
          className="cp-exp-scrubber"
        >
          <div ref={scrubFillRef} className="cp-exp-scrubber-fill" style={{ width: "0%" }} />
          {/* Chapter tick markers */}
          {activeTimings.slice(1).map((s) => (
            <span
              key={s.id}
              aria-hidden="true"
              style={{ left: `${(s.startSec / totalDurationSec) * 100}%` }}
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-white"
            />
          ))}
          <div ref={scrubKnobRef} className="cp-exp-scrubber-knob" style={{ left: "0%" }} />
        </div>

        {/* Transport Buttons Row */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={handlePlayPause}
              aria-label={isPlaying ? "Pause explainer" : "Play explainer"}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#071913] px-3.5 text-xs font-bold text-white transition-transform hover:scale-[1.02] hover:bg-[#0d2a20] active:scale-95"
            >
              {isPlaying ? (
                <>
                  <Pause size={14} className="fill-current" aria-hidden="true" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play size={14} className="fill-current" aria-hidden="true" />
                  <span>{ended ? copy.replayCta : "Play"}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleRestart}
              aria-label="Restart explainer"
              title="Restart"
              className="grid h-9 w-9 place-items-center rounded-xl border border-[#e3e8ec] bg-[#f8fafb] text-[#3d4a56] transition-colors hover:bg-[#eef2f5]"
            >
              <RotateCcw size={14} aria-hidden="true" />
            </button>

            <span className="ml-1 text-xs font-bold text-[#0f1729] tabular-nums">
              {formatClock(displayMs, totalDurationMs)}{" "}
              <span className="text-[#94a3b8]">/ {formatClock(totalDurationMs, totalDurationMs)}</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {/* Audio Equalizer + Mute/Unmute */}
            <button
              type="button"
              onClick={handleToggleMute}
              aria-label={muted ? "Unmute narration" : "Mute narration"}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors ${
                muted
                  ? "border-[#e3e8ec] bg-[#f8fafb] text-[#64717d] hover:bg-[#eef2f5]"
                  : "border-[#059669]/25 bg-[#e3f4ec] text-[#047857] hover:bg-[#d4efe1]"
              }`}
            >
              {muted ? (
                <VolumeX size={14} aria-hidden="true" />
              ) : (
                <>
                  <Volume2 size={14} aria-hidden="true" />
                  <span
                    className={`cp-exp-eq ${!isPlaying ? "is-paused" : ""}`}
                    aria-hidden="true"
                  >
                    <span />
                    <span />
                    <span />
                  </span>
                </>
              )}
              <span className="hidden sm:inline">{muted ? "Muted" : "Sound"}</span>
            </button>

            {/* Subtitles CC Toggle */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic("tap");
                setShowSubtitles((s) => !s);
              }}
              aria-pressed={showSubtitles}
              aria-label="Toggle subtitles"
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-bold transition-colors ${
                showSubtitles
                  ? "border-[#059669]/25 bg-[#e3f4ec] text-[#047857]"
                  : "border-[#e3e8ec] bg-[#f8fafb] text-[#64717d] hover:bg-[#eef2f5]"
              }`}
            >
              <Subtitles size={14} aria-hidden="true" />
              <span className="hidden sm:inline">CC</span>
            </button>
          </div>
        </div>

        {/* Interactive 5-Scene Chapter Pills */}
        <div
          className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-5"
          role="tablist"
          aria-label="Explainer video chapters"
        >
          {activeTimings.map((scene, idx) => {
            const active = hasStarted && sceneIndex === idx && !ended;
            const completed = displayMs >= scene.endSec * 1000;
            return (
              <button
                key={scene.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => seekToMs(scene.startSec * 1000, true)}
                className={`group last:col-span-2 sm:last:col-span-1 flex items-center justify-between gap-1.5 rounded-xl border px-2.5 py-2 text-left text-[11px] font-bold transition-all ${
                  active
                    ? "border-[#071913] bg-[#071913] text-white shadow-xs"
                    : completed
                      ? "border-[#059669]/25 bg-[#e3f4ec] text-[#047857] hover:bg-[#d5efe2]"
                      : "border-[#e6ebef] bg-[#f8fafb] text-[#3d4a56] hover:bg-[#eef2f5]"
                }`}
              >
                <span className="truncate">{copy.scenes[idx].chapter}</span>
                <span className="shrink-0 text-[9.5px] opacity-65 tabular-nums">
                  {Math.round(scene.startSec)}s
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
