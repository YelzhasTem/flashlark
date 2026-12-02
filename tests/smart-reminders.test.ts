import assert from "node:assert/strict";
import test from "node:test";
import type { ForecastItem } from "../src/lib/review-forecast.ts";
import {
  COMEBACK_ID_BASE,
  DAILY_ID_BASE,
  DEFAULT_REMINDER_SETTINGS,
  STREAK_ID_BASE,
  parseClockTime,
  planReminders,
  safeReminderPath,
  type ReminderPlanInput,
} from "../src/lib/smart-reminders.ts";

const HOUR = 60 * 60 * 1000;
// Noon local time, so fixtures stay clear of midnight in any zone.
const now = new Date(2026, 11, 2, 12, 0, 0).getTime();
const dayAt = (offset: number, hour: number) =>
  new Date(2026, 11, 2 + offset, hour, 0, 0).getTime();

function input(overrides: Partial<ReminderPlanInput> = {}): ReminderPlanInput {
  return {
    settings: { ...DEFAULT_REMINDER_SETTINGS, enabled: true },
    items: [],
    deckNames: { a: "Spanish", b: "German" },
    hasCards: true,
    streak: { current: 0, studiedToday: false },
    now,
    ...overrides,
  };
}

const item = (
  deckId: string,
  cardId: string,
  due: number,
  source: "review" | "recall" = "review",
) => ({ source, deckId, cardId, due }) satisfies ForecastItem;

test("nothing is planned when reminders are off or there are no cards", () => {
  assert.deepEqual(planReminders(input({ settings: DEFAULT_REMINDER_SETTINGS })), []);
  assert.deepEqual(planReminders(input({ hasCards: false })), []);
});

test("daily reminders only on days with due cards, with cumulative counts and top deck", () => {
  const plan = planReminders(
    input({
      items: [
        item("a", "1", now - 2 * 24 * HOUR), // overdue
        item("a", "2", dayAt(0, 15)),
        item("b", "3", dayAt(0, 23)), // after today's 19:00 reminder
        item("b", "4", dayAt(3, 9)),
        item("b", "5", dayAt(3, 10)),
      ],
    }),
  );
  const daily = plan.filter((p) => p.kind === "daily");
  assert.deepEqual(
    daily.map((p) => [p.id - DAILY_ID_BASE, p.count]),
    [
      [0, 2],
      [1, 3],
      [2, 3],
      [3, 5],
      [4, 5],
      [5, 5],
      [6, 5],
    ],
  );
  assert.equal(daily[0].title, "2 cards ready to review");
  assert.match(daily[0].body, /Start with Spanish\./);
  assert.equal(daily[0].url, "/study/a");
  assert.equal(new Date(daily[0].at).getHours(), 19);
});

test("quiet days are skipped and past reminder times are not scheduled", () => {
  const evening = new Date(2026, 11, 2, 20, 0, 0).getTime();
  const plan = planReminders(input({ now: evening, items: [item("a", "1", dayAt(2, 9))] }));
  const daily = plan.filter((p) => p.kind === "daily");
  assert.deepEqual(
    daily.map((p) => p.id - DAILY_ID_BASE),
    [2, 3, 4, 5, 6],
  );
});

test("a card due in both directions or modes counts once per source", () => {
  const plan = planReminders(
    input({
      items: [
        item("a", "1", now - HOUR),
        item("a", "1", now - 2 * HOUR),
        item("a", "1", now - HOUR, "recall"),
      ],
    }),
  );
  assert.equal(plan.find((p) => p.id === DAILY_ID_BASE)?.count, 2);
});

test("recall decks open the delayed recall screen", () => {
  const plan = planReminders(input({ items: [item("b", "9", now - HOUR, "recall")] }));
  assert.equal(plan[0].url, "/recall/b");
});

test("streak saver: today when not studied yet, tomorrow when already studied", () => {
  const notYet = planReminders(input({ streak: { current: 5, studiedToday: false } }));
  assert.deepEqual(
    notYet.filter((p) => p.kind === "streak").map((p) => p.id),
    [STREAK_ID_BASE],
  );
  assert.equal(notYet.find((p) => p.kind === "streak")?.title, "Keep your 5-day streak 🔥");

  const done = planReminders(input({ streak: { current: 5, studiedToday: true } }));
  assert.deepEqual(
    done.filter((p) => p.kind === "streak").map((p) => p.id),
    [STREAK_ID_BASE + 1],
  );

  const noStreak = planReminders(input({ streak: { current: 0, studiedToday: false } }));
  assert.equal(noStreak.filter((p) => p.kind === "streak").length, 0);

  const off = planReminders(
    input({
      settings: { ...DEFAULT_REMINDER_SETTINGS, enabled: true, streakSaver: false },
      streak: { current: 5, studiedToday: false },
    }),
  );
  assert.equal(off.filter((p) => p.kind === "streak").length, 0);
});

test("streak saver close to the daily reminder is folded into it", () => {
  const plan = planReminders(
    input({
      settings: {
        ...DEFAULT_REMINDER_SETTINGS,
        enabled: true,
        streakTime: { hour: 19, minute: 30 },
      },
      items: [item("a", "1", now - HOUR)],
      streak: { current: 3, studiedToday: false },
    }),
  );
  assert.equal(plan.filter((p) => p.kind === "streak").length, 0);
  assert.match(plan[0].body, /3-day streak/);
});

test("two comeback reminders after the daily window, at the reminder time", () => {
  const plan = planReminders(input());
  const comeback = plan.filter((p) => p.kind === "comeback");
  assert.deepEqual(
    comeback.map((p) => p.id),
    [COMEBACK_ID_BASE, COMEBACK_ID_BASE + 1],
  );
  assert.equal(comeback[0].at, dayAt(8, 19));
  assert.equal(comeback[1].at, dayAt(14, 19));
  assert.ok(plan.length <= 11, "stays far below the iOS limit of 64 pending notifications");
});

test("plan is sorted and ids are unique", () => {
  const plan = planReminders(
    input({
      items: [item("a", "1", now - HOUR)],
      streak: { current: 2, studiedToday: false },
    }),
  );
  assert.deepEqual(
    plan.map((p) => p.at),
    [...plan.map((p) => p.at)].sort((a, b) => a - b),
  );
  assert.equal(new Set(plan.map((p) => p.id)).size, plan.length);
});

test("time parsing and tapped-notification paths", () => {
  assert.deepEqual(parseClockTime("07:05"), { hour: 7, minute: 5 });
  assert.equal(parseClockTime("24:00"), null);
  assert.equal(parseClockTime("nope"), null);
  assert.equal(
    safeReminderPath("/study/123e4567-e89b-12d3-a456-426614174000"),
    "/study/123e4567-e89b-12d3-a456-426614174000",
  );
  assert.equal(safeReminderPath("/dashboard"), "/dashboard");
  assert.equal(safeReminderPath("https://evil.example"), null);
  assert.equal(safeReminderPath("//evil.example/study/x"), null);
  assert.equal(safeReminderPath(42), null);
});
