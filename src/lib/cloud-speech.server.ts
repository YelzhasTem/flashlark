// Natural cloud voices for read-aloud (Google Cloud Text-to-Speech, Chirp 3 HD).
// Every spoken text is kept as an MP3 in a private Supabase bucket, so a word is paid for once
// and then served to everyone from storage. A daily character limit in the database keeps the
// cost inside Google's free tier. Any problem returns null and the app uses the phone's voice.
import { createHash } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getRequest } from "@tanstack/react-start/server";
import type { LearningLanguage } from "@/lib/languages";

export type CloudSpeechSpeed = "normal" | "slow";

const BUCKET = "speech-cache";
const GOOGLE_TTS_ENDPOINT = "https://texttospeech.googleapis.com/v1/text:synthesize";
const GOOGLE_TIMEOUT_MS = 10_000;
// Bump when the voice or settings change, so old recordings are not reused.
const CACHE_VERSION = "v1";
const DEFAULT_VOICE = "Kore";

const GOOGLE_LOCALES: Record<LearningLanguage, string> = {
  en: "en-US",
  es: "es-ES",
  fr: "fr-FR",
  de: "de-DE",
  "zh-CN": "cmn-CN",
  ja: "ja-JP",
  ko: "ko-KR",
  ru: "ru-RU",
  pt: "pt-BR",
  it: "it-IT",
};

const SPEAKING_RATES: Record<CloudSpeechSpeed, number> = { normal: 0.95, slow: 0.7 };

let adminClient: SupabaseClient | null = null;

function getAdminClient() {
  if (adminClient) return adminClient;
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) return null;
  adminClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return adminClient;
}

// On Vercel the request carries waitUntil, which keeps the function alive for background work.
function runAfterResponse(work: Promise<unknown>) {
  const guarded = work.catch(() => console.error("[Cloud speech] Could not cache audio."));
  try {
    const request = getRequest() as Request & { waitUntil?: (promise: Promise<unknown>) => void };
    request?.waitUntil?.(guarded);
  } catch {
    // No request context: the promise still runs.
  }
}

export function isCloudSpeechConfigured() {
  return Boolean(process.env.GOOGLE_TTS_API_KEY);
}

/** Text as it is spoken and cached: trimmed, with runs of spaces made one. */
export function normalizeSpeechText(text: string) {
  return text.normalize("NFC").replace(/\s+/g, " ").trim();
}

function voiceName(language: LearningLanguage) {
  const voice = (process.env.GOOGLE_TTS_VOICE || DEFAULT_VOICE).replace(/[^A-Za-z0-9-]/g, "");
  return `${GOOGLE_LOCALES[language]}-Chirp3-HD-${voice || DEFAULT_VOICE}`;
}

function cachePath(text: string, language: LearningLanguage, speed: CloudSpeechSpeed) {
  const key = createHash("sha256")
    .update([CACHE_VERSION, voiceName(language), speed, text].join("\u0000"))
    .digest("hex");
  return `${language}/${key.slice(0, 2)}/${key}.mp3`;
}

async function readCache(client: SupabaseClient, path: string) {
  const { data, error } = await client.storage.from(BUCKET).download(path);
  if (error || !data) return null;
  return Buffer.from(await data.arrayBuffer()).toString("base64");
}

async function synthesizeWithGoogle(
  text: string,
  language: LearningLanguage,
  speed: CloudSpeechSpeed,
): Promise<string | null> {
  const apiKey = process.env.GOOGLE_TTS_API_KEY;
  if (!apiKey) return null;
  const response = await fetch(GOOGLE_TTS_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey },
    body: JSON.stringify({
      input: { text },
      voice: { languageCode: GOOGLE_LOCALES[language], name: voiceName(language) },
      audioConfig: { audioEncoding: "MP3", speakingRate: SPEAKING_RATES[speed] },
    }),
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!response.ok) {
    // The body can echo the request; log only the status.
    console.error(`[Cloud speech] Google TTS failed with HTTP ${response.status}.`);
    return null;
  }
  const json = (await response.json()) as { audioContent?: unknown };
  return typeof json.audioContent === "string" && json.audioContent ? json.audioContent : null;
}

/**
 * Returns base64 MP3 audio for the text, or null when cloud speech is off, over today's limit
 * or failing, so the caller can fall back to the device voice.
 */
export async function getCloudSpeech(options: {
  userId: string;
  text: string;
  language: LearningLanguage;
  speed: CloudSpeechSpeed;
}): Promise<string | null> {
  if (!isCloudSpeechConfigured()) return null;
  const client = getAdminClient();
  if (!client) return null;
  const text = normalizeSpeechText(options.text);
  if (!text) return null;
  const path = cachePath(text, options.language, options.speed);

  try {
    const cached = await readCache(client, path);
    if (cached) return cached;

    const { data: allowed, error } = await client.rpc("consume_cloud_speech_chars", {
      p_user_id: options.userId,
      p_chars: Array.from(text).length,
    });
    if (error || allowed !== true) return null;

    const audio = await synthesizeWithGoogle(text, options.language, options.speed);
    if (!audio) return null;

    // Answer right away and save the recording in the background.
    runAfterResponse(
      client.storage
        .from(BUCKET)
        .upload(path, Buffer.from(audio, "base64"), { contentType: "audio/mpeg", upsert: true })
        .then(({ error: uploadError }) => {
          if (uploadError) console.error("[Cloud speech] Could not cache audio.");
        }),
    );
    return audio;
  } catch {
    console.error("[Cloud speech] Request failed.");
    return null;
  }
}
