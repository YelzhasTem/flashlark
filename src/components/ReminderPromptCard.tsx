import { BellRing } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { dismissReminderPrompt, isNativeApp, saveReminderSettings } from "@/lib/native";
import { DEFAULT_REMINDER_SETTINGS, formatClockTime } from "@/lib/smart-reminders";
import { useReminderSettings } from "@/lib/use-reminders";

// A one-tap offer on the dashboard (iOS app only) until the learner turns reminders on
// or says "Not now". iOS asks for notification permission only after the tap.
export function ReminderPromptCard() {
  const [native, setNative] = useState(false);
  const { chosen, promptDismissed } = useReminderSettings();
  const [saving, setSaving] = useState(false);

  useEffect(() => setNative(isNativeApp()), []);

  if (!native || chosen || promptDismissed) return null;

  const time = formatClockTime(DEFAULT_REMINDER_SETTINGS.time);

  const turnOn = async () => {
    setSaving(true);
    try {
      const ok = await saveReminderSettings({ ...DEFAULT_REMINDER_SETTINGS, enabled: true });
      if (ok) toast.success(`Done. You can change the time in Settings.`);
      else toast.error("Allow notifications for Flashlark in iOS Settings to get reminders.");
    } catch {
      toast.error("Could not turn on reminders.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mb-8 rounded-3xl border border-primary/30 bg-primary/5 p-5 md:p-6 flex flex-col sm:flex-row sm:items-center gap-4">
      <div className="h-12 w-12 shrink-0 rounded-2xl bg-primary/15 inline-flex items-center justify-center">
        <BellRing className="h-6 w-6 text-primary" />
      </div>
      <div className="flex-1 min-w-0">
        <h2 className="font-display text-lg font-semibold">Never miss a review</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Get a reminder at {time} on days when cards are due, with how many are waiting.
        </p>
      </div>
      <div className="flex gap-2 shrink-0">
        <Button variant="ghost" disabled={saving} onClick={dismissReminderPrompt}>
          Not now
        </Button>
        <Button className="rounded-full" disabled={saving} onClick={() => void turnOn()}>
          Remind me
        </Button>
      </div>
    </section>
  );
}
