import jsPDF from "jspdf";
import { format, isValid } from "date-fns";
import { splitGraphemes } from "@/lib/groupDescription";
import {
  formatAdasheDuration,
  type AdasheFrequency,
  type AdashePayoutOrderMode,
} from "@/services/supabase/adasheService";
import { computeAdashePayoutFee } from "@/services/supabase/pricingService";
import {
  getAdasheLanguageMeta,
  getAdasheStrings,
  type AdasheLanguageCode,
  type AdasheViralTemplateId,
} from "@/lib/adasheI18n";

export type AdasheFlyerPackId = "viral" | "luxe";
export type AdasheFlyerMode = "circle" | "brand";

export type AdasheLuxeTemplateId =
  | "evergreen"
  | "royal_gold"
  | "clean_poster"
  | "sunset_pop"
  | "midnight_glass";

export type AdasheFlyerTemplateId = AdasheViralTemplateId | AdasheLuxeTemplateId;

export type AdasheFlyerAspectId = "story" | "portrait" | "square" | "landscape";

export interface AdasheFlyerPackMeta {
  id: AdasheFlyerPackId;
  label: string;
  shortLabel: string;
  description: string;
  badge: string;
}

export const ADASHE_FLYER_PACKS: AdasheFlyerPackMeta[] = [
  {
    id: "viral",
    label: "Viral Anti-Japa Ads",
    shortLabel: "Viral Anti-Japa",
    description: "Playful Nigerian sarcasm + BVN-locked trust contrast built for WhatsApp & IG virality",
    badge: "5 VIRAL",
  },
  {
    id: "luxe",
    label: "Studio Luxe Flyers",
    shortLabel: "Studio Luxe",
    description: "Executive fintech & print-ready recruitment posters with member-slot dots & verified seal",
    badge: "5 LUXE",
  },
];

export interface AdasheFlyerTemplateMeta {
  id: AdasheFlyerTemplateId;
  pack: AdasheFlyerPackId;
  name: string;
  vibe: string;
  swatchBg: string;
  swatchAccent: string;
  swatchText: string;
  isLight: boolean;
  bgStart: string;
  bgMid: string;
  bgEnd: string;
  glowA: string;
  glowB: string;
  cardBg: string;
  cardBorder: string;
  heroBg: string;
  heroBorder: string;
  ink: string;
  muted: string;
  accent: string;
  accentInk: string;
  pillBg: string;
  pillInk: string;
  ringColor: string;
  footerBg: string;
  /** Optional viral highlight color (crimson, amber, siren, WhatsApp teal) */
  alertBg?: string;
  alertInk?: string;
  alertBorder?: string;
}

export const ADASHE_FLYER_TEMPLATES: AdasheFlyerTemplateMeta[] = [
  // ── PACK 1: VIRAL / SARCASTIC "NO MORE JAPA" AD FLYERS (5) ────────────────
  {
    id: "december_japa",
    pack: "viral",
    name: "December Japa",
    vibe: "Viral Panic Meme",
    swatchBg: "#4a0f28",
    swatchAccent: "#ff5c77",
    swatchText: "#fff5f7",
    isLight: false,
    bgStart: "#170710",
    bgMid: "#470e27",
    bgEnd: "#0c0812",
    glowA: "rgba(255, 77, 109, 0.34)",
    glowB: "rgba(45, 174, 117, 0.28)",
    cardBg: "rgba(255, 240, 244, 0.08)",
    cardBorder: "rgba(255, 138, 160, 0.34)",
    heroBg: "rgba(7, 45, 34, 0.94)",
    heroBorder: "rgba(219, 245, 180, 0.48)",
    ink: "#fff8fa",
    muted: "#f0c8d2",
    accent: "#dbf5b4",
    accentInk: "#07281e",
    pillBg: "rgba(255, 77, 109, 0.24)",
    pillInk: "#ffd1dc",
    ringColor: "rgba(255, 138, 160, 0.12)",
    footerBg: "rgba(7, 22, 18, 0.90)",
    alertBg: "#ff3b5c",
    alertInk: "#ffffff",
    alertBorder: "rgba(255, 133, 155, 0.55)",
  },
  {
    id: "remember_god",
    pack: "viral",
    name: "Remember God o",
    vibe: "Warm Dark Editorial",
    swatchBg: "#261c12",
    swatchAccent: "#f6c453",
    swatchText: "#fff8eb",
    isLight: false,
    bgStart: "#140f0a",
    bgMid: "#291e13",
    bgEnd: "#0b0a08",
    glowA: "rgba(246, 196, 83, 0.28)",
    glowB: "rgba(45, 174, 117, 0.24)",
    cardBg: "rgba(255, 245, 224, 0.075)",
    cardBorder: "rgba(246, 196, 83, 0.34)",
    heroBg: "rgba(8, 44, 33, 0.94)",
    heroBorder: "rgba(219, 245, 180, 0.46)",
    ink: "#fffaf0",
    muted: "#dfd0b4",
    accent: "#f6c453",
    accentInk: "#171104",
    pillBg: "rgba(246, 196, 83, 0.20)",
    pillInk: "#fde29c",
    ringColor: "rgba(246, 196, 83, 0.12)",
    footerBg: "rgba(11, 14, 12, 0.90)",
    alertBg: "#f6c453",
    alertInk: "#171003",
    alertBorder: "rgba(246, 196, 83, 0.52)",
  },
  {
    id: "no_stories",
    pack: "viral",
    name: "Zero Excuses",
    vibe: "Electric Amber Roast",
    swatchBg: "#1b1914",
    swatchAccent: "#fbbf24",
    swatchText: "#fffbeb",
    isLight: false,
    bgStart: "#101116",
    bgMid: "#211d13",
    bgEnd: "#0a0c10",
    glowA: "rgba(251, 191, 36, 0.28)",
    glowB: "rgba(52, 211, 153, 0.24)",
    cardBg: "rgba(255, 250, 235, 0.075)",
    cardBorder: "rgba(251, 191, 36, 0.32)",
    heroBg: "rgba(7, 46, 35, 0.94)",
    heroBorder: "rgba(110, 231, 183, 0.48)",
    ink: "#fffdf5",
    muted: "#d8d1be",
    accent: "#fbbf24",
    accentInk: "#141004",
    pillBg: "rgba(251, 191, 36, 0.20)",
    pillInk: "#fde68a",
    ringColor: "rgba(251, 191, 36, 0.11)",
    footerBg: "rgba(10, 14, 16, 0.92)",
    alertBg: "#f59e0b",
    alertInk: "#130e02",
    alertBorder: "rgba(251, 191, 36, 0.52)",
  },
  {
    id: "no_police",
    pack: "viral",
    name: "No Police Station",
    vibe: "Navy-Emerald Alert",
    swatchBg: "#0b2238",
    swatchAccent: "#38bdf8",
    swatchText: "#f0f9ff",
    isLight: false,
    bgStart: "#071324",
    bgMid: "#0d2740",
    bgEnd: "#05191a",
    glowA: "rgba(239, 68, 68, 0.26)",
    glowB: "rgba(45, 174, 117, 0.30)",
    cardBg: "rgba(240, 249, 255, 0.08)",
    cardBorder: "rgba(125, 211, 252, 0.30)",
    heroBg: "rgba(6, 48, 37, 0.94)",
    heroBorder: "rgba(167, 243, 208, 0.48)",
    ink: "#f4faff",
    muted: "#bed6eb",
    accent: "#dbf5b4",
    accentInk: "#07261c",
    pillBg: "rgba(239, 68, 68, 0.24)",
    pillInk: "#fecaca",
    ringColor: "rgba(56, 189, 248, 0.12)",
    footerBg: "rgba(5, 18, 24, 0.92)",
    alertBg: "#ef4444",
    alertInk: "#ffffff",
    alertBorder: "rgba(248, 113, 113, 0.54)",
  },
  {
    id: "receipts_only",
    pack: "viral",
    name: "Receipts Only",
    vibe: "WhatsApp Contrast",
    swatchBg: "#0d2420",
    swatchAccent: "#25d366",
    swatchText: "#f0fdf4",
    isLight: false,
    bgStart: "#0a1318",
    bgMid: "#0e2622",
    bgEnd: "#071014",
    glowA: "rgba(37, 211, 102, 0.26)",
    glowB: "rgba(219, 245, 180, 0.18)",
    cardBg: "rgba(255, 255, 255, 0.075)",
    cardBorder: "rgba(52, 211, 153, 0.30)",
    heroBg: "rgba(8, 47, 36, 0.94)",
    heroBorder: "rgba(219, 245, 180, 0.48)",
    ink: "#f5fff9",
    muted: "#bde0cf",
    accent: "#4ade80",
    accentInk: "#052012",
    pillBg: "rgba(37, 211, 102, 0.20)",
    pillInk: "#bbf7d0",
    ringColor: "rgba(74, 222, 128, 0.11)",
    footerBg: "rgba(6, 17, 16, 0.92)",
    alertBg: "#25d366",
    alertInk: "#042010",
    alertBorder: "rgba(74, 222, 128, 0.50)",
  },

  // ── PACK 2: STUDIO LUXE RECRUITMENT FLYERS (5 UPGRADED PRO) ───────────────
  {
    id: "evergreen",
    pack: "luxe",
    name: "Evergreen Luxe",
    vibe: "CollectiPay Signature",
    swatchBg: "#083529",
    swatchAccent: "#dbf5b4",
    swatchText: "#ffffff",
    isLight: false,
    bgStart: "#06251d",
    bgMid: "#0b4133",
    bgEnd: "#051b15",
    glowA: "rgba(45, 174, 117, 0.36)",
    glowB: "rgba(219, 245, 180, 0.18)",
    cardBg: "rgba(255, 255, 255, 0.085)",
    cardBorder: "rgba(219, 245, 180, 0.24)",
    heroBg: "rgba(8, 59, 45, 0.90)",
    heroBorder: "rgba(219, 245, 180, 0.48)",
    ink: "#f7fdf9",
    muted: "#bedccc",
    accent: "#dbf5b4",
    accentInk: "#08291f",
    pillBg: "rgba(219, 245, 180, 0.17)",
    pillInk: "#dbf5b4",
    ringColor: "rgba(219, 245, 180, 0.13)",
    footerBg: "rgba(4, 23, 18, 0.86)",
  },
  {
    id: "royal_gold",
    pack: "luxe",
    name: "Royal Gold",
    vibe: "Obsidian & Gold Foil",
    swatchBg: "#121318",
    swatchAccent: "#f2ca6b",
    swatchText: "#fff7e2",
    isLight: false,
    bgStart: "#101116",
    bgMid: "#1e1a12",
    bgEnd: "#0a0b0f",
    glowA: "rgba(242, 202, 107, 0.30)",
    glowB: "rgba(202, 145, 42, 0.18)",
    cardBg: "rgba(255, 248, 232, 0.075)",
    cardBorder: "rgba(242, 202, 107, 0.30)",
    heroBg: "rgba(33, 26, 14, 0.92)",
    heroBorder: "rgba(242, 202, 107, 0.58)",
    ink: "#fffaf0",
    muted: "#dad0b6",
    accent: "#f2ca6b",
    accentInk: "#171206",
    pillBg: "rgba(242, 202, 107, 0.18)",
    pillInk: "#f8dc94",
    ringColor: "rgba(242, 202, 107, 0.14)",
    footerBg: "rgba(9, 10, 13, 0.90)",
  },
  {
    id: "clean_poster",
    pack: "luxe",
    name: "Swiss Ivory",
    vibe: "Editorial Print-Ready",
    swatchBg: "#eef9f2",
    swatchAccent: "#0f6a47",
    swatchText: "#0c3027",
    isLight: true,
    bgStart: "#f8fdf9",
    bgMid: "#eaf6ef",
    bgEnd: "#f2faf5",
    glowA: "rgba(45, 174, 117, 0.17)",
    glowB: "rgba(15, 106, 71, 0.10)",
    cardBg: "#ffffff",
    cardBorder: "#c4e1d1",
    heroBg: "#0a3629",
    heroBorder: "#158059",
    ink: "#0b2c22",
    muted: "#44685c",
    accent: "#0f6a47",
    accentInk: "#ffffff",
    pillBg: "#d6f2e2",
    pillInk: "#0b4e35",
    ringColor: "rgba(15, 106, 71, 0.10)",
    footerBg: "#ffffff",
  },
  {
    id: "sunset_pop",
    pack: "luxe",
    name: "Afro-Sunset",
    vibe: "Vibrant Social Ad",
    swatchBg: "#6f1d35",
    swatchAccent: "#ffd589",
    swatchText: "#fff7f2",
    isLight: false,
    bgStart: "#290b1d",
    bgMid: "#731e36",
    bgEnd: "#bf462a",
    glowA: "rgba(255, 204, 112, 0.30)",
    glowB: "rgba(255, 118, 87, 0.25)",
    cardBg: "rgba(255, 248, 242, 0.11)",
    cardBorder: "rgba(255, 222, 176, 0.30)",
    heroBg: "rgba(38, 10, 24, 0.78)",
    heroBorder: "rgba(255, 213, 137, 0.56)",
    ink: "#fffaf6",
    muted: "#f7d8ca",
    accent: "#ffd589",
    accentInk: "#351018",
    pillBg: "rgba(255, 213, 137, 0.22)",
    pillInk: "#ffe6b5",
    ringColor: "rgba(255, 224, 178, 0.14)",
    footerBg: "rgba(30, 8, 19, 0.84)",
  },
  {
    id: "midnight_glass",
    pack: "luxe",
    name: "Midnight Sapphire",
    vibe: "Sleek Fintech",
    swatchBg: "#0d1c34",
    swatchAccent: "#6cf2cb",
    swatchText: "#f1f8ff",
    isLight: false,
    bgStart: "#071121",
    bgMid: "#102747",
    bgEnd: "#07101d",
    glowA: "rgba(56, 189, 248, 0.28)",
    glowB: "rgba(108, 242, 203, 0.22)",
    cardBg: "rgba(255, 255, 255, 0.085)",
    cardBorder: "rgba(108, 242, 203, 0.26)",
    heroBg: "rgba(10, 31, 58, 0.90)",
    heroBorder: "rgba(108, 242, 203, 0.50)",
    ink: "#f3f9ff",
    muted: "#b5cde2",
    accent: "#6cf2cb",
    accentInk: "#071a26",
    pillBg: "rgba(108, 242, 203, 0.16)",
    pillInk: "#9df7df",
    ringColor: "rgba(125, 211, 252, 0.12)",
    footerBg: "rgba(6, 14, 26, 0.88)",
  },
];

export function isViralFlyerTemplate(id: AdasheFlyerTemplateId): id is AdasheViralTemplateId {
  return (
    id === "december_japa" ||
    id === "remember_god" ||
    id === "no_stories" ||
    id === "no_police" ||
    id === "receipts_only"
  );
}

export function getTemplatesByPack(pack: AdasheFlyerPackId): AdasheFlyerTemplateMeta[] {
  return ADASHE_FLYER_TEMPLATES.filter((t) => t.pack === pack);
}

export interface AdasheFlyerAspectMeta {
  id: AdasheFlyerAspectId;
  label: string;
  ratioText: string;
  hint: string;
  width: number;
  height: number;
}

export const ADASHE_FLYER_ASPECTS: AdasheFlyerAspectMeta[] = [
  {
    id: "story",
    label: "Phone Story",
    ratioText: "9:16",
    hint: "WhatsApp Status · IG Story · TikTok",
    width: 1080,
    height: 1920,
  },
  {
    id: "portrait",
    label: "Portrait Flyer",
    ratioText: "4:5",
    hint: "Instagram & Facebook Feed · Print",
    width: 1080,
    height: 1350,
  },
  {
    id: "square",
    label: "Square Post",
    ratioText: "1:1",
    hint: "WhatsApp Group · IG · X Post",
    width: 1080,
    height: 1080,
  },
  {
    id: "landscape",
    label: "Wide Banner",
    ratioText: "16:9",
    hint: "Facebook Ad · X Banner · Slides",
    width: 1600,
    height: 900,
  },
];

export const ADASHE_FLYER_HEADLINE_PRESETS = [
  "LIMITED SPOTS OPEN",
  "JOIN OUR ADASHE CIRCLE",
  "SAVE TOGETHER · COLLECT BIG",
  "TRUSTED AJO / ESUSU CIRCLE",
  "NEW SAVINGS CIRCLE STARTING",
];

export interface AdasheFlyerConfig {
  mode?: AdasheFlyerMode;
  groupId: string;
  groupName: string;
  description?: string | null;
  categoryLabel?: string;
  organizerName?: string;
  coverUrl?: string | null;
  joinLink: string;
  contributionAmount: number;
  memberLimit: number;
  spotsFilled: number;
  potAmount: number;
  frequency: AdasheFrequency;
  startDate: string;
  gracePeriodHours: number;
  payoutOrderMode: AdashePayoutOrderMode;
  feePercent: number;
  feeCap: number;
  template: AdasheFlyerTemplateId;
  aspect: AdasheFlyerAspectId;
  language?: AdasheLanguageCode;
  headline: string;
  ctaNote: string;
  showSpotsBadge: boolean;
  showOrganizer: boolean;
  useCoverPhoto: boolean;
}

export interface RenderedAdasheFlyer {
  canvas: HTMLCanvasElement;
  blob: Blob;
  file: File;
  dataUrl: string;
  width: number;
  height: number;
  fileSlug: string;
  templateId: AdasheFlyerTemplateId;
  language: AdasheLanguageCode;
  aspect: AdasheFlyerAspectMeta;
}

export function createBrandAdFlyerConfig(opts: {
  template?: AdasheFlyerTemplateId;
  aspect?: AdasheFlyerAspectId;
  language?: AdasheLanguageCode;
  headline?: string;
  ctaNote?: string;
  origin?: string;
}): AdasheFlyerConfig {
  const lang = opts.language || "en";
  const t = getAdasheStrings(lang);
  const origin =
    opts.origin ||
    (typeof window !== "undefined" ? window.location.origin : "https://collectipay.com.ng");
  return {
    mode: "brand",
    groupId: "brand-campaign",
    groupName: t.flyerBrandTitle,
    description: t.landingPitch,
    categoryLabel: t.term,
    organizerName: undefined,
    coverUrl: null,
    joinLink: `${origin}/create-group?type=adashe`,
    contributionAmount: 50_000,
    memberLimit: 10,
    spotsFilled: 6,
    potAmount: 500_000,
    frequency: "monthly",
    startDate: "",
    gracePeriodHours: 48,
    payoutOrderMode: "random_draw",
    feePercent: 1,
    feeCap: 2500,
    template: opts.template || "december_japa",
    aspect: opts.aspect || "story",
    language: lang,
    headline: opts.headline ?? t.flyerBrandHeadline,
    ctaNote: opts.ctaNote || "",
    showSpotsBadge: true,
    showOrganizer: false,
    useCoverPhoto: false,
  };
}

function fmtNaira(amount: number): string {
  const n = Number(amount) || 0;
  return `₦${n.toLocaleString("en-NG", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtStartDate(iso: string | null | undefined, soonLabel: string): string {
  if (!iso) return soonLabel;
  const d = new Date(iso);
  return isValid(d) ? format(d, "MMM d, yyyy") : soonLabel;
}

function makeFileSlug(name: string): string {
  const clean = name
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  return clean || "CollectiPay_Adashe";
}

async function loadImageSafe(url?: string | null): Promise<HTMLImageElement | null> {
  if (!url) return null;
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
  let timer: number | undefined;
  try {
    return await Promise.race([
      img.decode().then(() => img),
      new Promise<null>((resolve) => {
        timer = window.setTimeout(() => resolve(null), 6_000);
      }),
    ]);
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function getTemplate(id: AdasheFlyerTemplateId): AdasheFlyerTemplateMeta {
  return ADASHE_FLYER_TEMPLATES.find((t) => t.id === id) || ADASHE_FLYER_TEMPLATES[0];
}

function getAspect(id: AdasheFlyerAspectId): AdasheFlyerAspectMeta {
  return ADASHE_FLYER_ASPECTS.find((a) => a.id === id) || ADASHE_FLYER_ASPECTS[0];
}

export function buildAdashePromoCaption(config: AdasheFlyerConfig): string {
  const lang = config.language || "en";
  const t = getAdasheStrings(lang);
  const mode: AdasheFlyerMode = config.mode || "circle";
  const viral = isViralFlyerTemplate(config.template)
    ? t.flyerViralPacks[config.template]
    : null;
  const customViralHook =
    viral &&
    config.headline.trim() &&
    config.headline.trim() !== t.flyerBrandHeadline &&
    !t.flyerHeadlines.includes(config.headline.trim())
      ? config.headline.trim()
      : null;
  const resolvedViralHook = customViralHook || viral?.memeHook || "";

  if (mode === "brand") {
    const brandUrl = "https://collectipay.com.ng";
    if (viral) {
      const lines = [
        `${viral.kicker}`,
        `“${resolvedViralHook}” — ${viral.memeSub}`,
        "",
        `🛡️ ${viral.shieldBadge}`,
        viral.punchline,
        "",
        t.flyerTrustLine1,
        t.flyerTrustLine2,
        t.flyerTrustLine3,
        config.ctaNote.trim() ? `\n${config.ctaNote.trim()}` : null,
        "",
        `👉 ${viral.brandCta.replace(/\s*→$/, "")}: ${brandUrl}`,
      ];
      return lines.filter((l) => l !== null).join("\n");
    }

    const lines = [
      `${config.headline.trim() || t.flyerBrandHeadline} — ${t.flyerBrandTitle}`,
      t.landingPitch,
      "",
      t.flyerTrustLine1,
      t.flyerTrustLine2,
      t.flyerTrustLine3,
      config.ctaNote.trim() ? `\n${config.ctaNote.trim()}` : null,
      "",
      `✨ ${t.flyerBrandCtaSub}`,
      `👉 ${brandUrl}`,
    ];
    return lines.filter((l) => l !== null).join("\n");
  }

  // Circle Recruitment Mode
  const spotsLeft = Math.max(0, config.memberLimit - config.spotsFilled);
  const payout = computeAdashePayoutFee(config.potAmount, config.feePercent, config.feeCap);
  const feeDetail =
    payout.fee > 0
      ? `(${t.flyerHeroSubWithFee(fmtNaira(payout.gross), payout.feePercent)})`
      : `(${t.freeWalletPayout})`;

  const lines = [
    viral
      ? `${viral.kicker} ${resolvedViralHook} ${viral.memeSub}`
      : `${config.headline.trim() || t.flyerHeadlines[0]} — ${config.groupName}`,
    viral ? `🛡️ ${viral.shieldBadge} — ${config.groupName}` : null,
    "",
    `💰 ${t.eachPersonPays}: ${fmtNaira(config.contributionAmount)} ${t.frequencyAdverb(config.frequency)}`,
    `🏆 ${t.potPerRoundLabel}: ${fmtNaira(payout.net)} ${feeDetail}`,
    `👥 ${t.flyerCircleSize}: ${config.memberLimit} ${t.peopleWord} (${formatAdasheDuration(config.memberLimit, config.frequency)})`,
    `🎲 ${t.turnOrderTitle}: ${t.payoutOrderLabel(config.payoutOrderMode)}`,
    `📅 ${t.firstRoundDueLabel}: ${fmtStartDate(config.startDate, t.flyerSoon)}`,
    spotsLeft > 0 ? `🔥 ${t.flyerSpotsLeftBadge(spotsLeft, config.memberLimit)}` : null,
    config.ctaNote.trim() ? `\n${config.ctaNote.trim()}` : null,
    "",
    `${t.flyerTrustLine1.replace(/^✓\s*/, "")} · ${t.flyerTrustLine2.replace(/^✓\s*/, "")}`,
    `👉 ${config.joinLink}`,
  ];
  return lines.filter((line) => line !== null).join("\n");
}

export async function renderAdasheFlyer(config: AdasheFlyerConfig): Promise<RenderedAdasheFlyer> {
  const lang: AdasheLanguageCode = config.language || "en";
  const t = getAdasheStrings(lang);
  const langMeta = getAdasheLanguageMeta(lang);
  const mode: AdasheFlyerMode = config.mode || "circle";
  const template = getTemplate(config.template);
  const aspect = getAspect(config.aspect);
  const W = aspect.width;
  const H = aspect.height;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Flyer canvas is unavailable on this browser.");

  const fontsReady =
    typeof document !== "undefined" && document.fonts?.ready
      ? Promise.race([
          document.fonts.ready,
          new Promise<void>((resolve) => window.setTimeout(resolve, 900)),
        ]).catch(() => undefined)
      : Promise.resolve();

  const [coverImg, brandMark] = await Promise.all([
    mode === "circle" && config.useCoverPhoto ? loadImageSafe(config.coverUrl) : Promise.resolve(null),
    loadImageSafe("/collectipay-mark.svg"),
    fontsReady,
  ]);

  const payout = computeAdashePayoutFee(config.potAmount, config.feePercent, config.feeCap);
  const spotsLeft = Math.max(0, config.memberLimit - config.spotsFilled);
  const joinAddress =
    mode === "brand"
      ? "collectipay.com.ng"
      : config.joinLink.replace(/^https?:\/\//, "");
  const isWide = aspect.id === "landscape";
  const isStory = aspect.id === "story";
  const isSquare = aspect.id === "square";
  const isPortrait = aspect.id === "portrait";

  // ── TYPOGRAPHY & CANVAS DRAWING HELPERS ───────────────────────────────────
  const font = (size: number, weight: number, italic = false) =>
    `${italic ? "italic " : ""}${weight} ${Math.round(size)}px "Instrument Sans", "Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif`;

  const trimDangling = (chars: string[]) => {
    while (chars.length > 0 && /^[\s\uFE0E\uFE0F\u200D\u200C]$/.test(chars[chars.length - 1])) {
      chars.pop();
    }
    return chars;
  };

  const truncate = (value: string, size: number, weight: number, maxWidth: number, italic = false) => {
    ctx.font = font(size, weight, italic);
    if (ctx.measureText(value).width <= maxWidth) return value;
    const chars = splitGraphemes(value);
    while (chars.length > 1 && ctx.measureText(`${trimDangling([...chars]).join("")}…`).width > maxWidth) {
      chars.pop();
    }
    const clean = trimDangling(chars).join("");
    return clean ? `${clean}…` : "…";
  };

  const fitFontSize = (
    value: string,
    maxSize: number,
    minSize: number,
    weight: number,
    maxWidth: number
  ): number => {
    let size = maxSize;
    while (size > minSize) {
      ctx.font = font(size, weight);
      if (ctx.measureText(value).width <= maxWidth) return size;
      size -= 2;
    }
    return minSize;
  };

  const wrapWordsRaw = (value: string, size: number, weight: number, maxWidth: number, italic = false) => {
    ctx.font = font(size, weight, italic);
    const words = value.trim().split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  };

  /**
   * Auto-scales font size downward cleanly so translated strings across all 5 languages
   * fit within `maxLines` with zero awkward clipping whenever possible.
   */
  const wrapLinesFit = (
    value: string,
    maxSize: number,
    minSize: number,
    weight: number,
    maxWidth: number,
    maxLines: number,
    italic = false
  ): { lines: string[]; fontSize: number } => {
    let size = maxSize;
    while (size > minSize) {
      const attempt = wrapWordsRaw(value, size, weight, maxWidth, italic);
      if (attempt.length <= maxLines && attempt.every((l) => ctx.measureText(l).width <= maxWidth)) {
        return { lines: attempt, fontSize: size };
      }
      size -= 2;
    }
    // Fallback at minSize with graceful ellipsis on last line
    const raw = wrapWordsRaw(value, minSize, weight, maxWidth, italic);
    if (raw.length <= maxLines) {
      return {
        lines: raw.map((l) => truncate(l, minSize, weight, maxWidth, italic)),
        fontSize: minSize,
      };
    }
    const kept = raw.slice(0, maxLines - 1);
    const overflow = raw.slice(maxLines - 1).join(" ");
    kept.push(truncate(overflow, minSize, weight, maxWidth, italic));
    return { lines: kept, fontSize: minSize };
  };

  const fillRoundRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    fill: string | CanvasGradient,
    stroke?: string,
    lineWidth = 2
  ) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  };

  const drawText = (
    value: string,
    x: number,
    y: number,
    size: number,
    weight: number,
    color: string,
    align: CanvasTextAlign = "left",
    italic = false
  ) => {
    ctx.save();
    ctx.font = font(size, weight, italic);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    ctx.fillText(value, x, y);
    ctx.restore();
  };

  const drawBrandMark = (x: number, y: number, size: number) => {
    if (brandMark) {
      ctx.drawImage(brandMark, x, y, size, size);
    } else {
      fillRoundRect(x, y, size, size, size / 2, "#198250");
      drawText("C", x + size * 0.5, y + size * 0.74, size * 0.65, 800, "#ffffff", "center");
    }
  };

  // ── VECTOR ICON PRIMITIVES (RAZOR SHARP AT ANY HD RESOLUTION) ─────────────
  const drawShieldCheck = (
    cx: number,
    cy: number,
    r: number,
    fill: string,
    stroke: string,
    checkColor: string
  ) => {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r * 0.84, cy - r * 0.56);
    ctx.quadraticCurveTo(cx + r * 0.86, cy + r * 0.42, cx, cy + r);
    ctx.quadraticCurveTo(cx - r * 0.86, cy + r * 0.42, cx - r * 0.84, cy - r * 0.56);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(1.8, r * 0.11);
    ctx.stroke();

    // Checkmark
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.34, cy + r * 0.04);
    ctx.lineTo(cx - r * 0.08, cy + r * 0.30);
    ctx.lineTo(cx + r * 0.38, cy - r * 0.24);
    ctx.strokeStyle = checkColor;
    ctx.lineWidth = Math.max(2.4, r * 0.17);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();
  };

  const drawPadlock = (
    cx: number,
    cy: number,
    r: number,
    bodyColor: string,
    shackleColor: string,
    keyholeColor: string
  ) => {
    ctx.save();
    // Shackle arch
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.24, r * 0.44, Math.PI, 0, false);
    ctx.strokeStyle = shackleColor;
    ctx.lineWidth = Math.max(2.6, r * 0.18);
    ctx.lineCap = "round";
    ctx.stroke();
    // Lock body
    fillRoundRect(cx - r * 0.68, cy - r * 0.24, r * 1.36, r * 1.06, r * 0.24, bodyColor);
    // Keyhole
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.22, r * 0.15, 0, Math.PI * 2);
    ctx.fillStyle = keyholeColor;
    ctx.fill();
    ctx.fillRect(cx - r * 0.07, cy + r * 0.28, r * 0.14, r * 0.26);
    ctx.restore();
  };

  const drawCornerBrackets = (
    x: number,
    y: number,
    w: number,
    h: number,
    len: number,
    color: string,
    lineWidth = 3
  ) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = "round";
    const corners: Array<[number, number, number, number]> = [
      [x, y, 1, 1],
      [x + w, y, -1, 1],
      [x, y + h, 1, -1],
      [x + w, y + h, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * len, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * len);
      ctx.stroke();
    }
    ctx.restore();
  };

  /**
   * Draws visual member-slot progress dots (● ● ● ○ ○ ○) plus localized counter.
   */
  const drawSlotDotsRow = (
    x: number,
    y: number,
    maxW: number,
    filled: number,
    total: number,
    activeColor: string,
    emptyBorder: string,
    labelColor: string,
    dotR = 9,
    labelSize = 19
  ) => {
    const safeTotal = Math.max(2, total);
    const safeFilled = Math.max(0, Math.min(safeTotal, filled));
    const displayMax = Math.min(safeTotal, 10);
    const filledDots = Math.round((safeFilled / safeTotal) * displayMax);
    const gap = Math.round(dotR * 1.15);
    let cursorX = x + dotR;

    ctx.save();
    for (let i = 0; i < displayMax; i++) {
      const isFilled = i < filledDots;
      ctx.beginPath();
      ctx.arc(cursorX, y, dotR, 0, Math.PI * 2);
      if (isFilled) {
        ctx.fillStyle = activeColor;
        ctx.fill();
      } else {
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.fill();
        ctx.strokeStyle = emptyBorder;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      cursorX += dotR * 2 + gap;
    }
    ctx.restore();

    const progressText = t.flyerSpotsProgress(safeFilled, safeTotal);
    const remainingW = x + maxW - cursorX - 10;
    if (remainingW > 80) {
      drawText(
        truncate(progressText, labelSize, 700, remainingW),
        cursorX + 8,
        y + labelSize * 0.34,
        labelSize,
        700,
        labelColor
      );
    }
  };

  // ── 1. STUDIO LAYERED BACKGROUND ──────────────────────────────────────────
  const bgGrad = ctx.createLinearGradient(0, 0, W * 0.85, H);
  bgGrad.addColorStop(0, template.bgStart);
  bgGrad.addColorStop(0.52, template.bgMid);
  bgGrad.addColorStop(1, template.bgEnd);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle architectural dot-grid texture
  ctx.save();
  ctx.fillStyle = template.isLight ? "rgba(11, 56, 43, 0.045)" : "rgba(255, 255, 255, 0.035)";
  const dotStep = 44;
  for (let gx = 26; gx < W; gx += dotStep) {
    for (let gy = 26; gy < H; gy += dotStep) {
      ctx.fillRect(gx, gy, 2.5, 2.5);
    }
  }
  ctx.restore();

  // Optional Circle Cover Photo Backdrop (softly blended so text stays 100% crisp)
  if (coverImg) {
    ctx.save();
    const scale = Math.max(W / coverImg.naturalWidth, H / coverImg.naturalHeight);
    const dw = coverImg.naturalWidth * scale;
    const dh = coverImg.naturalHeight * scale;
    ctx.globalAlpha = template.isLight ? 0.13 : 0.22;
    ctx.drawImage(coverImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();

    const wash = ctx.createLinearGradient(0, 0, 0, H);
    if (template.isLight) {
      wash.addColorStop(0, "rgba(246, 253, 248, 0.80)");
      wash.addColorStop(0.5, "rgba(236, 249, 241, 0.88)");
      wash.addColorStop(1, "rgba(244, 251, 247, 0.94)");
    } else {
      wash.addColorStop(0, `${template.bgStart}d4`);
      wash.addColorStop(0.48, `${template.bgMid}e0`);
      wash.addColorStop(1, `${template.bgEnd}f4`);
    }
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, W, H);
  }

  // Luminous radial corner glows
  const drawGlow = (cx: number, cy: number, radius: number, color: string) => {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    g.addColorStop(0, color);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  };
  drawGlow(W * 0.86, H * 0.14, Math.max(W, H) * 0.44, template.glowA);
  drawGlow(W * 0.14, H * 0.84, Math.max(W, H) * 0.40, template.glowB);

  // Subtle siren blue secondary corner glow for `no_police`
  if (template.id === "no_police") {
    drawGlow(W * 0.14, H * 0.12, Math.max(W, H) * 0.34, "rgba(56, 189, 248, 0.24)");
  }

  // Architectural concentric rings motif
  ctx.save();
  ctx.strokeStyle = template.ringColor;
  ctx.lineWidth = 2;
  const ringCx = isWide ? W * 0.93 : W * 0.88;
  const ringCy = isWide ? H * 0.18 : H * 0.12;
  for (const r of [140, 225, 320, 425, 540]) {
    ctx.beginPath();
    ctx.arc(ringCx, ringCy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Luxury inner hairline frame + editorial corner brackets
  if (
    template.id === "royal_gold" ||
    template.id === "clean_poster" ||
    template.id === "evergreen"
  ) {
    ctx.save();
    const frameStroke =
      template.id === "royal_gold"
        ? "rgba(242, 202, 107, 0.34)"
        : template.id === "clean_poster"
          ? "rgba(15, 106, 71, 0.20)"
          : "rgba(219, 245, 180, 0.16)";
    ctx.strokeStyle = frameStroke;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(22, 22, W - 44, H - 44, 34);
    ctx.stroke();
    ctx.restore();

    if (template.id === "royal_gold" || template.id === "clean_poster") {
      drawCornerBrackets(
        34,
        34,
        W - 68,
        H - 68,
        34,
        template.id === "royal_gold" ? "rgba(242, 202, 107, 0.65)" : "rgba(15, 106, 71, 0.42)",
        3
      );
    }
  }

  // ── SHARED HEADER & FOOTER HELPERS ────────────────────────────────────────
  const padX = isWide ? 60 : 60;
  const contentW = W - padX * 2;
  const brandTermShort = t.term.split(" / ")[0].toUpperCase();

  const drawBrandHeader = (
    y: number,
    maxW: number,
    rightBadge?: { text: string; bg: string; ink: string; border?: string }
  ) => {
    const pillH = isWide ? 52 : isSquare ? 50 : 56;
    const brandFontSize = isWide ? 22 : isSquare ? 21 : 23;
    const termFont = isWide ? 17 : isSquare ? 17 : 18;
    const markSize = pillH - 16;
    ctx.font = font(brandFontSize, 800);
    const brandTextW = ctx.measureText("CollectiPay").width;
    ctx.font = font(termFont, 700);
    const termText = `· ${brandTermShort}`;
    const termW = ctx.measureText(termText).width;
    const brandTextX = padX + markSize + 18;
    const termTextX = brandTextX + brandTextW + 10;
    const brandPillW = Math.max(
      isWide ? 278 : 284,
      Math.min(440, termTextX - padX + termW + 24)
    );

    fillRoundRect(
      padX,
      y,
      brandPillW,
      pillH,
      pillH / 2,
      template.isLight ? "#093327" : "rgba(255,255,255,0.12)",
      template.isLight ? undefined : "rgba(255,255,255,0.20)",
      1.5
    );
    drawBrandMark(padX + 9, y + 8, markSize);
    drawText(
      "CollectiPay",
      brandTextX,
      y + pillH * 0.63,
      brandFontSize,
      800,
      "#ffffff"
    );
    drawText(
      truncate(termText, termFont, 700, brandPillW - (termTextX - padX) - 18),
      termTextX,
      y + pillH * 0.62,
      termFont,
      700,
      "#dbf5b4"
    );

    if (rightBadge) {
      const bFont = isWide ? 17 : isSquare ? 16 : 18;
      ctx.font = font(bFont, 800);
      const textW = ctx.measureText(rightBadge.text).width;
      const availW = maxW - brandPillW - 18;
      const pillW = Math.min(availW, Math.max(170, textW + 42));
      const pillX = padX + maxW - pillW;
      fillRoundRect(
        pillX,
        y + 3,
        pillW,
        pillH - 6,
        (pillH - 6) / 2,
        rightBadge.bg,
        rightBadge.border,
        rightBadge.border ? 1.8 : 0
      );
      drawText(
        truncate(rightBadge.text, bFont, 800, pillW - 26),
        pillX + pillW / 2,
        y + pillH * 0.63,
        bFont,
        800,
        rightBadge.ink,
        "center"
      );
    }

    return y + pillH;
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // PACK 1: VIRAL / SARCASTIC "NO MORE JAPA" AD FLYERS (5 BESPOKE TEMPLATES)
  // ═══════════════════════════════════════════════════════════════════════════
  if (isViralFlyerTemplate(template.id)) {
    const viralId = template.id;
    const copy = t.flyerViralPacks[viralId];
    const customHook =
      config.headline.trim() &&
      config.headline.trim() !== t.flyerBrandHeadline &&
      !t.flyerHeadlines.includes(config.headline.trim())
        ? config.headline.trim()
        : null;

    const memeHookText = customHook || copy.memeHook;
    const emeraldGrad = (x: number, y: number, w: number, h: number) => {
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, "#062c21");
      g.addColorStop(0.55, "#0b4635");
      g.addColorStop(1, "#072e23");
      return g;
    };

    const drawViralMemeVisual = (
      x: number,
      y: number,
      w: number,
      h: number,
      compact: boolean
    ) => {
      // Card container with rich dark glass look
      fillRoundRect(x, y, w, h, 32, template.cardBg, template.cardBorder, 2.4);

      // Top accent strip for `no_police` (red + blue alert bar)
      if (viralId === "no_police") {
        const barGrad = ctx.createLinearGradient(x, y, x + w, y);
        barGrad.addColorStop(0, "#ef4444");
        barGrad.addColorStop(0.5, "#38bdf8");
        barGrad.addColorStop(1, "#2dae75");
        fillRoundRect(x + 24, y + 16, w - 48, 8, 4, barGrad);
      }

      // Oversized decorative opening quote glyph
      ctx.save();
      ctx.font = font(compact ? 116 : 152, 900);
      ctx.fillStyle =
        viralId === "december_japa"
          ? "rgba(255, 92, 119, 0.22)"
          : viralId === "remember_god" || viralId === "no_stories"
            ? "rgba(246, 196, 83, 0.22)"
            : viralId === "receipts_only"
              ? "rgba(74, 222, 128, 0.20)"
              : "rgba(125, 211, 252, 0.20)";
      ctx.fillText("“", x + 22, y + (compact ? 98 : 122));
      ctx.restore();

      const innerX = x + (compact ? 32 : 40);
      const innerW = w - (compact ? 64 : 80);

      // Kicker micro-eyebrow inside card
      let curY = y + (viralId === "no_police" ? (compact ? 54 : 62) : compact ? 44 : 54);
      drawText(
        truncate(copy.kicker, compact ? 16 : 19, 800, innerW),
        innerX,
        curY,
        compact ? 16 : 19,
        800,
        template.pillInk
      );

      // Main Viral Sarcastic Quote (auto-scaled to fit cleanly!)
      const hasBottomWidget =
        viralId === "december_japa" ||
        viralId === "no_stories" ||
        viralId === "receipts_only" ||
        viralId === "remember_god" ||
        viralId === "no_police";
      const hookMaxSize = compact ? 31 : isStory ? 44 : 36;
      const hookMinSize = compact ? 21 : 24;
      const hookMaxLines = compact ? 3 : isStory ? 5 : 4;
      const fittedHook = wrapLinesFit(
        `“${memeHookText}”`,
        hookMaxSize,
        hookMinSize,
        800,
        innerW,
        hookMaxLines
      );
      const lineH = Math.round(fittedHook.fontSize * 1.24);
      curY += Math.round(fittedHook.fontSize * 1.15) + (compact ? 6 : 12);

      for (const line of fittedHook.lines) {
        drawText(line, innerX, curY, fittedHook.fontSize, 800, template.ink);
        curY += lineH;
      }

      // Sarcastic Sub-line Pill ("Remember God o 😂")
      const subFontMax = compact ? 20 : isStory ? 26 : 22;
      const fittedSub = wrapLinesFit(
        copy.memeSub,
        subFontMax,
        16,
        800,
        innerW - 36,
        2
      );
      const subPadY = compact ? 12 : 15;
      const subLineH = Math.round(fittedSub.fontSize * 1.25);
      const subBoxH = fittedSub.lines.length * subLineH + subPadY * 2 - 4;
      const subBoxY = curY + (compact ? 6 : 12);

      // Don't let subBox overflow bottom of meme card
      const maxSubY = y + h - subBoxH - (hasBottomWidget ? (compact ? 96 : 126) : 24);
      const actualSubY = Math.min(subBoxY, Math.max(curY - 6, maxSubY));

      fillRoundRect(
        innerX,
        actualSubY,
        innerW,
        subBoxH,
        18,
        template.pillBg,
        template.alertBorder,
        1.6
      );
      fittedSub.lines.forEach((line, idx) => {
        drawText(
          line,
          innerX + 18,
          actualSubY + subPadY + fittedSub.fontSize * 0.88 + idx * subLineH,
          fittedSub.fontSize,
          800,
          template.pillInk
        );
      });

      const afterSubY = actualSubY + subBoxH + (compact ? 14 : 20);
      const remainH = y + h - afterSubY - (compact ? 16 : 22);

      // ── BESPOKE TEMPLATE VISUAL MOTIF ─────────────────────────────────────
      if (viralId === "december_japa") {
        // Dramatic angled Emerald CollectiPay BVN-LOCKED stamp on bottom-right!
        ctx.save();
        const stampW = Math.min(innerW * 0.84, compact ? 420 : 560);
        const stampH = compact ? 62 : 76;
        const stampCx = x + w - stampW / 2 - (compact ? 22 : 34);
        const stampCy = Math.max(afterSubY + stampH * 0.42, y + h - stampH * 0.62 - 14);
        ctx.translate(stampCx, stampCy);
        ctx.rotate(-0.065);

        // Stamp glow
        ctx.shadowColor = "rgba(45, 174, 117, 0.45)";
        ctx.shadowBlur = 24;
        fillRoundRect(
          -stampW / 2,
          -stampH / 2,
          stampW,
          stampH,
          18,
          "#083c2c",
          "#dbf5b4",
          3
        );
        ctx.shadowBlur = 0;
        // Inner dashed-style frame
        ctx.strokeStyle = "rgba(219, 245, 180, 0.42)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(-stampW / 2 + 6, -stampH / 2 + 6, stampW - 12, stampH - 12, 13);
        ctx.stroke();

        const iconR = compact ? 15 : 19;
        drawShieldCheck(-stampW / 2 + 34, 0, iconR, "#198250", "#dbf5b4", "#ffffff");
        const sFont = fitFontSize(copy.shieldBadge, compact ? 18 : 22, 13, 900, stampW - 86);
        drawText(
          truncate(copy.shieldBadge, sFont, 900, stampW - 86),
          -stampW / 2 + 62,
          sFont * 0.35,
          sFont,
          900,
          "#dbf5b4"
        );
        ctx.restore();
      } else if (viralId === "no_stories" && remainH >= 64) {
        // Crossed-out Excuse Chat Bubbles!
        const excuses = copy.excuses || ["My phone fell in water 📵", "Bank network is bad 📶"];
        const pillGap = 14;
        const pillW = (innerW - pillGap) / 2;
        const pillH = Math.min(compact ? 64 : 78, remainH);
        const pillY = afterSubY + Math.max(0, (remainH - pillH) / 2);

        excuses.forEach((excuse, idx) => {
          const px = innerX + idx * (pillW + pillGap);
          fillRoundRect(
            px,
            pillY,
            pillW,
            pillH,
            18,
            "rgba(239, 68, 68, 0.14)",
            "rgba(248, 113, 113, 0.44)",
            1.8
          );
          const eFont = fitFontSize(excuse, compact ? 17 : 20, 13, 700, pillW - 58);
          drawText(
            truncate(excuse, eFont, 700, pillW - 58),
            px + 16,
            pillY + pillH * 0.58,
            eFont,
            700,
            "#fecaca"
          );
          // Red strike-through line across text
          ctx.save();
          ctx.strokeStyle = "rgba(239, 68, 68, 0.85)";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(px + 12, pillY + pillH * 0.50);
          ctx.lineTo(px + pillW - 40, pillY + pillH * 0.50);
          ctx.stroke();
          // Red X circle on right
          const cx = px + pillW - 22;
          const cy = pillY + pillH / 2;
          ctx.beginPath();
          ctx.arc(cx, cy, 12, 0, Math.PI * 2);
          ctx.fillStyle = "#ef4444";
          ctx.fill();
          drawText("✕", cx, cy + 5, 13, 900, "#ffffff", "center");
          ctx.restore();
        });
      } else if (viralId === "receipts_only" && remainH >= 68) {
        // WhatsApp 400 Voice Notes (Struck Out) vs CollectiPay Verified Receipt Pill!
        const rowGap = 14;
        const halfW = (innerW - rowGap) / 2;
        const boxH = Math.min(compact ? 72 : 86, remainH);
        const boxY = afterSubY + Math.max(0, (remainH - boxH) / 2);

        // Left: Crossed-out WhatsApp voice note bubble
        fillRoundRect(
          innerX,
          boxY,
          halfW,
          boxH,
          18,
          "rgba(239, 68, 68, 0.13)",
          "rgba(248, 113, 113, 0.42)",
          1.8
        );
        // Play circle
        const playCx = innerX + 28;
        const playCy = boxY + boxH / 2;
        ctx.save();
        ctx.beginPath();
        ctx.arc(playCx, playCy, 15, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(248, 113, 113, 0.35)";
        ctx.fill();
        drawText("▶", playCx + 1, playCy + 5, 13, 800, "#fecaca", "center");
        // Waveform bars
        const bars = [10, 22, 14, 28, 18, 26, 12, 24, 16, 20, 10, 22, 15];
        const barStart = innerX + 54;
        const barAreaW = Math.max(80, halfW - 144);
        const barStep = barAreaW / bars.length;
        ctx.fillStyle = "rgba(254, 202, 202, 0.65)";
        bars.forEach((bh, i) => {
          const scaledH = Math.round(bh * (compact ? 0.82 : 1));
          ctx.beginPath();
          ctx.roundRect(barStart + i * barStep, playCy - scaledH / 2, Math.max(4, barStep * 0.55), scaledH, 3);
          ctx.fill();
        });
        drawText("400×", innerX + halfW - 16, playCy + 6, compact ? 16 : 19, 900, "#fca5a5", "right");
        // Diagonal red cancel stroke
        ctx.strokeStyle = "#ef4444";
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(innerX + 14, boxY + boxH - 12);
        ctx.lineTo(innerX + halfW - 14, boxY + 12);
        ctx.stroke();
        ctx.restore();

        // Right: Verified CollectiPay Receipt Pill
        const rx = innerX + halfW + rowGap;
        fillRoundRect(rx, boxY, halfW, boxH, 18, "#083d2d", "#4ade80", 2.2);
        drawShieldCheck(rx + 30, boxY + boxH / 2, compact ? 14 : 16, "#198250", "#dbf5b4", "#ffffff");
        drawText(
          truncate(`${t.receiptLabel.toUpperCase()} · ✓ ${t.paidStatus.toUpperCase()}`, compact ? 15 : 17, 900, halfW - 68),
          rx + 56,
          boxY + boxH * 0.44,
          compact ? 15 : 17,
          900,
          "#dbf5b4"
        );
        drawText(
          truncate(mode === "circle" ? fmtNaira(config.contributionAmount) : "#CP-VERIFIED · 100%", compact ? 16 : 19, 800, halfW - 68),
          rx + 56,
          boxY + boxH * 0.77,
          compact ? 16 : 19,
          800,
          "#ffffff"
        );
      } else if (viralId === "remember_god" && remainH >= 64) {
        // Golden Padlock + Emerald Shield Security Contrast Ribbon
        const ribH = Math.min(compact ? 64 : 78, remainH);
        const ribY = afterSubY + Math.max(0, (remainH - ribH) / 2);
        fillRoundRect(innerX, ribY, innerW, ribH, 20, "rgba(8, 52, 39, 0.88)", "rgba(246, 196, 83, 0.55)", 2);
        drawPadlock(innerX + 34, ribY + ribH / 2, compact ? 15 : 18, "#f6c453", "#fde29c", "#171104");
        drawShieldCheck(innerX + 74, ribY + ribH / 2, compact ? 15 : 18, "#198250", "#dbf5b4", "#ffffff");
        const bFont = fitFontSize(copy.shieldBadge, compact ? 18 : 22, 13, 900, innerW - 118);
        drawText(
          truncate(copy.shieldBadge, bFont, 900, innerW - 118),
          innerX + 104,
          ribY + ribH / 2 + bFont * 0.35,
          bFont,
          900,
          "#fffaf0"
        );
      } else if (viralId === "no_police" && remainH >= 56) {
        // Calm Emerald Peace Strip
        const ribH = Math.min(compact ? 58 : 72, remainH);
        const ribY = afterSubY + Math.max(0, (remainH - ribH) / 2);
        fillRoundRect(innerX, ribY, innerW, ribH, 18, "rgba(6, 54, 41, 0.90)", "rgba(167, 243, 208, 0.45)", 2);
        drawShieldCheck(innerX + 32, ribY + ribH / 2, compact ? 14 : 17, "#198250", "#dbf5b4", "#ffffff");
        const bFont = fitFontSize(copy.shieldBadge, compact ? 17 : 21, 13, 900, innerW - 76);
        drawText(
          truncate(copy.shieldBadge, bFont, 900, innerW - 76),
          innerX + 60,
          ribY + ribH / 2 + bFont * 0.35,
          bFont,
          900,
          "#dbf5b4"
        );
      }
    };

    const drawEmeraldSolutionCard = (
      x: number,
      y: number,
      w: number,
      h: number,
      compact: boolean
    ) => {
      fillRoundRect(x, y, w, h, 32, emeraldGrad(x, y, w, h), "rgba(219, 245, 180, 0.45)", 2.5);
      // Left glowing emerald-lime edge strip
      fillRoundRect(x + 24, y + 26, 8, h - 52, 4, "#dbf5b4");

      const ix = x + 50;
      const iw = w - 76;
      let cy = y + (compact ? 36 : 44);

      // Shield Header Badge
      const shieldR = compact ? 14 : 17;
      drawShieldCheck(ix + shieldR, cy + 4, shieldR, "#198250", "#dbf5b4", "#ffffff");
      const badgeSize = fitFontSize(copy.shieldBadge, compact ? 16 : 19, 13, 900, iw - shieldR * 2 - 16);
      drawText(
        truncate(copy.shieldBadge, badgeSize, 900, iw - shieldR * 2 - 16),
        ix + shieldR * 2 + 12,
        cy + 10,
        badgeSize,
        900,
        "#dbf5b4"
      );

      if (mode === "circle") {
        // Real Circle Recruitment Spotlight inside the Emerald Solution Card!
        cy += compact ? 44 : 58;
        const nameFit = wrapLinesFit(config.groupName, compact ? 30 : 40, 22, 800, iw, 2);
        for (const line of nameFit.lines) {
          drawText(line, ix, cy, nameFit.fontSize, 800, "#ffffff");
          cy += Math.round(nameFit.fontSize * 1.18);
        }

        // Net Payout + Contribution Row
        const potBoxY = cy + (compact ? 4 : 12);
        const potBoxH = compact ? 104 : isStory ? 162 : 124;
        fillRoundRect(ix, potBoxY, iw, potBoxH, 22, "rgba(4, 24, 18, 0.65)", "rgba(219, 245, 180, 0.30)", 1.8);

        const boxInnerW = iw - 40;
        const netStr = fmtNaira(payout.net);
        const netFont = fitFontSize(netStr, compact ? 44 : isStory ? 68 : 54, 26, 900, boxInnerW * 0.54);
        drawText(
          truncate(payout.fee > 0 ? t.flyerWinnerCollectsNet : t.flyerWinnerCollectsFree, compact ? 12 : 14, 800, boxInnerW),
          ix + 20,
          potBoxY + (compact ? 24 : 30),
          compact ? 12 : 14,
          800,
          "#dbf5b4"
        );
        drawText(netStr, ix + 20, potBoxY + (compact ? 70 : isStory ? 96 : 82), netFont, 900, "#ffffff");

        // Right-aligned Contribution & Members summary inside pot box
        const metaRight = `${fmtNaira(config.contributionAmount)} · ${t.frequencyLabel(config.frequency)}`;
        const metaRight2 = `${config.memberLimit} ${t.peopleWord} · ${fmtStartDate(config.startDate, t.flyerSoon)}`;
        drawText(
          truncate(metaRight, compact ? 15 : 19, 800, boxInnerW * 0.42),
          ix + iw - 20,
          potBoxY + (compact ? 54 : isStory ? 74 : 62),
          compact ? 15 : 19,
          800,
          "#dbf5b4",
          "right"
        );
        drawText(
          truncate(metaRight2, compact ? 14 : 17, 600, boxInnerW * 0.42),
          ix + iw - 20,
          potBoxY + (compact ? 78 : isStory ? 104 : 88),
          compact ? 14 : 17,
          600,
          "#c7e8d8",
          "right"
        );

        // Slot dots inside potBox on taller cards
        if (isStory || isPortrait) {
          drawSlotDotsRow(
            ix + 20,
            potBoxY + potBoxH - (isStory ? 26 : 18),
            iw - 40,
            config.spotsFilled,
            config.memberLimit,
            "#dbf5b4",
            "rgba(219, 245, 180, 0.45)",
            "#c8e8d8",
            isStory ? 8 : 6,
            isStory ? 17 : 14
          );
        }

        // Punchline & trust lines below pot box if space permits
        let bottomY = potBoxY + potBoxH + (compact ? 22 : 34);
        const availH = y + h - bottomY - 14;
        if (availH >= 32) {
          const punchFit = wrapLinesFit(
            copy.punchline,
            compact ? 17 : isStory ? 23 : 19,
            14,
            600,
            iw,
            availH >= 84 ? 3 : 2
          );
          for (const pl of punchFit.lines) {
            drawText(pl, ix, bottomY, punchFit.fontSize, 600, "#dcf4e7");
            bottomY += Math.round(punchFit.fontSize * 1.32);
          }
        }
        if (isStory && y + h - bottomY >= 80) {
          bottomY += 10;
          [t.flyerTrustLine1, t.flyerTrustLine2].forEach((line) => {
            drawText(truncate(line, 19, 700, iw), ix, bottomY, 19, 700, "#dbf5b4");
            bottomY += 32;
          });
        } else if (isWide && y + h - bottomY >= 40) {
          drawSlotDotsRow(
            ix,
            y + h - 32,
            iw,
            config.spotsFilled,
            config.memberLimit,
            "#dbf5b4",
            "rgba(219, 245, 180, 0.45)",
            "#c8e8d8",
            7,
            16
          );
        }
      } else {
        // Brand Ad Mode: Bold Punchline + 3 Anti-Japa Proof Pillars!
        cy += compact ? 40 : 54;
        const punchFit = wrapLinesFit(
          copy.punchline,
          compact ? 22 : isStory ? 31 : 25,
          17,
          800,
          iw,
          3
        );
        for (const pl of punchFit.lines) {
          drawText(pl, ix, cy, punchFit.fontSize, 800, "#ffffff");
          cy += Math.round(punchFit.fontSize * 1.26);
        }

        // 3 Trust Pillar Cards
        const pillars = [t.flyerTrustLine1, t.flyerTrustLine2, t.flyerTrustLine3];
        const listY = cy + (compact ? 8 : 16);
        const footerNoteH = isStory || isWide ? 42 : 0;
        const listAvailH = Math.max(100, y + h - listY - 18 - footerNoteH);
        const rowGap = compact ? 8 : 12;
        const rowH = Math.min(compact ? 48 : 74, Math.floor((listAvailH - rowGap * 2) / 3));

        pillars.forEach((pillar, idx) => {
          const ry = listY + idx * (rowH + rowGap);
          if (ry + rowH > y + h - 10) return;
          fillRoundRect(ix, ry, iw, rowH, 16, "rgba(255, 255, 255, 0.08)", "rgba(219, 245, 180, 0.20)", 1.4);
          const cleanLine = pillar.replace(/^✓\s*/, "");
          drawShieldCheck(ix + 24, ry + rowH / 2, compact ? 10 : 13, "#198250", "#dbf5b4", "#ffffff");
          const pFit = wrapLinesFit(
            cleanLine,
            compact ? 16 : isStory ? 21 : 18,
            13,
            700,
            iw - 62,
            rowH >= 58 ? 2 : 1
          );
          const textStartY =
            pFit.lines.length === 1
              ? ry + rowH / 2 + pFit.fontSize * 0.34
              : ry + rowH / 2 - pFit.fontSize * 0.22;
          pFit.lines.forEach((l, li) => {
            drawText(l, ix + 48, textStartY + li * Math.round(pFit.fontSize * 1.24), pFit.fontSize, 700, "#f2fdf7");
          });
        });

        if (isStory || isWide) {
          drawText(
            truncate(`✨ ${t.flyerBrandCtaSub}`, compact ? 15 : 19, 700, iw),
            ix,
            y + h - 22,
            compact ? 15 : 19,
            700,
            "#dbf5b4"
          );
        }
      }
    };

    const drawViralFooter = (footY: number, footH: number) => {
      fillRoundRect(padX, footY, contentW, footH, 28, template.footerBg, template.cardBorder, 1.8);

      const ctaButtonText = mode === "brand" ? copy.brandCta : t.flyerJoinNow;
      if (isWide) {
        drawText(
          truncate(config.ctaNote.trim() || t.flyerBrandCtaSub, 16, 700, contentW - 420),
          padX + 28,
          footY + 34,
          16,
          700,
          template.accent
        );
        drawText(
          truncate(joinAddress, 24, 800, contentW - 420),
          padX + 28,
          footY + 68,
          24,
          800,
          template.ink
        );
        ctx.font = font(20, 900);
        const btnW = Math.min(390, Math.max(250, ctx.measureText(ctaButtonText).width + 64));
        fillRoundRect(padX + contentW - btnW - 16, footY + 16, btnW, footH - 32, 18, template.accent);
        const btnFont = fitFontSize(ctaButtonText, 20, 14, 900, btnW - 26);
        drawText(
          truncate(ctaButtonText, btnFont, 900, btnW - 26),
          padX + contentW - btnW / 2 - 16,
          footY + footH / 2 + btnFont * 0.35,
          btnFont,
          900,
          template.accentInk,
          "center"
        );
      } else {
        const topLine =
          config.ctaNote.trim() ||
          (mode === "circle" && spotsLeft > 0
            ? t.inviteMoreSubtitle(spotsLeft)
            : t.flyerBrandCtaSub);
        drawText(
          truncate(topLine, isSquare ? 19 : 23, 700, contentW - 56),
          padX + 28,
          footY + (isStory ? 50 : isSquare ? 38 : 44),
          isSquare ? 19 : 23,
          700,
          template.ink
        );

        const barY = footY + (isStory ? 78 : isSquare ? 58 : 66);
        const barH = isStory ? 78 : isSquare ? 62 : 66;
        fillRoundRect(padX + 24, barY, contentW - 48, barH, 20, "rgba(255,255,255,0.08)", template.cardBorder, 1.5);

        const btnW = isSquare ? 290 : 340;
        const urlMaxW = contentW - 48 - btnW - 40;
        drawText(
          truncate(joinAddress, isSquare ? 18 : 22, 800, urlMaxW),
          padX + 44,
          barY + barH * 0.61,
          isSquare ? 18 : 22,
          800,
          template.ink
        );
        fillRoundRect(padX + contentW - 24 - btnW - 8, barY + 8, btnW, barH - 16, 14, template.accent);
        const btnFont = fitFontSize(ctaButtonText, isSquare ? 17 : 20, 13, 900, btnW - 22);
        drawText(
          truncate(ctaButtonText, btnFont, 900, btnW - 22),
          padX + contentW - 24 - btnW / 2 - 8,
          barY + barH / 2 + btnFont * 0.34,
          btnFont,
          900,
          template.accentInk,
          "center"
        );

        if (isStory || isPortrait) {
          drawText(
            truncate(`collectipay.com.ng  ·  ${t.flyerFooterTagline}`, 17, 600, contentW - 48),
            W / 2,
            footY + footH - 18,
            17,
            600,
            template.muted,
            "center"
          );
        }
      }
    };

    if (isWide) {
      const topBadgeText =
        mode === "circle" && config.showSpotsBadge && spotsLeft > 0
          ? t.flyerSpotsLeftBadge(spotsLeft, config.memberLimit)
          : copy.kicker;
      const topEnd = drawBrandHeader(38, contentW, {
        text: topBadgeText,
        bg: template.alertBg || template.accent,
        ink: template.alertInk || template.accentInk,
      });
      const bodyY = topEnd + 26;
      const footH = 96;
      const footY = H - footH - 36;
      const bodyH = footY - bodyY - 24;
      const colGap = 32;
      const leftW = Math.round(contentW * 0.51);
      const rightW = contentW - leftW - colGap;

      drawViralMemeVisual(padX, bodyY, leftW, bodyH, true);
      drawEmeraldSolutionCard(padX + leftW + colGap, bodyY, rightW, bodyH, true);
      drawViralFooter(footY, footH);
    } else {
      const topY = isStory ? 68 : isSquare ? 36 : 44;
      const rightBadge =
        mode === "circle" && config.showSpotsBadge && spotsLeft > 0
          ? {
              text: t.flyerSpotsLeftBadge(spotsLeft, config.memberLimit),
              bg: template.accent,
              ink: template.accentInk,
            }
          : {
              text: copy.kicker,
              bg: template.alertBg || template.accent,
              ink: template.alertInk || template.accentInk,
            };
      const topEnd = drawBrandHeader(topY, contentW, rightBadge);

      const footH = isStory ? 214 : isSquare ? 142 : 172;
      const footY = H - footH - (isStory ? 58 : isSquare ? 34 : 40);
      const gap = isStory ? 34 : isSquare ? 18 : 24;
      const availMid = footY - topEnd - gap * 3;
      const memeH = Math.round(availMid * (isStory ? 0.53 : isSquare ? 0.56 : 0.54));
      const solH = availMid - memeH;

      const memeY = topEnd + gap;
      const solY = memeY + memeH + gap;

      drawViralMemeVisual(padX, memeY, contentW, memeH, isSquare);
      drawEmeraldSolutionCard(padX, solY, contentW, solH, isSquare);
      drawViralFooter(footY, footH);
    }
  } else {
    // ═════════════════════════════════════════════════════════════════════════
    // PACK 2: STUDIO LUXE RECRUITMENT & BRAND FLYERS (5 UPGRADED PRO TEMPLATES)
    // ═════════════════════════════════════════════════════════════════════════
    const heroTextInk = template.isLight ? "#ffffff" : template.ink;
    const heroMutedInk = template.isLight ? "#cce9da" : template.muted;
    const heroAccentInk = template.isLight ? "#dbf5b4" : template.accent;

    const statItems: Array<{ label: string; value: string; sub: string }> =
      mode === "brand"
        ? [
            {
              label: t.flyerCircleSize,
              value: `2–20 ${t.peopleWord}`,
              sub: t.privateLabel,
            },
            {
              label: t.flyerTurnOrder,
              value: t.fairRandomDrawBadge,
              sub: t.payoutOrderLabel("voted_custom"),
            },
            {
              label: t.payoutFeeLabel.toUpperCase(),
              value: "1% (max ₦2.5k)",
              sub: "1st Circle Free · ₦0 to pay",
            },
            {
              label: t.receiptLabel.toUpperCase(),
              value: "BVN ✓",
              sub: t.flyerFooterTagline,
            },
          ]
        : [
            {
              label: t.flyerEachPersonPays,
              value: fmtNaira(config.contributionAmount),
              sub: t.frequencyLabel(config.frequency),
            },
            {
              label: t.flyerCircleSize,
              value: `${config.memberLimit} ${t.peopleWord}`,
              sub: formatAdasheDuration(config.memberLimit, config.frequency),
            },
            {
              label: t.flyerTurnOrder,
              value: t.payoutOrderLabel(config.payoutOrderMode),
              sub: t.privateLabel,
            },
            {
              label: t.flyerFirstRoundDue,
              value: fmtStartDate(config.startDate, t.flyerSoon),
              sub: t.flyerGraceShort(config.gracePeriodHours),
            },
          ];

    const headerBadge =
      mode === "brand"
        ? {
            text: t.term.toUpperCase(),
            bg: template.accent,
            ink: template.accentInk,
          }
        : config.showSpotsBadge
          ? {
              text:
                spotsLeft > 0
                  ? t.flyerSpotsLeftBadge(spotsLeft, config.memberLimit)
                  : `${config.memberLimit} ${t.peopleWord.toUpperCase()}`,
              bg: template.accent,
              ink: template.accentInk,
            }
          : undefined;

    const headlineText = (
      config.headline.trim() ||
      (mode === "brand" ? t.flyerBrandHeadline : t.flyerHeadlines[0])
    ).toUpperCase();
    const displayTitle = mode === "brand" ? t.flyerBrandTitle : config.groupName;

    if (isWide) {
      // ── WIDESCREEN 16:9 TWO-COLUMN LUXE AD BANNER ─────────────────────────
      const topEnd = drawBrandHeader(44, contentW, headerBadge);
      const bodyY = topEnd + 32;
      const footH = 92;
      const footY = H - footH - 38;
      const bodyBottom = footY - 24;

      const colGap = 38;
      const leftW = Math.round(contentW * 0.53);
      const rightW = contentW - leftW - colGap;
      const rightX = padX + leftW + colGap;

      // Left Column: Headline pill, Title, Host/Proverb, Hero Payout Box
      ctx.font = font(18, 800);
      const hlW = Math.min(leftW, ctx.measureText(headlineText).width + 38);
      fillRoundRect(padX, bodyY, hlW, 40, 20, template.pillBg);
      drawText(truncate(headlineText, 18, 800, hlW - 24), padX + 19, bodyY + 26, 18, 800, template.pillInk);

      const titleFit = wrapLinesFit(displayTitle, 54, 34, 800, leftW, 2);
      let cursorY = bodyY + 98;
      for (const line of titleFit.lines) {
        drawText(line, padX, cursorY, titleFit.fontSize, 800, template.ink);
        cursorY += Math.round(titleFit.fontSize * 1.16);
      }

      if (mode === "brand") {
        drawText(
          truncate(`“${langMeta.proverb}”`, 20, 600, leftW, true),
          padX,
          cursorY + 2,
          20,
          600,
          template.muted,
          "left",
          true
        );
        cursorY += 34;
      } else if (config.showOrganizer && config.organizerName) {
        drawText(
          truncate(t.flyerHostedBy(config.organizerName), 20, 600, leftW),
          padX,
          cursorY + 2,
          20,
          600,
          template.muted
        );
        cursorY += 34;
      }

      // Hero Spotlight Box (Left bottom)
      const heroBoxY = Math.max(cursorY + 12, bodyY + 236);
      const heroBoxH = bodyBottom - heroBoxY;
      fillRoundRect(padX, heroBoxY, leftW, heroBoxH, 30, template.heroBg, template.heroBorder, 2.5);
      fillRoundRect(padX + 26, heroBoxY + 28, 8, heroBoxH - 56, 4, heroAccentInk);

      const heroLeft = padX + 54;
      const heroInnerW = leftW - 80;
      if (mode === "brand") {
        drawText(truncate(t.landingTagline.toUpperCase(), 16, 800, heroInnerW), heroLeft, heroBoxY + 46, 16, 800, heroAccentInk);
        const brandHeroFit = wrapLinesFit(t.landingPitch, 26, 18, 700, heroInnerW, 3);
        brandHeroFit.lines.forEach((line, idx) => {
          drawText(
            line,
            heroLeft,
            heroBoxY + 94 + idx * Math.round(brandHeroFit.fontSize * 1.30),
            brandHeroFit.fontSize,
            700,
            heroTextInk
          );
        });
        drawSlotDotsRow(
          heroLeft,
          heroBoxY + heroBoxH - 30,
          heroInnerW,
          6,
          10,
          heroAccentInk,
          "rgba(255,255,255,0.38)",
          heroMutedInk,
          7,
          16
        );
      } else {
        drawText(
          truncate(payout.fee > 0 ? t.flyerWinnerCollectsNet : t.flyerWinnerCollectsFree, 17, 800, heroInnerW),
          heroLeft,
          heroBoxY + 44,
          17,
          800,
          heroAccentInk
        );
        const payoutAmountText = fmtNaira(payout.net);
        const payoutSize = fitFontSize(payoutAmountText, 76, 44, 900, heroInnerW);
        drawText(payoutAmountText, heroLeft, heroBoxY + 122, payoutSize, 900, heroTextInk);
        const heroSub =
          payout.fee > 0
            ? t.flyerHeroSubWithFee(fmtNaira(payout.gross), payout.feePercent)
            : t.flyerHeroSubFree(config.memberLimit, fmtNaira(config.contributionAmount));
        drawText(truncate(heroSub, 18, 600, heroInnerW), heroLeft, heroBoxY + 162, 18, 600, heroMutedInk);
        drawSlotDotsRow(
          heroLeft,
          heroBoxY + heroBoxH - 28,
          heroInnerW,
          config.spotsFilled,
          config.memberLimit,
          heroAccentInk,
          "rgba(255,255,255,0.35)",
          heroMutedInk,
          7,
          16
        );
      }

      // Right Column: 2×2 Stats Grid + Verified Trust Seal Box
      const gridGap = 16;
      const cellW = (rightW - gridGap) / 2;
      const cellH = 148;
      statItems.forEach((item, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const cx = rightX + col * (cellW + gridGap);
        const cy = bodyY + row * (cellH + gridGap);
        fillRoundRect(cx, cy, cellW, cellH, 24, template.cardBg, template.cardBorder, 1.8);
        drawText(truncate(item.label, 14, 700, cellW - 40), cx + 22, cy + 36, 14, 700, template.muted);
        const valFont = fitFontSize(item.value, 28, 19, 800, cellW - 40);
        drawText(truncate(item.value, valFont, 800, cellW - 40), cx + 22, cy + 84, valFont, 800, template.ink);
        drawText(truncate(item.sub, 17, 600, cellW - 40), cx + 22, cy + 120, 17, 600, template.muted);
      });

      const trustY = bodyY + cellH * 2 + gridGap * 2;
      const trustH = Math.max(122, bodyBottom - trustY);
      fillRoundRect(rightX, trustY, rightW, trustH, 24, template.cardBg, template.cardBorder, 1.8);
      drawShieldCheck(
        rightX + 36,
        trustY + 38,
        16,
        template.isLight ? "#0f6a47" : "#198250",
        template.accent,
        "#ffffff"
      );
      drawText(
        truncate(t.flyerTrustHeading, 15, 800, rightW - 84),
        rightX + 64,
        trustY + 44,
        15,
        800,
        template.accent
      );
      drawText(truncate(t.flyerTrustLine1, 18, 700, rightW - 48), rightX + 24, trustY + 86, 18, 700, template.ink);
      drawText(
        truncate(config.ctaNote.trim() || t.flyerTrustLine2, 17, 600, rightW - 48),
        rightX + 24,
        trustY + 120,
        17,
        600,
        template.muted
      );
      if (trustH >= 165) {
        drawText(truncate(t.flyerTrustLine3, 17, 600, rightW - 48), rightX + 24, trustY + 152, 17, 600, template.muted);
      }

      // Footer CTA Bar
      fillRoundRect(padX, footY, contentW, footH, 26, template.footerBg, template.cardBorder, 1.5);
      drawText(t.flyerJoinLinkLabel, padX + 28, footY + 34, 14, 800, template.accent);
      drawText(truncate(joinAddress, 24, 700, contentW - 350), padX + 28, footY + 68, 24, 700, template.ink);

      const ctaW = 280;
      fillRoundRect(padX + contentW - ctaW - 14, footY + 15, ctaW, footH - 30, 18, template.accent);
      const ctaBtnFont = fitFontSize(t.flyerJoinNow, 20, 15, 800, ctaW - 24);
      drawText(
        truncate(t.flyerJoinNow, ctaBtnFont, 800, ctaW - 24),
        padX + contentW - ctaW / 2 - 14,
        footY + footH / 2 + ctaBtnFont * 0.34,
        ctaBtnFont,
        800,
        template.accentInk,
        "center"
      );
    } else {
      // ── VERTICAL / PORTRAIT / SQUARE LUXE LAYOUTS (9:16, 4:5, 1:1) ────────
      const topY = isStory ? 74 : isSquare ? 36 : 48;
      const topEnd = drawBrandHeader(topY, contentW, headerBadge);

      // Headline Kicker Pill
      let y = topEnd + (isStory ? 54 : isSquare ? 22 : 32);
      const hlFontSize = isSquare ? 18 : 21;
      const hlPillH = isSquare ? 40 : 46;
      ctx.font = font(hlFontSize, 800);
      const hlW = Math.min(contentW, ctx.measureText(headlineText).width + 44);
      fillRoundRect(padX, y, hlW, hlPillH, 23, template.pillBg);
      drawText(
        truncate(headlineText, hlFontSize, 800, hlW - 32),
        padX + 22,
        y + (isSquare ? 27 : 31),
        hlFontSize,
        800,
        template.pillInk
      );

      // Circle / Brand Title (auto-scaled so it never overflows vertically or collides with pill!)
      const titleFit = wrapLinesFit(
        displayTitle,
        isStory ? 72 : isSquare ? 50 : 60,
        isStory ? 44 : 34,
        800,
        contentW,
        isStory ? 3 : 2
      );
      y += hlPillH + Math.round(titleFit.fontSize * 0.92) + (isStory ? 22 : isSquare ? 14 : 18);
      const titleLineH = Math.round(titleFit.fontSize * 1.15);
      for (const line of titleFit.lines) {
        drawText(line, padX, y, titleFit.fontSize, 800, template.ink);
        y += titleLineH;
      }

      // Organizer / Cultural Proverb Subtitle
      if (mode === "brand") {
        drawText(
          truncate(`“${langMeta.proverb}”`, isSquare ? 20 : 24, 600, contentW, true),
          padX,
          y + 2,
          isSquare ? 20 : 24,
          600,
          template.muted,
          "left",
          true
        );
        y += isStory ? 40 : isSquare ? 26 : 32;
      } else if (config.showOrganizer && config.organizerName) {
        drawText(
          truncate(t.flyerHostedBy(config.organizerName), isSquare ? 20 : 24, 600, contentW),
          padX,
          y + 2,
          isSquare ? 20 : 24,
          600,
          template.muted
        );
        y += isStory ? 40 : isSquare ? 26 : 32;
      } else {
        y += isStory ? 12 : 6;
      }

      // Reserve exact footer space at bottom so middle sections never collide
      const footH = isStory ? 224 : isSquare ? 148 : 176;
      const footY = H - footH - (isStory ? 60 : isSquare ? 34 : 40);

      // Hero Spotlight Card (with visual Member-Slot Progress Dots!)
      const heroY = y + (isStory ? 18 : 8);
      const heroH = isStory ? 368 : isSquare ? 222 : 268;
      fillRoundRect(padX, heroY, contentW, heroH, 34, template.heroBg, template.heroBorder, 2.8);
      fillRoundRect(padX + 32, heroY + 32, 10, heroH - 64, 5, heroAccentInk);

      const heroLeft = padX + 66;
      const heroInnerW = contentW - 102;

      if (mode === "brand") {
        drawText(
          truncate(t.landingTagline.toUpperCase(), isSquare ? 17 : 21, 800, heroInnerW),
          heroLeft,
          heroY + (isStory ? 72 : isSquare ? 50 : 58),
          isSquare ? 17 : 21,
          800,
          heroAccentInk
        );
        const pitchFit = wrapLinesFit(
          t.landingPitch,
          isStory ? 34 : isSquare ? 23 : 27,
          18,
          700,
          heroInnerW,
          isStory ? 4 : 3
        );
        pitchFit.lines.forEach((line, idx) => {
          drawText(
            line,
            heroLeft,
            heroY + (isStory ? 130 : isSquare ? 92 : 106) + idx * Math.round(pitchFit.fontSize * 1.28),
            pitchFit.fontSize,
            700,
            heroTextInk
          );
        });
        drawSlotDotsRow(
          heroLeft,
          heroY + heroH - (isStory ? 42 : 28),
          heroInnerW,
          6,
          10,
          heroAccentInk,
          "rgba(255,255,255,0.38)",
          heroMutedInk,
          isStory ? 10 : 7,
          isStory ? 20 : 16
        );
      } else {
        drawText(
          truncate(
            payout.fee > 0 ? t.flyerWinnerCollectsNet : t.flyerWinnerCollectsFree,
            isSquare ? 17 : 21,
            800,
            heroInnerW
          ),
          heroLeft,
          heroY + (isStory ? 68 : isSquare ? 48 : 56),
          isSquare ? 17 : 21,
          800,
          heroAccentInk
        );

        const payoutAmountText = fmtNaira(payout.net);
        const bigSize = fitFontSize(
          payoutAmountText,
          isStory ? 110 : isSquare ? 74 : 88,
          isSquare ? 48 : 58,
          900,
          heroInnerW
        );
        drawText(
          payoutAmountText,
          heroLeft,
          heroY + (isStory ? 190 : isSquare ? 124 : 148),
          bigSize,
          900,
          heroTextInk
        );

        const heroSub =
          payout.fee > 0
            ? t.flyerHeroSubWithFee(fmtNaira(payout.gross), payout.feePercent)
            : t.flyerHeroSubFree(config.memberLimit, fmtNaira(config.contributionAmount));
        drawText(
          truncate(heroSub, isSquare ? 18 : 22, 600, heroInnerW),
          heroLeft,
          heroY + (isStory ? 242 : isSquare ? 160 : 190),
          isSquare ? 18 : 22,
          600,
          heroMutedInk
        );

        // Visual Member-Slot Progress Dots inside Hero Card!
        drawSlotDotsRow(
          heroLeft,
          heroY + heroH - (isStory ? 50 : isSquare ? 26 : 34),
          heroInnerW,
          config.spotsFilled,
          config.memberLimit,
          heroAccentInk,
          "rgba(255,255,255,0.36)",
          heroMutedInk,
          isStory ? 10 : isSquare ? 7 : 8,
          isStory ? 20 : isSquare ? 15 : 17
        );
      }

      // 2×2 Stats Grid (dynamically bounded against footY!)
      const gridGap = isStory ? 22 : isSquare ? 14 : 18;
      const gridY = heroY + heroH + (isStory ? 36 : isSquare ? 18 : 22);
      const hasTrustBanner = isStory || isPortrait;
      const trustMinH = isStory ? 186 : 102;
      const maxGridBottom = hasTrustBanner ? footY - trustMinH - (isStory ? 54 : 32) : footY - 22;
      const rawCellH = isStory ? 192 : isSquare ? 132 : 148;
      const cellH = Math.max(106, Math.min(rawCellH, Math.floor((maxGridBottom - gridY - gridGap) / 2)));
      const cellW = (contentW - gridGap) / 2;

      statItems.forEach((item, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const cx = padX + col * (cellW + gridGap);
        const cy = gridY + row * (cellH + gridGap);
        fillRoundRect(cx, cy, cellW, cellH, 26, template.cardBg, template.cardBorder, 2);
        drawText(
          truncate(item.label, isSquare ? 14 : 17, 700, cellW - 48),
          cx + 26,
          cy + (cellH < 130 ? 34 : 44),
          isSquare ? 14 : 17,
          700,
          template.muted
        );
        const valFont = fitFontSize(item.value, isSquare ? 29 : 36, 20, 800, cellW - 48);
        drawText(
          truncate(item.value, valFont, 800, cellW - 48),
          cx + 26,
          cy + Math.round(cellH * 0.56),
          valFont,
          800,
          template.ink
        );
        drawText(
          truncate(item.sub, isSquare ? 16 : 20, 600, cellW - 48),
          cx + 26,
          cy + Math.round(cellH * 0.82),
          isSquare ? 16 : 20,
          600,
          template.muted
        );
      });

      // Upgraded Trust Safeguards Banner with Vector Verified Shield Seal (Story & Portrait)
      const afterGridY = gridY + cellH * 2 + gridGap;
      if (hasTrustBanner) {
        const trustY = afterGridY + (isStory ? 30 : 18);
        const trustH = Math.max(96, Math.min(isStory ? 192 : 112, footY - trustY - (isStory ? 28 : 16)));
        fillRoundRect(padX, trustY, contentW, trustH, 28, template.cardBg, template.cardBorder, 2);

        drawShieldCheck(
          padX + 44,
          trustY + (isStory ? 44 : 38),
          isStory ? 18 : 15,
          template.isLight ? "#0f6a47" : "#198250",
          template.accent,
          "#ffffff"
        );

        if (isStory) {
          drawText(
            truncate(t.flyerTrustHeading, 19, 800, contentW - 104),
            padX + 76,
            trustY + 50,
            19,
            800,
            template.accent
          );
          const pillars = [t.flyerTrustLine1, t.flyerTrustLine2, t.flyerTrustLine3];
          pillars.forEach((p, i) => {
            drawText(
              truncate(p, 22, 600, contentW - 64),
              padX + 32,
              trustY + 94 + i * 35,
              22,
              600,
              template.ink
            );
          });
        } else {
          drawText(
            truncate(t.flyerTrustHeading, 16, 800, contentW - 100),
            padX + 70,
            trustY + 43,
            16,
            800,
            template.accent
          );
          drawText(
            truncate(`${t.flyerTrustLine1}  ·  ${t.flyerTrustLine3}`, 19, 700, contentW - 56),
            padX + 28,
            trustY + trustH - 22,
            19,
            700,
            template.ink
          );
        }
      }

      // Bottom CTA & Join Link Footer Card
      fillRoundRect(padX, footY, contentW, footH, 30, template.footerBg, template.cardBorder, 2);
      const ctaText =
        config.ctaNote.trim() ||
        (mode === "brand"
          ? t.flyerBrandCtaSub
          : spotsLeft > 0
            ? t.inviteMoreSubtitle(spotsLeft)
            : `${t.term} · ${t.privateLabel}`);
      drawText(
        truncate(ctaText, isSquare ? 20 : 24, 700, contentW - 60),
        padX + 30,
        footY + (isStory ? 54 : isSquare ? 42 : 48),
        isSquare ? 20 : 24,
        700,
        template.ink
      );

      const barInnerY = footY + (isStory ? 84 : isSquare ? 64 : 74);
      const barInnerH = isStory ? 74 : isSquare ? 58 : 64;
      fillRoundRect(
        padX + 26,
        barInnerY,
        contentW - 52,
        barInnerH,
        20,
        template.isLight ? "#eef8f2" : "rgba(255,255,255,0.09)",
        template.cardBorder,
        1.5
      );
      const ctaPillW = isSquare ? 210 : 254;
      drawText(
        truncate(joinAddress, isSquare ? 18 : 22, 700, contentW - 52 - ctaPillW - 44),
        padX + 48,
        barInnerY + barInnerH * 0.62,
        isSquare ? 18 : 22,
        700,
        template.ink
      );
      fillRoundRect(
        padX + contentW - 26 - ctaPillW - 8,
        barInnerY + 8,
        ctaPillW,
        barInnerH - 16,
        14,
        template.accent
      );
      const joinFont = fitFontSize(t.flyerJoinNow, isSquare ? 17 : 20, 13, 800, ctaPillW - 20);
      drawText(
        truncate(t.flyerJoinNow, joinFont, 800, ctaPillW - 20),
        padX + contentW - 26 - ctaPillW / 2 - 8,
        barInnerY + barInnerH / 2 + joinFont * 0.34,
        joinFont,
        800,
        template.accentInk,
        "center"
      );

      if (isStory || isPortrait) {
        drawText(
          truncate(`collectipay.com.ng  ·  ${t.flyerFooterTagline}`, 17, 600, contentW - 48),
          W / 2,
          footY + footH - 20,
          17,
          600,
          template.muted,
          "center"
        );
      }
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Couldn’t export flyer PNG."))),
      "image/png",
      1.0
    );
  });

  const fileSlug = makeFileSlug(mode === "brand" ? `CollectiPay_${template.id}` : config.groupName);
  const fileName = `CollectiPay_Adashe_${fileSlug}_${lang}_${aspect.id}.png`;
  const file = new File([blob], fileName, { type: "image/png" });
  const dataUrl = canvas.toDataURL("image/png", 1.0);

  return {
    canvas,
    blob,
    file,
    dataUrl,
    width: W,
    height: H,
    fileSlug,
    templateId: template.id,
    language: lang,
    aspect,
  };
}

/**
 * Exports the rendered ultra-HD Adashe flyer into a full-bleed, lossless PDF
 * sized proportionally to the selected aspect ratio (9:16, 4:5, 1:1, or 16:9).
 */
export function exportAdasheFlyerPdf(rendered: RenderedAdasheFlyer): void {
  const isLandscape = rendered.width > rendered.height;
  // Base width ~180mm (portrait/square) or ~260mm (landscape) for crisp phone & print output
  const pdfW = isLandscape ? 260 : 180;
  const pdfH = Math.round(((pdfW * rendered.height) / rendered.width) * 100) / 100;

  const doc = new jsPDF({
    orientation: isLandscape ? "landscape" : "portrait",
    unit: "mm",
    format: [pdfW, pdfH],
    compress: true,
  });

  doc.addImage(rendered.dataUrl, "PNG", 0, 0, pdfW, pdfH, undefined, "FAST");
  doc.save(`CollectiPay_Adashe_${rendered.fileSlug}_${rendered.language}_${rendered.aspect.id}.pdf`);
}
