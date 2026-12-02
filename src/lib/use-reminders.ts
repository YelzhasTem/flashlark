import { useEffect, useState } from "react";
import {
  REMINDERS_CHANGED_EVENT,
  REMINDERS_PLANNED_EVENT,
  getLastReminderPlan,
  getReminderSettings,
  getStoredReminderSettings,
  isReminderPromptDismissed,
  migrateLegacyReminder,
} from "@/lib/native";

/** Reminder settings for this device, kept in sync across components. */
export function useReminderSettings() {
  const [state, setState] = useState(() => ({
    settings: getReminderSettings(),
    chosen: getStoredReminderSettings() !== null,
    promptDismissed: isReminderPromptDismissed(),
  }));
  useEffect(() => {
    const sync = () =>
      setState({
        settings: getReminderSettings(),
        chosen: getStoredReminderSettings() !== null,
        promptDismissed: isReminderPromptDismissed(),
      });
    sync();
    void migrateLegacyReminder()
      .then(sync)
      .catch(() => undefined);
    window.addEventListener(REMINDERS_CHANGED_EVENT, sync);
    return () => window.removeEventListener(REMINDERS_CHANGED_EVENT, sync);
  }, []);
  return state;
}

/** The reminders currently scheduled on this device, soonest first. */
export function useReminderPlan() {
  const [plan, setPlan] = useState(getLastReminderPlan);
  useEffect(() => {
    const sync = () => setPlan(getLastReminderPlan());
    sync();
    window.addEventListener(REMINDERS_PLANNED_EVENT, sync);
    return () => window.removeEventListener(REMINDERS_PLANNED_EVENT, sync);
  }, []);
  return plan;
}
