import { useEffect, useMemo, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { getDeckRecall } from "@/lib/delayed-recall";
import { useDecks } from "@/lib/decks";
import { buildDueItems, useProgressDue, useRecallVersion } from "@/lib/due-items";
import { isNativeApp, onReminderTapped, scheduleReminderPlan } from "@/lib/native";
import { useReminderSettings } from "@/lib/use-reminders";
import { planReminders } from "@/lib/smart-reminders";
import { useStreak } from "@/lib/streak";

// Keeps the iOS study reminders in step with the learner's real schedule. Renders nothing.
export function ReminderScheduler() {
  const [native, setNative] = useState(false);
  const router = useRouter();

  useEffect(() => {
    if (!isNativeApp()) return;
    setNative(true);
    let unsubscribe: (() => void) | undefined;
    let disposed = false;
    void onReminderTapped((path) => router.history.push(path))
      .then((remove) => {
        if (disposed) remove();
        else unsubscribe = remove;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [router]);

  return native ? <ReminderSync /> : null;
}

function ReminderSync() {
  const { settings } = useReminderSettings();
  const { decks, isLoaded } = useDecks();
  const { rows } = useProgressDue();
  const recallVersion = useRecallVersion();
  const streak = useStreak();
  const streakDays = streak.current;
  const studiedToday = streak.week.some((day) => day.isToday && day.active);
  // Re-plan when the app comes back to the foreground on a new day.
  const [wakeCount, setWakeCount] = useState(0);

  useEffect(() => {
    // Another person may sign in on this phone next: drop the previous account's reminders.
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") void scheduleReminderPlan([]).catch(() => undefined);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setWakeCount((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const items = useMemo(
    () => (rows ? buildDueItems(rows, decks, getDeckRecall) : null),
    // recallVersion re-reads the delayed recall cache when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, decks, recallVersion],
  );

  useEffect(() => {
    // Turning reminders off cancels them right away; otherwise wait for real data.
    if (settings.enabled && (!isLoaded || !items)) return;
    const timer = window.setTimeout(() => {
      const plan = planReminders({
        settings,
        items: items ?? [],
        deckNames: Object.fromEntries(decks.map((deck) => [deck.id, deck.name])),
        hasCards: decks.some((deck) => deck.cards.length > 0),
        streak: { current: streakDays, studiedToday },
        now: Date.now(),
      });
      void scheduleReminderPlan(plan).catch((error) =>
        console.warn("[Reminders] Could not schedule:", error),
      );
    }, 800);
    return () => window.clearTimeout(timer);
  }, [settings, items, decks, isLoaded, streakDays, studiedToday, wakeCount]);

  return null;
}
