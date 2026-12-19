import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { accountLearningDb } from "@/lib/account-learning-db";
import {
  hydrateDelayedRecallState,
  isDelayedRecallHydrated,
  type RecallEntry,
} from "@/lib/delayed-recall";
import type { Deck } from "@/lib/decks";
import { forecastHorizon, type ForecastItem } from "@/lib/review-forecast";

// Due cards for the next week, shared by the dashboard forecast and the study reminders.

const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

export type ProgressDue = { deckId: string; cardId: string; due: number };

// Only rows due before the end of the forecast window are fetched, so this stays small
// even for large libraries; paging covers users with a big overdue backlog.
export async function fetchProgressDue(horizon: number): Promise<ProgressDue[] | null> {
  const { data: session } = await supabase.auth.getSession();
  const userId = session.session?.user.id;
  if (!userId) return null;

  const rows: ProgressDue[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await accountLearningDb()
      .from("card_progress")
      .select("deck_id, card_id, card_key, due_at")
      .eq("user_id", userId)
      .not("due_at", "is", null)
      .lt("due_at", new Date(horizon).toISOString())
      .order("due_at", { ascending: true })
      .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      if (!row.due_at) continue;
      rows.push({
        deckId: row.deck_id,
        // Reverse-direction progress is stored under "<cardId>:rev".
        cardId: row.card_id ?? row.card_key.replace(/:rev$/, ""),
        due: new Date(row.due_at).getTime(),
      });
    }
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows;
}

/** Review progress and delayed-recall entries for cards that still exist. */
export function buildDueItems(
  rows: ProgressDue[],
  decks: Deck[],
  getDeckRecall: (deckId: string) => RecallEntry[],
): ForecastItem[] {
  // Skip progress for deleted decks or cards so the numbers match what can be studied.
  const liveCards = new Map(decks.map((d) => [d.id, new Set(d.cards.map((c) => c.id))]));
  const isLive = (deckId: string, cardId: string) => liveCards.get(deckId)?.has(cardId) ?? false;

  const items: ForecastItem[] = [];
  for (const row of rows) {
    if (isLive(row.deckId, row.cardId)) items.push({ source: "review", ...row });
  }
  for (const deck of decks) {
    for (const entry of getDeckRecall(deck.id)) {
      if (isLive(deck.id, entry.cardId)) {
        items.push({ source: "recall", deckId: deck.id, cardId: entry.cardId, due: entry.due });
      }
    }
  }
  return items;
}

export function useProgressDue() {
  const [rows, setRows] = useState<ProgressDue[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const result = await fetchProgressDue(forecastHorizon(Date.now()));
        if (cancelled) return;
        setRows(result ?? []);
        setFailed(false);
      } catch (error) {
        if (cancelled) return;
        console.warn("[Forecast] Could not load review forecast:", error);
        setFailed(true);
      }
    };
    void load();
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT" || event === "USER_UPDATED") {
        void load();
      }
    });
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("stats:changed", load);
    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("stats:changed", load);
    };
  }, []);

  return { rows, failed };
}

export function useRecallVersion() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    if (!isDelayedRecallHydrated()) void hydrateDelayedRecallState();
    window.addEventListener("delayedRecall:changed", bump);
    return () => window.removeEventListener("delayedRecall:changed", bump);
  }, []);
  return version;
}
