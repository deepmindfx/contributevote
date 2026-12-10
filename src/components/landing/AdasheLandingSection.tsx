import { useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Globe,
  Palette,
  Play,
  Repeat,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Users,
  Vote,
  Wallet,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  ADASHE_LANGUAGES,
  getAdasheLanguageMeta,
  getAdasheStrings,
  type AdasheLanguageCode,
} from "@/lib/adasheI18n";
import {
  AdasheHowItWorksVideo,
  getExplainerCopy,
} from "@/components/adashe/AdasheHowItWorksVideo";
import { AdasheBrandPromoStudioButton } from "@/components/adashe/AdasheFlyerStudioDialog";

const SAMPLE_TURNS = [
  { num: 1, name: "Hauwa Bello", amount: "₦99,000", status: "collected" as const },
  { num: 2, name: "Tunde Adebayo", amount: "₦99,000", status: "collecting" as const, paid: "4/5" },
  { num: 3, name: "Chidinma Okafor", amount: "₦99,000", status: "upcoming" as const },
];

const STEP_ICONS = [Users, Shuffle, Wallet, Sparkles] as const;

export function AdasheLandingSection({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [lang, setLang] = useState<AdasheLanguageCode>("en");
  const t = getAdasheStrings(lang);
  const meta = getAdasheLanguageMeta(lang);
  const explainerCopy = getExplainerCopy(lang);

  const ctaPath = isAuthenticated
    ? "/create-group?type=adashe"
    : "/auth?mode=signup&redirect=%2Fcreate-group%3Ftype%3Dadashe";

  const scrollToExplainer = () => {
    const el = document.getElementById("adashe-explainer-video");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  return (
    <section id="adashe-circles" className="cb-section" aria-labelledby="adashe-landing-title">
      <div className="cb-container">
        <div
          className="overflow-hidden rounded-[32px] border border-[#0f513b]/15 bg-gradient-to-br from-[#072920] via-[#0a3c2f] to-[#062019] p-5 text-white shadow-[0_24px_70px_-32px_rgba(7,41,32,0.55)] sm:p-10 lg:p-12"
          data-scroll-reveal
        >
          {/* Top Kicker + Cultural Language Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/12 pb-6">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#dbf5b4] px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-[#082c22]">
                <Repeat size={13} aria-hidden="true" />
                Adashe · Àjọ · Ẹ̀sùsù · Ịsụsụ
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/8 px-3 py-1 text-xs font-semibold text-[#c9ead9]">
                1st Circle Free · 2–20 Members
              </span>
            </div>

            {/* Interactive Cultural Switcher */}
            <div
              className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-white/15 bg-white/[0.06] p-1"
              role="tablist"
              aria-label="Preview Adashe in Nigerian cultural languages"
            >
              <span className="inline-flex items-center gap-1 px-2 text-[11px] font-bold text-[#b8dccb]">
                <Globe size={13} aria-hidden="true" />
                Culture:
              </span>
              {ADASHE_LANGUAGES.map((item) => {
                const active = lang === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setLang(item.code)}
                    className={`rounded-xl px-2.5 py-1.5 text-xs font-bold transition-all ${
                      active
                        ? "bg-[#dbf5b4] text-[#082c22] shadow-sm"
                        : "text-[#d4efe1] hover:bg-white/10"
                    }`}
                  >
                    {item.nativeName}
                  </button>
                );
              })}
            </div>
          </div>

          {/* HERO ROW: Copy & Live Interactive Cultural Circle Preview */}
          <div className="mt-8 grid items-center gap-8 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] lg:gap-10">
            {/* LEFT: Copy & Cultural Pillars */}
            <div className="space-y-5">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#dbf5b4]">
                  {t.landingTagline}
                </p>
                <h2
                  id="adashe-landing-title"
                  className="mt-2 text-3xl font-extrabold tracking-tight text-white sm:text-4xl lg:leading-[1.12]"
                >
                  Trusted{" "}
                  <span className="text-[#dbf5b4]">{meta.culturalTerm}</span>, built for
                  every Nigerian community.
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[#cce9da] sm:text-base">
                  {t.landingPitch}
                </p>
                <p className="mt-2 text-xs italic text-[#a8d5c0]">
                  “{meta.proverb}” — Also known across Nigeria &amp; Africa as{" "}
                  <strong className="not-italic text-white">
                    Adashe, Àjọ, Ẹ̀sùsù, Ịsụsụ, Osusu, Bam, Dashi &amp; Akawo
                  </strong>
                  .
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  {
                    icon: ShieldCheck,
                    title: "Private & BVN-Verified",
                    desc: "Invite-only circles with organizer approval and 11-digit BVN verification.",
                  },
                  {
                    icon: Shuffle,
                    title: t.fairRandomDrawBadge,
                    desc: "Provably fair random draw, join order, or member-voted turn schedule.",
                  },
                  {
                    icon: Wallet,
                    title: "Instant Auto-Payouts",
                    desc: "In-app wallet payments credit the round winner automatically once all pay.",
                  },
                  {
                    icon: Palette,
                    title: "Viral & Luxe Flyer Studio",
                    desc: "Export 10 PNG/PDF templates (viral Anti-Japa + luxe posters) in 5 languages.",
                  },
                ].map(({ icon: Icon, title, desc }) => (
                  <div
                    key={title}
                    className="rounded-2xl border border-white/12 bg-white/[0.06] p-3.5 backdrop-blur-sm"
                  >
                    <div className="flex items-center gap-2">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[#dbf5b4]/18 text-[#dbf5b4]">
                        <Icon size={16} aria-hidden="true" />
                      </span>
                      <strong className="text-sm font-bold text-white">{title}</strong>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#beddce]">{desc}</p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link to={ctaPath} className="cb-btn cb-btn--cta-light">
                  <span>Start Your {meta.culturalTerm.split(" / ")[0]} Free</span>
                  <ArrowRight size={16} strokeWidth={2.3} aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  onClick={scrollToExplainer}
                  className="cb-btn cb-btn--cta-glass"
                >
                  <Play size={14} className="fill-current text-[#dbf5b4]" aria-hidden="true" />
                  <span>Watch 40s Explainer</span>
                </button>
                <Link to="/faq" className="cb-btn cb-btn--cta-glass">
                  <span>Adashe FAQ</span>
                </Link>
              </div>
            </div>

            {/* RIGHT: Interactive Live Cultural Circle Card Preview */}
            <div
              key={lang}
              className="cp-adashe-pop rounded-3xl border border-[#dbf5b4]/30 bg-white/[0.08] p-5 shadow-2xl backdrop-blur-md sm:p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-bold text-[#dbf5b4]">
                  <Repeat size={12} aria-hidden="true" />
                  {t.term} · {t.privateLabel}
                </span>
                <span className="rounded-full bg-[#dbf5b4] px-2.5 py-1 text-[11px] font-extrabold text-[#082c22]">
                  {t.statusRound(2, 5)}
                </span>
              </div>

              <div className="mt-4 rounded-2xl border border-white/12 bg-[#06221b]/80 p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#b6dcc9]">
                  {t.potPerRoundLabel} (5 × ₦20,000)
                </p>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <p className="text-3xl font-extrabold tracking-tight text-white tabular-nums">
                    ₦100,000
                  </p>
                  <span className="text-xs font-bold text-[#dbf5b4] tabular-nums">
                    {t.winnerGets} ₦99,000 {t.netWord}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-[#c7e6d6]">
                  {t.summaryFormula(5, "₦20,000", t.frequencyAdverb("monthly"), "₦99,000", "5 months")}
                </p>
              </div>

              {/* Mini Turn Schedule Preview */}
              <div className="mt-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-white">{t.turnOrderTitle}</span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#dbf5b4]">
                    <Vote size={12} aria-hidden="true" />
                    {t.fairRandomDrawBadge}
                  </span>
                </div>

                <ul className="space-y-2">
                  {SAMPLE_TURNS.map((turn) => (
                    <li
                      key={turn.num}
                      className={`flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 ${
                        turn.status === "collecting"
                          ? "border-[#dbf5b4]/45 bg-[#dbf5b4]/12"
                          : "border-white/10 bg-white/[0.04]"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl text-xs font-extrabold tabular-nums ${
                            turn.status === "collecting"
                              ? "bg-[#dbf5b4] text-[#082c22]"
                              : "bg-white/12 text-white"
                          }`}
                        >
                          #{turn.num}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-white">{turn.name}</p>
                          <p className="text-[11px] text-[#beddce] tabular-nums">{turn.amount}</p>
                        </div>
                      </div>

                      {turn.status === "collected" ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/20 px-2.5 py-1 text-[11px] font-bold text-[#dbf5b4]">
                          <CheckCircle2 size={12} aria-hidden="true" />
                          {t.collectedStatus}
                        </span>
                      ) : turn.status === "collecting" ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#dbf5b4] px-2.5 py-1 text-[11px] font-extrabold text-[#082c22]">
                          <span className="cp-adashe-live-dot" aria-hidden="true" />
                          {t.collectingStatus(4, 5)}
                        </span>
                      ) : (
                        <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-[#c7e6d6]">
                          {t.upcomingStatus}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <p className="mt-4 text-center text-[11.5px] font-medium text-[#b8dccb]">
                Switch seamlessly between English, Hausa, Yorùbá, Igbo &amp; Pidgin inside any circle, video, and flyer.
              </p>
            </div>
          </div>

          {/* =================================================================
              4-STEP VISUAL "HOW IT WORKS" STRIP (Scannable Even for a Child!)
             ================================================================= */}
          <div className="mt-10 border-t border-white/12 pt-8 sm:mt-12 sm:pt-10">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-2xl">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#dbf5b4]/30 bg-[#dbf5b4]/12 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-[#dbf5b4]">
                  <Sparkles size={12} aria-hidden="true" />
                  4 Simple Steps
                </span>
                <h3 className="mt-2.5 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                  {explainerCopy.howItWorksHeading}
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#c6e6d6]">
                  {explainerCopy.howItWorksSubheading}
                </p>
              </div>
            </div>

            <ol className="mt-6 grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
              {explainerCopy.steps.map((step, idx) => {
                const StepIcon = STEP_ICONS[idx % STEP_ICONS.length];
                return (
                  <li
                    key={idx}
                    className="relative flex flex-col rounded-2xl border border-white/12 bg-white/[0.06] p-4 backdrop-blur-sm transition-colors hover:border-[#dbf5b4]/35 hover:bg-white/[0.09]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#dbf5b4] text-[#07261e] shadow-sm">
                        <StepIcon size={17} strokeWidth={2.3} aria-hidden="true" />
                      </span>
                      <span className="text-xs font-black tracking-widest text-[#dbf5b4]/75 tabular-nums">
                        0{idx + 1}
                      </span>
                    </div>
                    <h4 className="mt-3.5 text-sm font-extrabold text-white">
                      {step.title}
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#c2e3d2]">
                      {step.desc}
                    </p>
                    {idx < 3 && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute -right-3 top-1/2 z-10 hidden h-6 w-6 -translate-y-1/2 place-items-center rounded-full border border-[#dbf5b4]/35 bg-[#072920] text-[#dbf5b4] lg:grid"
                      >
                        <ChevronRight size={13} />
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>

          {/* =================================================================
              INTERACTIVE 40s MOTION-GRAPHICS EXPLAINER VIDEO PLAYER
             ================================================================= */}
          <div id="adashe-explainer-video" className="mt-8 sm:mt-10">
            <AdasheHowItWorksVideo
              lang={lang}
              onLangChange={setLang}
              ctaHref={ctaPath}
            />
          </div>

          {/* =================================================================
              VIRAL ANTI-JAPA PROMO FLYERS QUICK PREVIEW BANNER
             ================================================================= */}
          <div className="mt-6 flex flex-col items-start justify-between gap-4 rounded-2xl border border-[#dbf5b4]/25 bg-gradient-to-r from-white/[0.07] via-[#dbf5b4]/[0.08] to-white/[0.05] p-5 sm:flex-row sm:items-center sm:p-6">
            <div className="flex items-start gap-3.5">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[#dbf5b4] text-[#07261e] shadow-md">
                <Palette size={20} strokeWidth={2.3} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm font-extrabold text-white sm:text-base">
                    Viral “No More December Japa 😂” &amp; Luxe Promo Flyers
                  </strong>
                  <span className="rounded-full bg-white/12 px-2 py-0.5 text-[10.5px] font-bold text-[#dbf5b4]">
                    10 Templates · 5 Languages
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#c6e6d6] sm:text-sm">
                  Invite friends on WhatsApp Status &amp; Instagram with sarcastic Anti-Japa ad posters
                  and studio recruitment flyers — downloadable in HD PNG &amp; PDF.
                </p>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <AdasheBrandPromoStudioButton
                language={lang}
                defaultPack="viral"
                defaultTemplate="december_japa"
                defaultAspect="story"
                triggerLabel="Open Viral Flyer Studio"
                triggerVariant="secondary"
                triggerClassName="h-10 rounded-full bg-[#dbf5b4] px-4 text-xs font-extrabold text-[#07261e] shadow-sm hover:bg-[#cef09f]"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
