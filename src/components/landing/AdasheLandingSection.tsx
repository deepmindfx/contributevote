import {
  ArrowRight,
  CheckCircle2,
  Globe,
  Palette,
  Play,
  Repeat,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Users,
  UsersRound,
  Vote,
  Wallet,
  WalletCards,
} from "lucide-react";
import { Link } from "react-router-dom";
import { ADASHE_LANGUAGES, useAdasheLanguage } from "@/lib/adasheI18n";
import {
  AdasheHowItWorksVideo,
  getExplainerCopy,
} from "@/components/adashe/AdasheHowItWorksVideo";
import { AdasheBrandPromoStudioButton } from "@/components/adashe/AdasheFlyerStudioDialog";

const SAMPLE_TURNS = [
  { num: 1, name: "Hauwa Bello", amount: "₦99,000", status: "collected" as const },
  { num: 2, name: "Tunde Adebayo", amount: "₦99,000", status: "collecting" as const },
  { num: 3, name: "Chidinma Okafor", amount: "₦99,000", status: "upcoming" as const },
];

const STEP_ICONS = [Users, Shuffle, Wallet, Sparkles] as const;

export function AdasheLandingSection({ isAuthenticated }: { isAuthenticated: boolean }) {
  const { lang, setLang, t, meta } = useAdasheLanguage();
  const explainerCopy = getExplainerCopy(lang);

  const ctaPath = isAuthenticated
    ? "/create-group?type=adashe"
    : "/auth?mode=signup&redirect=%2Fcreate-group%3Ftype%3Dadashe";

  const scrollToExplainer = () => {
    const el = document.getElementById("adashe-explainer-video");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <section id="adashe-circles" className="cb-section" aria-labelledby="adashe-landing-title">
      <div className="cb-container">
        {/* Section header — same pattern as every other landing section */}
        <div className="cb-section-header" data-scroll-reveal>
          <span className="cb-kicker-pill">
            <Repeat size={14} aria-hidden="true" />
            Adashe · Àjọ · Ẹ̀sùsù · Ịsụsụ
          </span>
          <h2 id="adashe-landing-title">
            Trusted {meta.culturalTerm},
            <br className="landing-heading-break" /> built for every community.
          </h2>
          <p>{t.landingPitch}</p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link to={ctaPath} className="cb-btn cb-btn--primary">
              <span>Start your circle free</span>
              <ArrowRight size={16} strokeWidth={2.3} aria-hidden="true" />
            </Link>
            <button type="button" onClick={scrollToExplainer} className="cb-btn cb-btn--ghost">
              <Play size={14} className="fill-current" aria-hidden="true" />
              <span>Watch 40s explainer</span>
            </button>
          </div>

          {/* Language switcher */}
          <div
            className="mx-auto mt-6 inline-flex max-w-full flex-wrap items-center justify-center gap-1 rounded-2xl border border-[#e3e8ec] bg-white p-1 shadow-sm"
            role="tablist"
            aria-label="Preview Adashe in Nigerian languages"
          >
            <span className="inline-flex items-center gap-1 px-2 text-[11px] font-bold text-[#64717d]">
              <Globe size={13} aria-hidden="true" />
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
                  className={`rounded-xl px-3 py-1.5 text-xs font-bold transition-all ${
                    active
                      ? "bg-[#071913] text-white shadow-sm"
                      : "text-[#3d4a56] hover:bg-[#f1f4f6]"
                  }`}
                >
                  {item.nativeName}
                </button>
              );
            })}
          </div>
        </div>

        {/* 3-card pastel bento grid (same system as "One place to run a group fund") */}
        <div className="cb-bento-grid" key={lang}>
          {/* Card 1 — Turn order */}
          <article className="cb-bento-card cb-bento-card--mint" data-scroll-reveal>
            <div className="cb-bento-body">
              <span className="cb-bento-icon" aria-hidden="true">
                <UsersRound size={21} strokeWidth={2} />
              </span>
              <h3>Join a private circle</h3>
              <p>
                Invite-only and BVN-verified. Turn order is set by a fair draw, join order, or a
                member vote — never by the organizer alone.
              </p>
            </div>
            <div className="cb-bento-widget" aria-hidden="true">
              <div className="cb-mini-widget">
                <div className="cb-mini-row">
                  <span className="cb-mini-label">{t.turnOrderTitle}</span>
                  <span className="cb-mini-pill cb-mini-pill--emerald">{t.fairRandomDrawBadge}</span>
                </div>
                <ul className="space-y-1.5">
                  {SAMPLE_TURNS.map((turn) => (
                    <li
                      key={turn.num}
                      className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 ${
                        turn.status === "collecting" ? "bg-[#e3f4ec]" : "bg-[#f4f6f8]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className={`grid h-6 w-6 shrink-0 place-items-center rounded-lg text-[11px] font-extrabold tabular-nums ${
                            turn.status === "collecting"
                              ? "bg-[#071913] text-white"
                              : "bg-white text-[#071913]"
                          }`}
                        >
                          {turn.num}
                        </span>
                        <span className="truncate text-xs font-bold text-[#0f1729]">{turn.name}</span>
                      </span>
                      {turn.status === "collected" ? (
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-[#059669]">
                          <CheckCircle2 size={12} />
                          {t.collectedStatus}
                        </span>
                      ) : turn.status === "collecting" ? (
                        <span className="text-[10.5px] font-bold text-[#059669]">
                          {t.collectingStatus(4, 5)}
                        </span>
                      ) : (
                        <span className="text-[10.5px] font-semibold text-[#64717d]">
                          {t.upcomingStatus}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                <div className="cb-mini-foot">
                  <span>
                    <ShieldCheck size={13} /> {t.privateLabel}
                  </span>
                  <strong>{t.term}</strong>
                </div>
              </div>
            </div>
          </article>

          {/* Card 2 — Pay once, get paid */}
          <article className="cb-bento-card cb-bento-card--sky" data-scroll-reveal>
            <div className="cb-bento-body">
              <span className="cb-bento-icon" aria-hidden="true">
                <WalletCards size={21} strokeWidth={2} />
              </span>
              <h3>Pay once, get paid on your turn</h3>
              <p>
                Everyone pays from their CollectiPay wallet with one PIN. When the last person pays,
                the winner is credited instantly — automatically.
              </p>
            </div>
            <div className="cb-bento-widget" aria-hidden="true">
              <div className="cb-mini-widget">
                <div className="cb-mini-row">
                  <span className="cb-mini-label">{t.potPerRoundLabel}</span>
                  <span className="cb-mini-pill cb-mini-pill--emerald">{t.statusRound(2, 5)}</span>
                </div>
                <div className="cb-mini-transfer-box">
                  <div>
                    <small>5 × ₦20,000</small>
                    <strong>₦100,000</strong>
                  </div>
                  <ArrowRight size={14} className="shrink-0 text-[#94a3b8]" />
                  <div className="text-right">
                    <small>
                      {t.winnerGets} {t.netWord}
                    </small>
                    <strong className="text-[#2563eb]">₦99,000</strong>
                  </div>
                </div>
                <div className="cb-mini-foot">
                  <span>
                    <Wallet size={13} /> 1% fee · max ₦2,500
                  </span>
                  <strong>Instant credit</strong>
                </div>
              </div>
            </div>
          </article>

          {/* Card 3 — Governance */}
          <article className="cb-bento-card cb-bento-card--lavender" data-scroll-reveal>
            <div className="cb-bento-body">
              <span className="cb-bento-icon" aria-hidden="true">
                <Vote size={21} strokeWidth={2} />
              </span>
              <h3>Decide together</h3>
              <p>
                Swaps, pauses, replacements and refunds all need member votes. Every payment and
                decision is written to a ledger nobody can edit.
              </p>
            </div>
            <div className="cb-bento-widget" aria-hidden="true">
              <div className="cb-mini-widget cb-mini-widget--stack">
                <div className="cb-mini-dark-card">
                  <div className="cb-mini-dark-top">
                    <span>MEMBER VOTE</span>
                    <span className="cb-mini-live-dot">PASSED</span>
                  </div>
                  <p className="cb-mini-dark-amount">Swap Turn #3 ↔ #5</p>
                  <div className="cb-mini-dark-foot">
                    <span>Turnout 80%</span>
                    <strong>100% Yes</strong>
                  </div>
                </div>
                <div className="cb-mini-bar">
                  <span style={{ width: "100%" }} />
                </div>
              </div>
            </div>
          </article>
        </div>

        {/* 4 simple steps */}
        <div className="cb-section-header mt-16 sm:mt-20" style={{ marginBottom: "2.25rem" }} data-scroll-reveal>
          <span className="cb-kicker-pill">
            <Sparkles size={14} aria-hidden="true" />
            4 simple steps
          </span>
          <h2 style={{ fontSize: "clamp(1.7rem, 3.2vw, 2.35rem)" }}>{explainerCopy.howItWorksHeading}</h2>
          <p>{explainerCopy.howItWorksSubheading}</p>
        </div>

        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-scroll-reveal>
          {explainerCopy.steps.map((step, idx) => {
            const StepIcon = STEP_ICONS[idx % STEP_ICONS.length];
            return (
              <li
                key={idx}
                className="flex flex-col rounded-[1.4rem] border border-[#e6ebef] bg-white p-5 transition-all hover:-translate-y-1 hover:shadow-[0_18px_40px_-22px_rgba(15,23,41,0.18)]"
              >
                <div className="flex items-center justify-between">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#e3f4ec] text-[#059669]">
                    <StepIcon size={18} strokeWidth={2.2} aria-hidden="true" />
                  </span>
                  <span className="text-xs font-black tracking-widest text-[#b4bec7] tabular-nums">
                    0{idx + 1}
                  </span>
                </div>
                <h3 className="mt-4 text-base font-bold text-[#0f1729]">{step.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[#64717d]">{step.desc}</p>
              </li>
            );
          })}
        </ol>

        {/* Explainer video — soft pastel showcase frame matching the rest of the landing page */}
        <div
          id="adashe-explainer-video"
          className="mx-auto mt-12 max-w-5xl rounded-[1.75rem] bg-[#e3f4ec] p-4 sm:mt-16 sm:p-7"
        >
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3 px-1 sm:mb-5">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/85 px-3 py-1 text-xs font-semibold text-[#047857]">
                <Play size={12} className="fill-current" aria-hidden="true" />
                40-second walkthrough
              </span>
              <h3 className="mt-2.5 text-xl font-bold tracking-tight text-[#0f1729] sm:text-2xl">
                {explainerCopy.watchTitle}
              </h3>
              <p className="mt-1 text-sm text-[#4e5d6a]">
                {explainerCopy.watchSubtitle}
              </p>
            </div>
          </div>

          <AdasheHowItWorksVideo lang={lang} onLangChange={setLang} ctaHref={ctaPath} />
        </div>

        {/* Flyer studio banner */}
        <div
          className="mx-auto mt-8 flex max-w-5xl flex-col items-start justify-between gap-5 rounded-[1.75rem] bg-[#efeafd] p-6 sm:flex-row sm:items-center sm:p-8"
          data-scroll-reveal
        >
          <div className="flex items-start gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[rgba(124,58,237,0.13)] text-[#7c3aed]">
              <Palette size={22} strokeWidth={2} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-[#0f1729]">Recruit with ready-made flyers</h3>
              <p className="mt-1 text-sm leading-relaxed text-[#64717d]">
                10 viral and luxe templates in 5 languages — download as HD PNG or PDF and share on
                WhatsApp Status or Instagram.
              </p>
            </div>
          </div>
          <AdasheBrandPromoStudioButton
            language={lang}
            defaultPack="viral"
            defaultTemplate="december_japa"
            defaultAspect="story"
            triggerLabel="Open Flyer Studio"
            triggerVariant="secondary"
            triggerClassName="h-11 shrink-0 rounded-full bg-[#071913] px-5 text-sm font-bold text-white shadow-sm hover:bg-[#0d2a20]"
          />
        </div>

        <p className="mt-8 text-center text-sm text-[#64717d]">
          First circle free · 2–20 members ·{" "}
          <Link to="/faq" className="font-semibold text-[#047857] underline-offset-2 hover:underline">
            Read the Adashe FAQ
          </Link>
        </p>
      </div>
    </section>
  );
}
