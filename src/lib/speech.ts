// Reads card text aloud. Signed-in users get natural cloud voices (Google, cached on the server);
// otherwise, offline, or when the cloud is unavailable, the device's built-in voices (Web Speech
// API) read it, which needs no network and works in the iOS app's WebView too.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { getCloudSpeechAudio } from "@/lib/cloud-speech.functions";
import { getLearningLanguageOption, type LearningLanguage } from "@/lib/languages";
import { splitTextForSpeech } from "@/lib/speech-chunks";

const SPEECH_LOCALES: Record<LearningLanguage, string> = {
  en: "en-US",
  es: "es-ES",
  fr: "fr-FR",
  de: "de-DE",
  "zh-CN": "zh-CN",
  ja: "ja-JP",
  ko: "ko-KR",
  ru: "ru-RU",
  pt: "pt-BR",
  it: "it-IT",
};

// Joke voices that iOS and macOS list next to the real ones.
const NOVELTY_VOICES = new Set(
  [
    "albert",
    "bad news",
    "bahh",
    "bells",
    "boing",
    "bubbles",
    "cellos",
    "deranged",
    "good news",
    "hysterical",
    "jester",
    "organ",
    "pipe organ",
    "superstar",
    "trinoids",
    "whisper",
    "wobble",
    "zarvox",
  ].map((name) => name.toLowerCase()),
);

function synth(): SpeechSynthesis | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  return window.speechSynthesis;
}

export function isSpeechSupported() {
  return synth() !== null && typeof SpeechSynthesisUtterance !== "undefined";
}

function normalizeTag(tag: string) {
  return tag.replace(/_/g, "-").toLowerCase();
}

// Voices load asynchronously in Chrome and Safari; the first getVoices() call can be empty.
function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  const speech = synth();
  if (!speech) return Promise.resolve([]);
  const voices = speech.getVoices();
  if (voices.length) return Promise.resolve(voices);
  return new Promise((resolve) => {
    const done = () => {
      speech.removeEventListener("voiceschanged", done);
      clearTimeout(timer);
      resolve(speech.getVoices());
    };
    const timer = setTimeout(done, 1000);
    speech.addEventListener("voiceschanged", done);
  });
}

// iOS and macOS ship small "compact" voices by default and list the better downloaded ones as
// "(Enhanced)" or "(Premium)"; Chrome's "Google" voices are also clearer than its fallbacks.
function voiceQuality(voice: SpeechSynthesisVoice) {
  const name = voice.name.toLowerCase();
  if (name.includes("premium")) return 3;
  if (name.includes("enhanced") || name.includes("siri") || name.includes("neural")) return 2;
  if (name.startsWith("google")) return 1;
  return 0;
}

function pickVoice(voices: SpeechSynthesisVoice[], locale: string) {
  const wanted = normalizeTag(locale);
  const primary = wanted.split("-")[0];
  const candidates = voices.filter((voice) => {
    const tag = normalizeTag(voice.lang);
    return (
      (tag === primary || tag.startsWith(`${primary}-`)) &&
      !NOVELTY_VOICES.has(voice.name.toLowerCase())
    );
  });
  const score = (voice: SpeechSynthesisVoice) =>
    (normalizeTag(voice.lang) === wanted ? 8 : 0) +
    voiceQuality(voice) * 2 +
    (voice.default ? 1 : 0);
  return candidates.sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** Starts loading the voice list early, so the first tap can speak right away. */
export function prepareSpeech() {
  void loadVoices();
}

// Chrome can drop an utterance that is garbage collected before it ends, so keep a reference.
let activeUtterances: SpeechSynthesisUtterance[] = [];
let speakRun = 0;
let finishActive: ((result: SpeakResult) => void) | null = null;

export function stopSpeaking() {
  speakRun++;
  activeUtterances = [];
  // Engines differ in which events a cancelled queue fires, so settle the caller here.
  finishActive?.("interrupted");
  finishActive = null;
  synth()?.cancel();
  if (audioElement) {
    audioElement.onended = null;
    audioElement.onerror = null;
    audioElement.pause();
  }
}

export type SpeakResult = "done" | "interrupted" | "no-voice" | "unsupported";

export type SpeakOptions = {
  /** Speech speed, 1 is the engine's normal pace. Defaults to a slightly slower 0.95. */
  rate?: number;
};

// ---- Cloud voices ----

// 50 ms of silent WAV, played inside a tap so iOS lets the same element play later, after a fetch.
const SILENT_WAV =
  "data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA";
const CLOUD_TIMEOUT_MS = 8_000;
const CLOUD_CACHE_LIMIT = 200;

let audioElement: HTMLAudioElement | null = null;
let speechUnlocked = false;
let audioUnlocked = false;
// Recent recordings on this page, so flipping back to a card plays at once without a request.
const cloudAudioCache = new Map<string, string>();
// Texts the server could not voice (limit reached, not configured) are read by the device.
const cloudMisses = new Set<string>();

function getAudioElement() {
  if (typeof window === "undefined" || typeof Audio === "undefined") return null;
  if (!audioElement) {
    audioElement = new Audio();
    audioElement.preload = "auto";
    audioElement.setAttribute("playsinline", "");
  }
  return audioElement;
}

/** Call inside a tap: lets audio and speech start later, after an await, on iOS. */
function unlockMediaInGesture() {
  if (!audioUnlocked) {
    const audio = getAudioElement();
    if (audio) {
      audioUnlocked = true;
      audio.src = SILENT_WAV;
      void audio.play().catch(() => {
        audioUnlocked = false;
      });
    }
  }
  if (!speechUnlocked && isSpeechSupported()) {
    speechUnlocked = true;
    const utterance = new SpeechSynthesisUtterance(" ");
    utterance.volume = 0;
    synth()?.speak(utterance);
  }
}

function cloudSpeed(options: SpeakOptions) {
  return (options.rate ?? 0.95) < 0.85 ? "slow" : "normal";
}

function cloudKey(text: string, language: LearningLanguage, speed: string) {
  return `${language}\u0000${speed}\u0000${text.replace(/\s+/g, " ").trim()}`;
}

// Requests already on their way, so a tap during a prefetch waits for it instead of asking again.
const cloudInFlight = new Map<string, Promise<string | null>>();

function rememberCloudAudio(key: string, url: string) {
  cloudAudioCache.set(key, url);
  if (cloudAudioCache.size > CLOUD_CACHE_LIMIT) {
    const oldest = cloudAudioCache.keys().next().value;
    if (oldest !== undefined) cloudAudioCache.delete(oldest);
  }
}

function requestCloudAudio(
  text: string,
  language: LearningLanguage,
  speed: "normal" | "slow",
): Promise<string | null> {
  const key = cloudKey(text, language, speed);
  const cached = cloudAudioCache.get(key);
  if (cached) return Promise.resolve(cached);
  if (cloudMisses.has(key)) return Promise.resolve(null);
  if (typeof navigator !== "undefined" && navigator.onLine === false) return Promise.resolve(null);
  const running = cloudInFlight.get(key);
  if (running) return running;

  const request = (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return null;
      const result = await getCloudSpeechAudio({ data: { text, language, speed } });
      if (!result.audio) {
        cloudMisses.add(key);
        return null;
      }
      const url = `data:audio/mpeg;base64,${result.audio}`;
      rememberCloudAudio(key, url);
      return url;
    } catch {
      return null;
    } finally {
      cloudInFlight.delete(key);
    }
  })();
  cloudInFlight.set(key, request);
  return request;
}

async function fetchCloudAudio(
  text: string,
  language: LearningLanguage,
  speed: "normal" | "slow",
): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      requestCloudAudio(text, language, speed),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), CLOUD_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Loads the natural-voice recording for text that is likely to be played soon (the card on
 * screen), so the speaker button plays at once instead of waiting for the server.
 */
export function prefetchSpeech(
  text: string,
  language: LearningLanguage,
  options: SpeakOptions = {},
) {
  if (!text.trim() || !isSpeechSupported()) return;
  void requestCloudAudio(text, language, cloudSpeed(options));
}

/** Plays a recording; resolves "done", "interrupted", or null when it could not start. */
function playCloudAudio(url: string, run: number): Promise<SpeakResult | null> {
  const audio = getAudioElement();
  if (!audio) return Promise.resolve(null);
  return new Promise((settle) => {
    let settled = false;
    let started = false;
    const resolve = (result: SpeakResult | null) => {
      if (settled) return;
      settled = true;
      if (finishActive === resolveActive) finishActive = null;
      audio.onended = null;
      audio.onerror = null;
      settle(result);
    };
    const resolveActive = (result: SpeakResult) => resolve(result);
    finishActive = resolveActive;
    audio.onended = () => resolve(run === speakRun ? "done" : "interrupted");
    audio.onerror = () => resolve(started ? "interrupted" : null);
    audio.src = url;
    audio.playbackRate = 1;
    audio.play().then(
      () => {
        started = true;
      },
      () => resolve(null),
    );
  });
}

/**
 * Reads text aloud in the given language, stopping anything already being read. Long text is
 * read piece by piece so engines that cut off long utterances still read all of it.
 */
export async function speakText(
  text: string,
  language: LearningLanguage,
  options: SpeakOptions = {},
): Promise<SpeakResult> {
  const speech = synth();
  if (!speech || !isSpeechSupported()) return "unsupported";
  const pieces = splitTextForSpeech(text);
  if (!pieces.length) return "done";

  stopSpeaking();
  const run = speakRun;
  unlockMediaInGesture();

  const speed = cloudSpeed(options);
  const cloudUrl = await fetchCloudAudio(text, language, speed);
  if (run !== speakRun) return "interrupted";
  if (cloudUrl) {
    const played = await playCloudAudio(cloudUrl, run);
    if (played) return played;
    if (run !== speakRun) return "interrupted";
  }
  return speakWithDevice(speech, pieces, language, run, options);
}

async function speakWithDevice(
  speech: SpeechSynthesis,
  pieces: string[],
  language: LearningLanguage,
  run: number,
  options: SpeakOptions,
): Promise<SpeakResult> {
  const locale = SPEECH_LOCALES[language] ?? language;
  // Speech was unlocked in the tap (unlockMediaInGesture), so it may start after an await.
  let voices = speech.getVoices();
  if (!voices.length) {
    voices = await loadVoices();
    if (run !== speakRun) return "interrupted";
  }
  const voice = pickVoice(voices, locale);
  // With voices listed but none in this language the engine would read with a wrong accent.
  if (voices.length && !voice) return "no-voice";

  return new Promise<SpeakResult>((settle) => {
    let settled = false;
    const resolve = (result: SpeakResult) => {
      if (settled) return;
      settled = true;
      if (finishActive === resolve) finishActive = null;
      settle(result);
    };
    finishActive = resolve;
    let remaining = pieces.length;
    activeUtterances = pieces.map((piece) => {
      const utterance = new SpeechSynthesisUtterance(piece);
      utterance.lang = voice?.lang ?? locale;
      if (voice) utterance.voice = voice;
      utterance.rate = options.rate ?? 0.95;
      utterance.onend = () => {
        remaining--;
        if (remaining === 0) resolve(run === speakRun ? "done" : "interrupted");
      };
      utterance.onerror = () => resolve("interrupted");
      return utterance;
    });
    // Safari sometimes stays paused after the app returns from the background.
    if (speech.paused) speech.resume();
    for (const utterance of activeUtterances) speech.speak(utterance);
  });
}

/** Speaks text and tells the user when the device has no voice for the language. */
export async function speakAloud(
  text: string,
  language: LearningLanguage,
  options: SpeakOptions = {},
) {
  const result = await speakText(text, language, options);
  if (result === "no-voice") {
    toast.error(
      `This device has no ${getLearningLanguageOption(language).label} voice. You can add one in the system speech settings.`,
      { id: `no-voice-${language}` },
    );
  }
  return result;
}

/**
 * iOS lets a page start speech only from a tap until the page has spoken once. Auto-speak runs
 * after a render, not in the tap itself, so with auto-speak on the first tap anywhere in the app
 * speaks an empty phrase to allow later speech. Returns a cleanup function.
 */
export function installSpeechUnlock() {
  if (typeof window === "undefined") return () => {};
  const events = ["touchend", "click", "keydown"] as const;
  const unlock = () => {
    if ((speechUnlocked && audioUnlocked) || !isAutoSpeakEnabled() || !isSpeechSupported()) {
      return;
    }
    unlockMediaInGesture();
    for (const name of events) window.removeEventListener(name, unlock, true);
  };
  for (const name of events) window.addEventListener(name, unlock, true);
  return () => {
    for (const name of events) window.removeEventListener(name, unlock, true);
  };
}

const AUTO_SPEAK_KEY = "flashlark.autoSpeak.v1";
const AUTO_SPEAK_EVENT = "autoSpeak:changed";

export function isAutoSpeakEnabled() {
  try {
    return localStorage.getItem(AUTO_SPEAK_KEY) === "1";
  } catch {
    return false;
  }
}

export function setAutoSpeakEnabled(on: boolean) {
  try {
    if (on) localStorage.setItem(AUTO_SPEAK_KEY, "1");
    else localStorage.removeItem(AUTO_SPEAK_KEY);
  } catch {
    // Storage can be unavailable (private mode); the setting then lasts for this page only.
  }
  window.dispatchEvent(new Event(AUTO_SPEAK_EVENT));
}

/** Whether cards are read aloud automatically when they open. Saved on this device. */
export function useAutoSpeak(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(isAutoSpeakEnabled());
    sync();
    window.addEventListener(AUTO_SPEAK_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(AUTO_SPEAK_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return [on, setAutoSpeakEnabled];
}
