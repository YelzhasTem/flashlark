// Pure planning for "smart" study reminders. No Capacitor, Supabase or React imports,
// so the rules can be unit-tested with plain Node. The native side (src/lib/native.ts)
// turns the plan into iOS local notifications.

import type { ForecastItem, ForecastSource } from "./review-forecast";

export type ClockTime = { hour: number; minute: number };

export type ReminderSettings = {
  enabled: boolean;
  time: ClockTime;
  streakSaver: boolean;
  streakTime: ClockTime;
};

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: false,
  time: { hour: 19, minute: 0 },
  streakSaver: true,
  streakTime: { hour: 21, minute: 0 },
};

export const REMINDER_PRESETS: { label: string; time: ClockTime }[] = [
  { label: "Morning", time: { hour: 8, minute: 0 } },
  { label: "Midday", time: { hour: 13, minute: 0 } },
  { label: "Evening", time: { hour: 19, minute: 0 } },
];

// Notification ids. The old fixed daily reminder used 1001; it is always cancelled.
export const LEGACY_REMINDER_ID = 1001;
export const DAILY_ID_BASE = 2000; // + day offset 0..6
export const STREAK_ID_BASE = 2100; // + day offset 0..1
export const COMEBACK_ID_BASE = 2200; // + index 0..1
export const ALL_REMINDER_IDS = [
  LEGACY_REMINDER_ID,
  ...Array.from({ length: 7 }, (_, i) => DAILY_ID_BASE + i),
  STREAK_ID_BASE,
  STREAK_ID_BASE + 1,
  COMEBACK_ID_BASE,
  COMEBACK_ID_BASE + 1,
];

export const DAILY_DAYS = 7; // matches the 7-day due-date window the app loads
export const COMEBACK_DAYS = [8, 14]; // gentle nudges if the app is not opened at all
const SECONDS_PER_CARD = 8;
// A streak reminder this close to the daily one is folded into it instead.
const MERGE_WINDOW_MS = 60 * 60 * 1000;

export type PlannedReminder = {
  id: number;
  kind: "daily" | "streak" | "comeback";
  at: number; // epoch ms
  title: string;
  body: string;
  url: string; // in-app path opened when the notification is tapped
  count?: number;
};

export type ReminderPlanInput = {
  settings: ReminderSettings;
  items: ForecastItem[]; // due cards from the app's 7-day window, already filtered to live cards
  deckNames: Record<string, string>;
  hasCards: boolean;
  streak: { current: number; studiedToday: boolean };
  now: number;
};

export function atLocalTime(now: number, dayOffset: number, time: ClockTime) {
  const d = new Date(now);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(time.hour, time.minute, 0, 0);
  return d.getTime();
}

export function parseClockTime(value: string): ClockTime | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

export function formatClockTime(time: ClockTime) {
  return `${String(time.hour).padStart(2, "0")}:${String(time.minute).padStart(2, "0")}`;
}

export function sameClockTime(a: ClockTime, b: ClockTime) {
  return a.hour === b.hour && a.minute === b.minute;
}

function studyPath(source: ForecastSource, deckId: string) {
  return source === "recall" ? `/recall/${deckId}` : `/study/${deckId}`;
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

/** Cards due by `at` (each card once per source), and the deck with the most of them. */
export function dueBy(items: ForecastItem[], at: number) {
  const seen = new Set<string>();
  const byDeck = new Map<string, { deckId: string; source: ForecastSource; count: number }>();
  for (const item of items) {
    if (!Number.isFinite(item.due) || item.due > at) continue;
    const key = `${item.source}:${item.deckId}:${item.cardId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const deckKey = `${item.source}:${item.deckId}`;
    const entry = byDeck.get(deckKey) ?? { deckId: item.deckId, source: item.source, count: 0 };
    entry.count += 1;
    byDeck.set(deckKey, entry);
  }
  let top: { deckId: string; source: ForecastSource; count: number } | null = null;
  for (const entry of byDeck.values()) {
    if (!top || entry.count > top.count) top = entry;
  }
  return { count: seen.size, top };
}

function minutesFor(count: number) {
  return Math.max(1, Math.round((count * SECONDS_PER_CARD) / 60));
}

/**
 * Builds the notifications to schedule from now on. Called again whenever the app opens
 * or the learner studies, so every plan assumes no studying happens before it fires.
 */
export function planReminders(input: ReminderPlanInput): PlannedReminder[] {
  const { settings, items, deckNames, hasCards, streak, now } = input;
  if (!settings.enabled || !hasCards) return [];

  const plan: PlannedReminder[] = [];

  for (let day = 0; day < DAILY_DAYS; day++) {
    const at = atLocalTime(now, day, settings.time);
    if (at <= now) continue;
    const { count, top } = dueBy(items, at);
    if (count === 0) continue; // nothing to review: stay quiet
    const deckName = top ? deckNames[top.deckId] : undefined;
    const parts = [`About ${minutesFor(count)} min.`];
    if (deckName) parts.push(`Start with ${deckName}.`);
    plan.push({
      id: DAILY_ID_BASE + day,
      kind: "daily",
      at,
      title: `${plural(count, "card", "cards")} ready to review`,
      body: parts.join(" "),
      url: top ? studyPath(top.source, top.deckId) : "/dashboard",
      count,
    });
  }

  if (settings.streakSaver && streak.current > 0) {
    // Today only matters if the learner has not studied yet. Tomorrow's reminder assumes
    // the app is not opened again; opening it reschedules everything.
    const days = streak.studiedToday ? [1] : [0, 1];
    for (const day of days) {
      const at = atLocalTime(now, day, settings.streakTime);
      if (at <= now) continue;
      // Not studying today breaks the streak before tomorrow's reminder could save it.
      if (day === 1 && !streak.studiedToday) continue;
      const { top } = dueBy(items, at);
      const title = `Keep your ${streak.current}-day streak 🔥`;
      const body = "It ends at midnight. One short review keeps it going.";
      const daily = plan.find((p) => p.kind === "daily" && Math.abs(p.at - at) < MERGE_WINDOW_MS);
      if (daily) {
        daily.body = `${daily.body} It also keeps your ${streak.current}-day streak 🔥`;
        continue;
      }
      plan.push({
        id: STREAK_ID_BASE + day,
        kind: "streak",
        at,
        title,
        body,
        url: top ? studyPath(top.source, top.deckId) : "/dashboard",
      });
    }
  }

  COMEBACK_DAYS.forEach((day, index) => {
    const at = atLocalTime(now, day, settings.time);
    const { count, top } = dueBy(items, at);
    plan.push({
      id: COMEBACK_ID_BASE + index,
      kind: "comeback",
      at,
      title: index === 0 ? "Your words miss you" : "Pick up where you left off",
      body:
        count > 0
          ? `${plural(count, "card is", "cards are")} waiting. A few minutes is enough to catch up.`
          : "A few minutes of review keeps your words fresh.",
      url: top ? studyPath(top.source, top.deckId) : "/dashboard",
      count: count || undefined,
    });
  });

  return plan.sort((a, b) => a.at - b.at);
}

/** Only in-app paths are opened from a notification. */
export function safeReminderPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (!/^\/(dashboard|study\/[\w-]+|recall\/[\w-]+)$/.test(value)) return null;
  return value;
}
