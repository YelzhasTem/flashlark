import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { LEARNING_LANGUAGE_CODES } from "@/lib/languages";
import { CARD_SIDE_MAX_LENGTH } from "@/lib/card-limits";
import { getCloudSpeech } from "@/lib/cloud-speech.server";

/** Natural-voice MP3 (base64) for a card side, or null to use the device voice instead. */
export const getCloudSpeechAudio = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      // A little above the card limit, for cards saved before the limit existed.
      text: z
        .string()
        .min(1)
        .max(CARD_SIDE_MAX_LENGTH * 2),
      language: z.enum(LEARNING_LANGUAGE_CODES),
      speed: z.enum(["normal", "slow"]).default("normal"),
    }),
  )
  .handler(async ({ data, context }) => ({
    audio: await getCloudSpeech({
      userId: context.userId,
      text: data.text,
      language: data.language,
      speed: data.speed,
    }),
  }));
