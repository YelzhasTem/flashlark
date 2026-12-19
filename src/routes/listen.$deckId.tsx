import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDeck, type Card } from "@/lib/decks";
import { getDefinitionLanguageFor, getLearningLanguageOption } from "@/lib/languages";
import { recordStreakToday } from "@/lib/streak";
import { recordTextAnswer, prioritise, useDeckStats, accuracyFor } from "@/lib/stats";
import { beginStudySession, prepareStudySession, studyContentVersion } from "@/lib/study-session";
import { playCorrectSound, playWrongSound } from "@/lib/sounds";
import { useDeckShuffleEnabled } from "@/lib/shuffle-settings";
import {
  isSpeechSupported,
  prefetchSpeech,
  prepareSpeech,
  speakAloud,
  stopSpeaking,
} from "@/lib/speech";
import { SiteHeader } from "@/components/SiteHeader";
import { StudyDeckFallback } from "@/components/StudyDeckFallback";
import { SpeakButton } from "@/components/SpeakButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ArrowLeft,
  Check,
  Ear,
  Headphones,
  Play,
  RotateCcw,
  Shuffle,
  Snail,
  Volume2,
  X,
} from "lucide-react";

export const Route = createFileRoute("/listen/$deckId")({
  component: ListenPage,
});

/**
 * Listening mode: the app reads the word aloud with the device voice and hides its text.
 * "dictation" asks for the word as heard, "meaning" asks for its translation. Answers are
 * checked and saved by the server exactly like typed answers, so no AI and no extra tables.
 */
type ListenTask = "dictation" | "meaning";

const SLOW_RATE = 0.6;

function shuffleList<T>(items: T[]): T[] {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function ListenPage() {
  const { deckId } = Route.useParams();
  const { deck, isLoading, isFetching, isError, refetchDecks } = useDeck(deckId);
  const stats = useDeckStats(deckId);
  const [shuffleEnabled, setShuffleEnabled] = useDeckShuffleEnabled(deckId);

  const baseQueue = useMemo<Card[]>(
    () => (deck ? prioritise(deckId, deck.cards) : []),
    [deck, deckId],
  );
  const baseQueueKey = baseQueue.map((card) => card.id).join("|");
  const baseQueueIds = () => (baseQueueKey ? baseQueueKey.split("|") : []);
  // Only a change in the deck's set of cards restarts the run, not a refetch.
  const cardIdsKey = deck
    ? deck.cards
        .map((card) => card.id)
        .sort()
        .join("|")
    : "";
  const buildOrderIds = (ids: string[]) => (shuffleEnabled ? shuffleList(ids) : ids);
  const [orderIds, setOrderIds] = useState<string[]>([]);
  const [idx, setIdx] = useState(0);
  const [task, setTask] = useState<ListenTask>("dictation");
  const [started, setStarted] = useState(false);
  const [speechSupported, setSpeechSupported] = useState<boolean | null>(null);
  const [playing, setPlaying] = useState<null | "normal" | "slow">(null);
  const [input, setInput] = useState("");
  const [verdict, setVerdict] = useState<null | "ok" | "miss">(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [right, setRight] = useState(0);
  const [wrong, setWrong] = useState(0);
  const [wrongIds, setWrongIds] = useState<string[]>([]);
  const [startedAt, setStartedAt] = useState<number>(() => Date.now());
  const [pending, setPending] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [serverExpected, setServerExpected] = useState("");

  useEffect(() => {
    const ok = isSpeechSupported();
    setSpeechSupported(ok);
    if (ok) prepareSpeech();
    return () => stopSpeaking();
  }, []);

  useEffect(() => {
    setOrderIds(buildOrderIds(baseQueueIds()));
    setIdx(0);
    setInput("");
    setVerdict(null);
    setRight(0);
    setWrong(0);
    setWrongIds([]);
    setStartedAt(Date.now());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deckId, cardIdsKey]);

  const queue = useMemo<Card[]>(() => {
    const byId = new Map(baseQueue.map((card) => [card.id, card]));
    return orderIds.map((id) => byId.get(id)).filter((card): card is Card => Boolean(card));
  }, [baseQueue, orderIds]);

  // Load this word and the next one ahead, so Play starts at once.
  const upcomingKey = [queue[idx]?.id, queue[idx + 1]?.id].join("|");
  useEffect(() => {
    if (!deck) return;
    for (const card of [queue[idx], queue[idx + 1]]) {
      if (card) prefetchSpeech(card.term, deck.targetLanguage);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upcomingKey]);

  useEffect(() => {
    if (!deck) return;
    void prepareStudySession(deck.id, "type", undefined, studyContentVersion(deck.cards)).catch(
      (error: unknown) =>
        setSaveError(error instanceof Error ? error.message : "Could not start this study session"),
    );
  }, [deck]);

  if (!deck) {
    return (
      <StudyDeckFallback
        loading={isLoading || (isFetching && !isError)}
        error={isError}
        onRetry={() => void refetchDecks()}
      />
    );
  }

  const learningLanguage = getLearningLanguageOption(deck.targetLanguage);
  const definitionLanguage = getDefinitionLanguageFor(deck.targetLanguage, deck.definitionLanguage);
  const current = queue[idx];
  const finished = !current;
  const total = queue.length;
  const expectedAnswer = current ? (task === "dictation" ? current.term : current.definition) : "";
  const answerPlaceholder =
    task === "dictation"
      ? `Type the ${learningLanguage.label} word you heard...`
      : `Type the ${definitionLanguage.label} translation...`;

  // Speech must start inside a tap on iOS, so every play call comes from a click handler.
  const play = (card: Card | undefined, speed: "normal" | "slow" = "normal") => {
    if (!card) return;
    setPlaying(speed);
    void speakAloud(card.term, deck.targetLanguage, {
      rate: speed === "slow" ? SLOW_RATE : undefined,
    }).finally(() => setPlaying((value) => (value === speed ? null : value)));
  };

  const start = () => {
    setStarted(true);
    setStartedAt(Date.now());
    play(current);
    // Focus in the same tap so the phone keyboard opens.
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!current || verdict || pending || !input.trim()) return;
    const elapsed = Date.now() - startedAt;
    setPending(true);
    setSaveError("");
    try {
      const result = await recordTextAnswer({
        deckId: deck.id,
        cardId: current.id,
        mode: "type",
        direction: task === "dictation" ? "definition_to_term" : "term_to_definition",
        submittedAnswer: input,
        responseMs: elapsed,
      });
      const ok = result.correct;
      setServerExpected(result.expected_answer ?? expectedAnswer);
      if (ok) playCorrectSound();
      else playWrongSound();
      setVerdict(ok ? "ok" : "miss");
      if (ok) {
        setRight((r) => r + 1);
        recordStreakToday();
      } else {
        setWrong((w) => w + 1);
        setWrongIds((ids) => [...ids, current.id]);
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not check this answer");
    } finally {
      setPending(false);
    }
  };

  const next = () => {
    const nextCard = queue[idx + 1];
    setVerdict(null);
    setServerExpected("");
    setSaveError("");
    setInput("");
    setIdx((i) => i + 1);
    setStartedAt(Date.now());
    if (nextCard) {
      play(nextCard);
      // Focusing inside the tap lets iOS reopen the keyboard if it closed.
      inputRef.current?.focus();
    } else {
      stopSpeaking();
    }
  };
  // Keep the answer field focused when a button is tapped, so the phone keyboard stays open.
  const keepInputFocus = (e: React.MouseEvent) => e.preventDefault();

  const restart = () => {
    stopSpeaking();
    setOrderIds(buildOrderIds(baseQueueIds()));
    setIdx(0);
    setInput("");
    setVerdict(null);
    setRight(0);
    setWrong(0);
    setWrongIds([]);
    setStarted(false);
    setServerExpected("");
    setSaveError("");
    void beginStudySession(deck.id, "type").catch((error: unknown) =>
      setSaveError(error instanceof Error ? error.message : "Could not restart this study session"),
    );
  };

  const toggleShuffle = () => {
    const nextShuffleEnabled = !shuffleEnabled;
    setShuffleEnabled(nextShuffleEnabled);
    if (nextShuffleEnabled) {
      setOrderIds((ids) => {
        const splitAt = verdict ? idx + 1 : idx;
        return [...ids.slice(0, splitAt), ...shuffleList(ids.slice(splitAt))];
      });
    }
    setInput("");
    setVerdict(null);
    setStartedAt(Date.now());
  };

  const activeToggle = "border border-accent bg-accent/10 text-accent hover:bg-accent/15";

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-6 py-10">
        <div className="flex items-center justify-between gap-3 mb-6">
          <Link
            to="/deck/$deckId"
            params={{ deckId: deck.id }}
            className="inline-flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" /> <span className="truncate">{deck.name}</span>
          </Link>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm text-accent font-medium">
              <Headphones className="h-4 w-4" /> Listening
            </span>
            <Button
              type="button"
              aria-pressed={shuffleEnabled}
              variant={shuffleEnabled ? "secondary" : "ghost"}
              size="sm"
              className={`rounded-full ${shuffleEnabled ? activeToggle : ""}`}
              onClick={toggleShuffle}
              disabled={!!verdict || pending}
            >
              <Shuffle className="h-4 w-4" /> Shuffle
            </Button>
          </div>
        </div>

        {speechSupported === false ? (
          <div className="rounded-3xl border border-border bg-card p-10 text-center">
            <p className="text-5xl mb-4">🔇</p>
            <h2 className="font-display text-2xl font-semibold">Audio is not available here</h2>
            <p className="mt-3 text-muted-foreground">
              This browser cannot read words aloud. Try the Flashlark app or another browser.
            </p>
            <Button asChild variant="outline" className="rounded-full mt-6">
              <Link to="/deck/$deckId" params={{ deckId: deck.id }}>
                Back to deck
              </Link>
            </Button>
          </div>
        ) : finished ? (
          <div className="rounded-3xl border border-border bg-card p-12 text-center">
            <p className="text-5xl mb-4">🎧</p>
            <h2 className="font-display text-3xl font-semibold">Round complete</h2>
            <p className="mt-3 text-muted-foreground">
              Correct: {right} of {total} · accuracy {total ? Math.round((right / total) * 100) : 0}
              %
            </p>
            {wrongIds.length > 0 && (
              <div className="mt-6 text-left max-w-md mx-auto">
                <p className="text-sm font-semibold mb-2">Listen to these again:</p>
                <ul className="text-sm text-muted-foreground space-y-1">
                  {wrongIds.map((id) => {
                    const c = deck.cards.find((x) => x.id === id);
                    return c ? (
                      <li key={id} className="flex items-center gap-1">
                        <SpeakButton
                          text={c.term}
                          language={deck.targetLanguage}
                          className="h-8 w-8"
                        />
                        <span className="min-w-0 wrap-anywhere">
                          <span className="text-foreground font-medium">{c.term}</span> —{" "}
                          {c.definition}
                        </span>
                      </li>
                    ) : null;
                  })}
                </ul>
              </div>
            )}
            <div className="mt-8 flex justify-center gap-3">
              <Button asChild variant="outline" className="rounded-full">
                <Link to="/deck/$deckId" params={{ deckId: deck.id }}>
                  Back to deck
                </Link>
              </Button>
              <Button className="rounded-full" onClick={restart}>
                <RotateCcw className="h-4 w-4" /> Try again
              </Button>
            </div>
          </div>
        ) : !started ? (
          <div className="rounded-3xl border border-border bg-card p-8 sm:p-10 text-center">
            <Ear className="mx-auto h-12 w-12 text-accent mb-4" />
            <h2 className="font-display text-3xl font-semibold">Learn by ear</h2>
            <p className="mt-3 text-muted-foreground max-w-md mx-auto">
              You will hear each word without seeing it. Turn your sound on and pick what to
              practise.
            </p>
            <div
              role="radiogroup"
              aria-label="What to type"
              className="mt-6 grid gap-3 sm:grid-cols-2 text-left max-w-lg mx-auto"
            >
              {(
                [
                  {
                    value: "dictation",
                    title: "Write what you hear",
                    desc: `Type the ${learningLanguage.label} word. Trains your ear for sounds and spelling.`,
                  },
                  {
                    value: "meaning",
                    title: "Write the meaning",
                    desc: `Type the ${definitionLanguage.label} translation. Trains understanding by ear.`,
                  },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={task === option.value}
                  onClick={() => setTask(option.value)}
                  className={`rounded-2xl border px-4 py-4 transition-colors ${
                    task === option.value
                      ? "border-accent bg-accent/10"
                      : "border-border bg-background hover:border-accent"
                  }`}
                >
                  <p className="font-semibold">{option.title}</p>
                  <p className="text-xs text-muted-foreground mt-1">{option.desc}</p>
                </button>
              ))}
            </div>
            <Button size="lg" className="rounded-full mt-8" onClick={start}>
              <Play className="h-4 w-4" /> Start listening
            </Button>
          </div>
        ) : (
          <>
            <div className="mb-8">
              <div className="flex justify-between text-xs text-muted-foreground mb-2">
                <span>
                  {idx + 1} / {total}
                </span>
                <span>
                  <span className="text-[color:var(--success)]">✓ {right}</span> ·{" "}
                  <span className="text-destructive">✗ {wrong}</span>
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
                <div
                  className="h-full bg-accent transition-all"
                  style={{ width: `${(idx / total) * 100}%` }}
                />
              </div>
            </div>

            <div className="rounded-3xl bg-card border border-border/70 shadow-[var(--shadow-card)] p-8 sm:p-10 text-center mb-6">
              <span className="text-xs uppercase tracking-[0.2em] text-accent font-semibold">
                {task === "dictation" ? "Write what you hear" : "Write the meaning"}
              </span>
              <div className="mt-6 flex flex-col items-center gap-4">
                <button
                  type="button"
                  onMouseDown={keepInputFocus}
                  onClick={() => play(current)}
                  aria-label="Play the word"
                  className={`flex h-24 w-24 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-lg transition-transform hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring ${
                    playing === "normal" ? "animate-pulse" : ""
                  }`}
                >
                  <Volume2 className="h-10 w-10" />
                </button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={`rounded-full ${playing === "slow" ? activeToggle : ""}`}
                  onMouseDown={keepInputFocus}
                  onClick={() => play(current, "slow")}
                >
                  <Snail className="h-4 w-4" /> Slower
                </Button>
              </div>
              {verdict && (
                <div className="mt-6">
                  <p className="font-display text-4xl md:text-5xl font-extrabold leading-tight tracking-tight wrap-anywhere">
                    {current.term}
                  </p>
                  <p className="mt-2 text-muted-foreground wrap-anywhere">{current.definition}</p>
                </div>
              )}
              {!verdict &&
                (() => {
                  const a = accuracyFor(stats[current.id]);
                  return a !== null ? (
                    <p className="mt-4 text-xs text-muted-foreground">
                      Your accuracy for this word: {a}%
                    </p>
                  ) : null;
                })()}
            </div>

            <form onSubmit={submit} className="space-y-3">
              {/* Not disabled after Check: disabling blurs the field and closes the phone keyboard. */}
              <Input
                ref={inputRef}
                value={input}
                onChange={(e) => {
                  if (!verdict && !pending) setInput(e.target.value);
                }}
                placeholder={answerPlaceholder}
                aria-label={answerPlaceholder}
                aria-readonly={!!verdict || pending}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  if (verdict) {
                    e.preventDefault();
                    next();
                  }
                }}
                className="h-14 text-lg rounded-2xl"
              />
              {verdict === "ok" && (
                <div className="rounded-2xl bg-[color:var(--success)]/10 text-[color:var(--success)] px-4 py-3 text-sm flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0" /> Correct!
                </div>
              )}
              {verdict === "miss" && (
                <div className="rounded-2xl bg-destructive/10 text-destructive px-4 py-3 text-sm flex items-center gap-2">
                  <X className="h-4 w-4 shrink-0" />
                  <span className="wrap-anywhere">
                    Correct answer: <span className="font-semibold">{serverExpected}</span>
                  </span>
                </div>
              )}
              {saveError && <p className="text-sm text-destructive">{saveError}</p>}
              <div className="flex justify-end gap-2">
                {!verdict ? (
                  <Button
                    type="submit"
                    className="rounded-full"
                    disabled={!input.trim() || pending}
                    onMouseDown={keepInputFocus}
                  >
                    {pending ? "Checking..." : "Check"}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    className="rounded-full"
                    onMouseDown={keepInputFocus}
                    onClick={next}
                  >
                    {idx + 1 < total ? "Next" : "Finish"}
                  </Button>
                )}
              </div>
            </form>
          </>
        )}
      </main>
    </div>
  );
}
