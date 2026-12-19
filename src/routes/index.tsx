import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { SiteHeader } from "@/components/SiteHeader";
import { LegalLinks } from "@/components/LegalLinks";
import { isNativeApp, isReturningUser, markReturningUser } from "@/lib/native";
import { APP_STORE_ID, APP_STORE_URL } from "@/lib/app-store";
import {
  Brain,
  Sparkles,
  BookOpen,
  Repeat,
  TrendingUp,
  ArrowRight,
  Check,
  Users,
  Volume2,
} from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Flashlark: AI Flashcards for vocabulary" },
      {
        name: "description",
        content:
          "Flashlark is a free vocabulary app for iPhone and the web. AI makes flashcard decks in seconds, and spaced repetition helps you remember every word.",
      },
      // Safari on iPhone shows a banner that opens Flashlark in the App Store. The iOS app
      // itself never renders this page (it goes straight to sign up or sign in).
      { name: "apple-itunes-app", content: `app-id=${APP_STORE_ID}` },
      { property: "og:title", content: "Flashlark — learn vocabulary for the long term" },
      {
        property: "og:description",
        content:
          "Learn vocabulary with flashcards and spaced repetition so words stick in long-term memory.",
      },
    ],
  }),
  component: Landing,
});

function Landing() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        markReturningUser();
        navigate({ to: "/dashboard", replace: true });
      } else if (isNativeApp()) {
        // The marketing page is for the website. The app opens on a short welcome with
        // sign up for a first launch, and on sign in for someone who has used it before.
        navigate({
          to: "/auth",
          search: { mode: isReturningUser() ? "login" : "signup" },
          replace: true,
        });
      } else {
        setChecking(false);
      }
    });
  }, [navigate]);

  if (checking) {
    return <div className="min-h-screen bg-background" />;
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top,_color-mix(in_oklab,var(--primary)_18%,transparent),transparent_60%)]" />
        <div className="mx-auto max-w-6xl px-6 pt-14 pb-16 md:pt-20 md:pb-24 grid md:grid-cols-[1.15fr_1fr] gap-12 items-center">
          <div className="text-center md:text-left">
            <div className="inline-flex items-center gap-3 mb-7">
              <img
                src="/landing/app-icon.webp"
                alt=""
                width={56}
                height={56}
                className="h-14 w-14 rounded-[14px] shadow-lg shadow-primary/20"
              />
              <div className="text-left">
                <div className="font-display text-lg font-bold leading-tight">Flashlark</div>
                <div className="text-sm text-muted-foreground">AI Flashcards</div>
              </div>
            </div>
            <h1 className="font-display text-5xl md:text-6xl lg:text-7xl font-extrabold leading-[1.02] tracking-tight">
              Learn words <span className="text-primary">and remember them for good</span>
            </h1>
            <p className="mt-6 max-w-xl mx-auto md:mx-0 text-lg md:text-xl leading-relaxed text-muted-foreground">
              AI builds a deck from any topic, link or photo in seconds. Spaced repetition brings
              each word back right before you would forget it.
            </p>
            <div className="mt-9 flex flex-col sm:flex-row items-center gap-4 justify-center md:justify-start">
              <AppStoreBadge />
              <Link
                to="/auth"
                search={{ mode: "signup" }}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline underline-offset-4"
              >
                Or use it in your browser <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
            <div className="mt-8 flex flex-wrap justify-center md:justify-start gap-x-6 gap-y-2 text-sm text-muted-foreground">
              {["Free", "No ads", "Syncs between iPhone and web"].map((item) => (
                <span key={item} className="inline-flex items-center gap-1.5">
                  <Check className="h-4 w-4 text-primary" /> {item}
                </span>
              ))}
            </div>
          </div>
          <div className="relative mx-auto w-full max-w-[300px] md:max-w-[340px]">
            <div className="absolute -inset-8 -z-10 rounded-full bg-primary/25 blur-3xl" />
            <img
              src="/landing/1-flashcards.webp"
              alt="Flashlark flashcards on iPhone"
              width={600}
              height={1304}
              className="w-full rounded-[2rem] shadow-2xl shadow-primary/30"
            />
          </div>
        </div>
      </section>

      {/* Key feature: long-term memory */}
      <section id="why" className="mx-auto max-w-6xl px-6 py-12">
        <div className="rounded-3xl border border-border bg-card p-6 md:p-10 grid md:grid-cols-[1.1fr_1fr] gap-6 items-center">
          <div>
            <p className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.14em] text-primary mb-3">
              <Brain className="h-3.5 w-3.5" /> Spaced repetition
            </p>
            <h2 className="font-display text-2xl md:text-3xl font-bold leading-tight tracking-tight">
              Words move into long-term memory instead of vanishing the next day
            </h2>
            <p className="mt-4 text-sm text-muted-foreground leading-relaxed">
              Flashlark tracks how well you know each word and chooses when to review it: after 10
              minutes, a day, a week, a month. Hard words come back more often, easy ones less
              often.
            </p>
            <ul className="mt-4 space-y-2 text-sm">
              {[
                "A personal review schedule for every word",
                "A forecast of reviews for today and the coming days",
                "Reminders on your iPhone only when cards are due",
                "Progress from learning to mastered",
              ].map((line) => (
                <li key={line} className="flex items-start gap-2.5">
                  <Check className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                  <span className="text-muted-foreground">{line}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {[
              { label: "10 min", sub: "New" },
              { label: "1 day", sub: "Learning" },
              { label: "3 days", sub: "Remembered" },
              { label: "1 week", sub: "Confident" },
              { label: "2 weeks", sub: "Mastered" },
              { label: "1 month", sub: "In memory" },
            ].map((s, i) => (
              <div
                key={s.label}
                className="rounded-2xl border border-border bg-background p-4"
                style={{ opacity: 0.55 + i * 0.075 }}
              >
                <div className="text-xl font-display font-bold text-primary">{s.label}</div>
                <div className="text-xs text-muted-foreground mt-0.5 uppercase tracking-wider">
                  {s.sub}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features grid */}
      <section id="features" className="mx-auto max-w-6xl px-6 py-12">
        <div className="text-center max-w-2xl mx-auto mb-12">
          <h2 className="font-display text-3xl md:text-4xl font-bold tracking-tight">
            Everything you need to grow your vocabulary
          </h2>
        </div>

        <div className="grid md:grid-cols-3 gap-4">
          {[
            {
              icon: Sparkles,
              title: "AI decks in seconds",
              desc: "Enter a topic and level, paste an article link or take a photo of a word list. AI makes the cards with translations.",
            },
            {
              icon: Repeat,
              title: "8 study modes",
              desc: "Flashcards, typing, listening, multiple choice, both directions, speed challenge, associations and delayed recall.",
            },
            {
              icon: Volume2,
              title: "Natural voices",
              desc: "Every card can be read aloud, so you learn how each word sounds, not only how it is spelled.",
            },
            {
              icon: BookOpen,
              title: "Your own decks",
              desc: "Make decks for travel, exams, work or a favorite show, and group them into collections.",
            },
            {
              icon: TrendingUp,
              title: "Progress and streaks",
              desc: "See retention, mastered words and your daily study streak.",
            },
            {
              icon: Users,
              title: "Community decks",
              desc: "Study decks shared by other learners, or publish your own.",
            },
          ].map((f) => (
            <div
              key={f.title}
              className="rounded-2xl border border-border bg-card p-6 hover:border-primary/40 transition-colors"
            >
              <div className="h-10 w-10 rounded-xl bg-primary/10 text-primary grid place-items-center mb-4">
                <f.icon className="h-5 w-5" />
              </div>
              <h3 className="font-display text-lg font-semibold">{f.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground leading-relaxed">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Screenshots */}
      <section id="screens" className="py-16">
        <div className="mx-auto max-w-6xl px-6 text-center mb-10">
          <h2 className="font-display text-3xl md:text-4xl font-bold tracking-tight">
            Inside the app
          </h2>
        </div>
        <div className="mx-auto max-w-6xl px-6">
          <div className="flex gap-4 overflow-x-auto snap-x snap-mandatory pb-4 md:grid md:grid-cols-4 md:overflow-visible">
            {[
              { src: "/landing/2-ai-decks.webp", alt: "A new deck made with AI" },
              { src: "/landing/3-study-modes.webp", alt: "Study modes" },
              { src: "/landing/4-progress.webp", alt: "Progress and review forecast" },
              { src: "/landing/5-community.webp", alt: "Community decks" },
            ].map((shot) => (
              <img
                key={shot.src}
                src={shot.src}
                alt={shot.alt}
                width={600}
                height={1304}
                loading="lazy"
                className="w-[62%] sm:w-[40%] md:w-full shrink-0 snap-center rounded-2xl border border-border shadow-lg"
              />
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="mx-auto max-w-6xl px-6 py-16 md:py-20">
        <div className="rounded-3xl bg-gradient-to-br from-primary to-accent p-10 md:p-16 text-center text-primary-foreground">
          <h2 className="font-display text-3xl md:text-5xl font-bold tracking-tight">
            Start learning words that stay with you
          </h2>
          <p className="mt-5 max-w-xl mx-auto opacity-90 text-lg">Free and without ads.</p>
          <div className="mt-8 flex flex-col sm:flex-row items-center justify-center gap-4">
            <AppStoreBadge />
            <Button
              asChild
              size="lg"
              variant="secondary"
              className="rounded-full px-7 h-[52px] text-base"
            >
              <Link to="/auth" search={{ mode: "signup" }}>
                Use in browser <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </section>

      <footer className="border-t border-border/60">
        <div className="mx-auto max-w-6xl px-6 py-10 flex flex-col md:flex-row items-center justify-between gap-4 text-sm text-muted-foreground">
          <div className="flex items-center gap-2">
            <img
              src="/landing/app-icon.webp"
              alt=""
              width={24}
              height={24}
              className="h-6 w-6 rounded-md"
            />
            <span>© {new Date().getFullYear()} Flashlark</span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-5">
            <a href={APP_STORE_URL} className="hover:text-foreground transition-colors">
              App Store
            </a>
            <LegalLinks />
            <Link
              to="/auth"
              search={{ mode: "login" }}
              className="hover:text-foreground transition-colors"
            >
              Sign in
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

// Apple's official "Download on the App Store" badge, black with the white border.
function AppStoreBadge() {
  return (
    <a
      href={APP_STORE_URL}
      aria-label="Download Flashlark on the App Store"
      className="inline-block transition-transform hover:scale-[1.03]"
    >
      <img
        src="/landing/app-store-badge.svg"
        alt="Download on the App Store"
        width={156}
        height={52}
        className="h-[52px] w-auto"
      />
    </a>
  );
}
