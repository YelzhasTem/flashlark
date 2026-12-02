import { deckCsvFileName, downloadDeckCsv, serializeDeckCsv } from "@/lib/deck-csv";
import {
  ALL_REMINDER_IDS,
  DEFAULT_REMINDER_SETTINGS,
  LEGACY_REMINDER_ID,
  safeReminderPath,
  type ClockTime,
  type PlannedReminder,
  type ReminderSettings,
} from "@/lib/smart-reminders";

type CapacitorGlobal = { isNativePlatform?: () => boolean; getPlatform?: () => string };
type CsvDeck = Parameters<typeof downloadDeckCsv>[0];

// True when the web app runs inside the Capacitor iOS/Android shell.
export function isNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  const capacitor = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return Boolean(capacitor?.isNativePlatform?.());
}

// Native plugins are imported lazily so the website bundle and SSR never load them.

export function hapticSuccess() {
  if (!isNativeApp()) return;
  void import("@capacitor/haptics")
    .then(({ Haptics, NotificationType }) =>
      Haptics.notification({ type: NotificationType.Success }),
    )
    .catch(() => undefined);
}

export function hapticError() {
  if (!isNativeApp()) return;
  void import("@capacitor/haptics")
    .then(({ Haptics, NotificationType }) => Haptics.notification({ type: NotificationType.Error }))
    .catch(() => undefined);
}

export function hapticTap() {
  if (!isNativeApp()) return;
  void import("@capacitor/haptics")
    .then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Light }))
    .catch(() => undefined);
}

// A blob download does nothing inside the iOS web view, so the app writes the file
// to its cache and opens the system share sheet (Save to Files, AirDrop, Mail...).
export async function exportDeckCsv(deck: CsvDeck) {
  if (!isNativeApp()) {
    downloadDeckCsv(deck);
    return;
  }
  const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
    import("@capacitor/filesystem"),
    import("@capacitor/share"),
  ]);
  const fileName = deckCsvFileName(deck.name);
  const { uri } = await Filesystem.writeFile({
    path: fileName,
    data: `\uFEFF${serializeDeckCsv(deck.cards)}`,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });
  await Share.share({ title: deck.name, files: [uri] });
}

// Study reminders: local notifications planned on the device (no server involved).
// The plan itself lives in smart-reminders.ts; this file only talks to iOS.

const REMINDER_SETTINGS_KEY = "flashlark.reminders.v1";
const REMINDER_PROMPT_DISMISSED_KEY = "flashlark.reminders.promptDismissed.v1";
export const REMINDERS_CHANGED_EVENT = "reminders:changed";
export const REMINDERS_PLANNED_EVENT = "reminders:planned";

function readStorage(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode or blocked storage: the setting only lasts for this session.
  }
}

function validTime(value: unknown): ClockTime | null {
  const time = value as Partial<ClockTime> | null;
  if (!time || typeof time.hour !== "number" || typeof time.minute !== "number") return null;
  if (time.hour < 0 || time.hour > 23 || time.minute < 0 || time.minute > 59) return null;
  return { hour: Math.floor(time.hour), minute: Math.floor(time.minute) };
}

/** Stored settings, or null when the learner has never chosen anything on this device. */
export function getStoredReminderSettings(): ReminderSettings | null {
  const raw = readStorage(REMINDER_SETTINGS_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ReminderSettings>;
    return {
      enabled: parsed.enabled === true,
      time: validTime(parsed.time) ?? DEFAULT_REMINDER_SETTINGS.time,
      streakSaver: parsed.streakSaver !== false,
      streakTime: validTime(parsed.streakTime) ?? DEFAULT_REMINDER_SETTINGS.streakTime,
    };
  } catch {
    return null;
  }
}

export function getReminderSettings(): ReminderSettings {
  return getStoredReminderSettings() ?? DEFAULT_REMINDER_SETTINGS;
}

function storeReminderSettings(settings: ReminderSettings) {
  writeStorage(REMINDER_SETTINGS_KEY, JSON.stringify(settings));
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REMINDERS_CHANGED_EVENT));
}

export function isReminderPromptDismissed() {
  return readStorage(REMINDER_PROMPT_DISMISSED_KEY) === "1";
}

export function dismissReminderPrompt() {
  writeStorage(REMINDER_PROMPT_DISMISSED_KEY, "1");
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REMINDERS_CHANGED_EVENT));
}

/**
 * Carries over the old fixed daily reminder (one repeating notification) so people who
 * turned it on keep their time after the update.
 */
export async function migrateLegacyReminder(): Promise<void> {
  if (!isNativeApp() || getStoredReminderSettings()) return;
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  const { notifications } = await LocalNotifications.getPending();
  const legacy = notifications.find((item) => item.id === LEGACY_REMINDER_ID);
  const on = legacy?.schedule?.on;
  if (!on || on.hour === undefined) return;
  storeReminderSettings({
    ...DEFAULT_REMINDER_SETTINGS,
    enabled: true,
    time: { hour: on.hour, minute: on.minute ?? 0 },
  });
}

async function ensureNotificationPermission(): Promise<boolean> {
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  let permission = await LocalNotifications.checkPermissions();
  if (permission.display !== "granted") {
    permission = await LocalNotifications.requestPermissions();
  }
  return permission.display === "granted";
}

/**
 * Saves new settings. Turning reminders on asks iOS for permission first; returns false
 * (and keeps reminders off) when the learner has not allowed notifications.
 */
export async function saveReminderSettings(next: ReminderSettings): Promise<boolean> {
  if (!isNativeApp()) return false;
  if (next.enabled && !(await ensureNotificationPermission())) {
    storeReminderSettings({ ...next, enabled: false });
    return false;
  }
  storeReminderSettings(next);
  if (!next.enabled) await scheduleReminderPlan([]);
  return true;
}

let lastPlan: PlannedReminder[] = [];

export function getLastReminderPlan() {
  return lastPlan;
}

/** Replaces every Flashlark reminder with the given plan. */
export async function scheduleReminderPlan(plan: PlannedReminder[]): Promise<void> {
  if (!isNativeApp()) return;
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  await LocalNotifications.cancel({ notifications: ALL_REMINDER_IDS.map((id) => ({ id })) });
  if (plan.length > 0) {
    const permission = await LocalNotifications.checkPermissions();
    if (permission.display === "granted") {
      await LocalNotifications.schedule({
        notifications: plan.map((item) => ({
          id: item.id,
          title: item.title,
          body: item.body,
          extra: { url: item.url },
          schedule: { at: new Date(item.at), allowWhileIdle: true },
        })),
      });
    } else {
      plan = [];
    }
  }
  lastPlan = plan;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(REMINDERS_PLANNED_EVENT));
}

/** Opens the study screen named in a tapped reminder. Returns an unsubscribe function. */
export async function onReminderTapped(open: (path: string) => void): Promise<() => void> {
  if (!isNativeApp()) return () => undefined;
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  const handle = await LocalNotifications.addListener(
    "localNotificationActionPerformed",
    ({ notification }) => {
      const path = safeReminderPath((notification.extra as { url?: unknown } | undefined)?.url);
      open(path ?? "/dashboard");
    },
  );
  return () => void handle.remove();
}

// Remembers on this device that someone has signed in before, so the app can open
// on "Sign in" for returning people and on "Sign up" for a first launch.
const RETURNING_USER_KEY = "flashlark:returning-user";

export function markReturningUser() {
  try {
    localStorage.setItem(RETURNING_USER_KEY, "1");
  } catch {
    // Storage can be unavailable (private mode); the app then defaults to sign up.
  }
}

export function isReturningUser(): boolean {
  try {
    return localStorage.getItem(RETURNING_USER_KEY) === "1";
  } catch {
    return false;
  }
}
