import { Bell, Flame } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { isNativeApp, saveReminderSettings } from "@/lib/native";
import {
  REMINDER_PRESETS,
  formatClockTime,
  parseClockTime,
  sameClockTime,
  type PlannedReminder,
  type ReminderSettings,
} from "@/lib/smart-reminders";
import { useReminderPlan, useReminderSettings } from "@/lib/use-reminders";
import { cn } from "@/lib/utils";

const PERMISSION_MESSAGE = "Allow notifications for Flashlark in iOS Settings to get reminders.";

function describeReminderTime(at: number, now = Date.now()) {
  const date = new Date(at);
  const today = new Date(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const time = formatClockTime({ hour: date.getHours(), minute: date.getMinutes() });
  if (date.toDateString() === today.toDateString()) return `Today at ${time}`;
  if (date.toDateString() === tomorrow.toDateString()) return `Tomorrow at ${time}`;
  const day = new Intl.DateTimeFormat("en", { weekday: "long" }).format(date);
  return `${day} at ${time}`;
}

function NextReminder({ plan }: { plan: PlannedReminder[] }) {
  const next = plan.find((item) => item.kind !== "comeback") ?? plan[0];
  return (
    <p className="mt-5 rounded-2xl bg-secondary/50 px-4 py-3 text-sm" aria-live="polite">
      {next ? (
        <>
          <span className="font-semibold">Next: {describeReminderTime(next.at)}</span>
          <span className="text-muted-foreground"> · {next.title}</span>
        </>
      ) : (
        <span className="text-muted-foreground">
          Nothing is due right now, so there is nothing to remind you about yet.
        </span>
      )}
    </p>
  );
}

function TimeField({
  id,
  value,
  disabled,
  onCommit,
}: {
  id: string;
  value: string;
  disabled: boolean;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <Input
      id={id}
      type="time"
      value={draft}
      disabled={disabled}
      className="w-32"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => onCommit(event.target.value)}
    />
  );
}

// Shown only in the iOS app: local notifications planned from the learner's due cards.
export function StudyRemindersCard() {
  const [native, setNative] = useState(false);
  const { settings } = useReminderSettings();
  const plan = useReminderPlan();
  const [saving, setSaving] = useState(false);

  useEffect(() => setNative(isNativeApp()), []);

  if (!native) return null;

  const apply = async (next: ReminderSettings, confirmation?: string) => {
    setSaving(true);
    try {
      const ok = await saveReminderSettings(next);
      if (next.enabled && !ok) {
        toast.error(PERMISSION_MESSAGE);
        return;
      }
      if (confirmation) toast.success(confirmation);
    } catch {
      toast.error("Could not update reminders.");
    } finally {
      setSaving(false);
    }
  };

  const setTime = (value: string) => {
    const time = parseClockTime(value);
    if (!time || sameClockTime(time, settings.time)) return;
    void apply({ ...settings, time }, `Reminders moved to ${formatClockTime(time)}.`);
  };

  const setStreakTime = (value: string) => {
    const streakTime = parseClockTime(value);
    if (!streakTime || sameClockTime(streakTime, settings.streakTime)) return;
    void apply({ ...settings, streakTime });
  };

  const isPreset = REMINDER_PRESETS.some((preset) => sameClockTime(preset.time, settings.time));

  return (
    <section className="mb-6 rounded-3xl border border-border bg-card p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-xl flex items-center gap-2">
            <Bell className="h-5 w-5 text-accent" /> Study reminders
          </h2>
          <p className="mt-2 text-sm text-muted-foreground max-w-xl">
            A nudge only on days when cards are due, with how many and which deck to start. Tap it
            to jump straight into the review.
          </p>
        </div>
        <Switch
          checked={settings.enabled}
          disabled={saving}
          onCheckedChange={(checked) =>
            void apply(
              { ...settings, enabled: checked },
              checked ? `Reminders on at ${formatClockTime(settings.time)}.` : undefined,
            )
          }
          aria-label="Study reminders"
        />
      </div>

      {settings.enabled && (
        <>
          <div className="mt-5">
            <p className="text-sm font-medium mb-2">Remind me</p>
            <div className="flex flex-wrap items-center gap-2">
              {REMINDER_PRESETS.map((preset) => {
                const active = sameClockTime(preset.time, settings.time);
                return (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={saving}
                    aria-pressed={active}
                    onClick={() => setTime(formatClockTime(preset.time))}
                    className={cn(
                      "rounded-full border px-3.5 py-1.5 text-sm transition-colors",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background hover:bg-secondary",
                    )}
                  >
                    {preset.label}{" "}
                    <span className={active ? "opacity-80" : "text-muted-foreground"}>
                      {formatClockTime(preset.time)}
                    </span>
                  </button>
                );
              })}
              <Label htmlFor="reminder-time" className="sr-only">
                Custom time
              </Label>
              <div className={cn("rounded-md", !isPreset && "ring-2 ring-primary")}>
                <TimeField
                  id="reminder-time"
                  value={formatClockTime(settings.time)}
                  disabled={saving}
                  onCommit={setTime}
                />
              </div>
            </div>
          </div>

          <div className="mt-5 flex items-start justify-between gap-4 border-t border-border/70 pt-5">
            <div>
              <p className="text-sm font-medium flex items-center gap-2">
                <Flame className="h-4 w-4 text-accent" /> Streak saver
              </p>
              <p className="mt-1 text-sm text-muted-foreground max-w-xl">
                If you have not studied by this time, one reminder so your streak does not reset.
              </p>
              {settings.streakSaver && (
                <div className="mt-3 flex items-center gap-3">
                  <Label htmlFor="streak-time">Time</Label>
                  <TimeField
                    id="streak-time"
                    value={formatClockTime(settings.streakTime)}
                    disabled={saving}
                    onCommit={setStreakTime}
                  />
                </div>
              )}
            </div>
            <Switch
              checked={settings.streakSaver}
              disabled={saving}
              onCheckedChange={(checked) => void apply({ ...settings, streakSaver: checked })}
              aria-label="Streak saver"
            />
          </div>

          <NextReminder plan={plan} />
        </>
      )}
    </section>
  );
}
