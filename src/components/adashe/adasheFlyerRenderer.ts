import jsPDF from "jspdf";
import { format, isValid } from "date-fns";
import { splitGraphemes } from "@/lib/groupDescription";
import {
  formatAdasheDuration,
  formatAdasheFrequency,
  formatAdasheFrequencyAdverb,
  formatPayoutOrderMode,
  type AdasheFrequency,
  type AdashePayoutOrderMode,
} from "@/services/supabase/adasheService";
import { computeAdashePayoutFee } from "@/services/supabase/pricingService";

export type AdasheFlyerTemplateId =
  | "evergreen"
  | "royal_gold"
  | "clean_poster"
  | "sunset_pop"
  | "midnight_glass";

export type AdasheFlyerAspectId = "story" | "portrait" | "square" | "landscape";

export interface AdasheFlyerTemplateMeta {
  id: AdasheFlyerTemplateId;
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
}

export const ADASHE_FLYER_TEMPLATES: AdasheFlyerTemplateMeta[] = [
  {
    id: "evergreen",
    name: "Evergreen Luxe",
    vibe: "CollectiPay Signature",
    swatchBg: "#083529",
    swatchAccent: "#dbf5b4",
    swatchText: "#ffffff",
    isLight: false,
    bgStart: "#072820",
    bgMid: "#0a3b2e",
    bgEnd: "#061d17",
    glowA: "rgba(45, 174, 117, 0.34)",
    glowB: "rgba(219, 245, 180, 0.16)",
    cardBg: "rgba(255, 255, 255, 0.085)",
    cardBorder: "rgba(219, 245, 180, 0.22)",
    heroBg: "rgba(9, 63, 49, 0.88)",
    heroBorder: "rgba(219, 245, 180, 0.42)",
    ink: "#f7fdf9",
    muted: "#bedccc",
    accent: "#dbf5b4",
    accentInk: "#092b21",
    pillBg: "rgba(219, 245, 180, 0.16)",
    pillInk: "#dbf5b4",
    ringColor: "rgba(219, 245, 180, 0.13)",
    footerBg: "rgba(4, 24, 19, 0.82)",
  },
  {
    id: "royal_gold",
    name: "Royal Gold",
    vibe: "Premium VIP Circle",
    swatchBg: "#121318",
    swatchAccent: "#f0c869",
    swatchText: "#fff7e2",
    isLight: false,
    bgStart: "#121318",
    bgMid: "#1b1914",
    bgEnd: "#0b0c10",
    glowA: "rgba(240, 200, 105, 0.28)",
    glowB: "rgba(202, 145, 42, 0.16)",
    cardBg: "rgba(255, 248, 232, 0.07)",
    cardBorder: "rgba(240, 200, 105, 0.28)",
    heroBg: "rgba(32, 26, 15, 0.9)",
    heroBorder: "rgba(240, 200, 105, 0.56)",
    ink: "#fffaf0",
    muted: "#d8cbb0",
    accent: "#f2ca6b",
    accentInk: "#171206",
    pillBg: "rgba(242, 202, 107, 0.17)",
    pillInk: "#f7da8f",
    ringColor: "rgba(242, 202, 107, 0.14)",
    footerBg: "rgba(10, 10, 13, 0.88)",
  },
  {
    id: "clean_poster",
    name: "Clean Poster",
    vibe: "Bright & Print-Ready",
    swatchBg: "#eef9f2",
    swatchAccent: "#0f6a47",
    swatchText: "#0c3027",
    isLight: true,
    bgStart: "#f5fcf8",
    bgMid: "#e7f6ed",
    bgEnd: "#eff9f3",
    glowA: "rgba(45, 174, 117, 0.16)",
    glowB: "rgba(15, 106, 71, 0.1)",
    cardBg: "#ffffff",
    cardBorder: "#c5e2d2",
    heroBg: "#0b382b",
    heroBorder: "#158059",
    ink: "#0c2d23",
    muted: "#44675b",
    accent: "#0f6a47",
    accentInk: "#ffffff",
    pillBg: "#d6f2e2",
    pillInk: "#0c4f36",
    ringColor: "rgba(15, 106, 71, 0.10)",
    footerBg: "#ffffff",
  },
  {
    id: "sunset_pop",
    name: "Vibrant Coral",
    vibe: "Bold Social Ad",
    swatchBg: "#6a1b34",
    swatchAccent: "#ffd28a",
    swatchText: "#fff7f2",
    isLight: false,
    bgStart: "#2e0d20",
    bgMid: "#6f1d35",
    bgEnd: "#b6402a",
    glowA: "rgba(255, 199, 107, 0.28)",
    glowB: "rgba(255, 118, 87, 0.25)",
    cardBg: "rgba(255, 248, 242, 0.11)",
    cardBorder: "rgba(255, 220, 173, 0.28)",
    heroBg: "rgba(38, 10, 24, 0.72)",
    heroBorder: "rgba(255, 210, 138, 0.52)",
    ink: "#fffaf6",
    muted: "#f7d6c8",
    accent: "#ffd589",
    accentInk: "#351018",
    pillBg: "rgba(255, 213, 137, 0.20)",
    pillInk: "#ffe3ad",
    ringColor: "rgba(255, 224, 178, 0.14)",
    footerBg: "rgba(30, 8, 19, 0.78)",
  },
  {
    id: "midnight_glass",
    name: "Midnight Fintech",
    vibe: "Modern Sleek",
    swatchBg: "#0d1a2e",
    swatchAccent: "#76f2cd",
    swatchText: "#f1f8ff",
    isLight: false,
    bgStart: "#091323",
    bgMid: "#11243f",
    bgEnd: "#08121f",
    glowA: "rgba(56, 189, 248, 0.26)",
    glowB: "rgba(118, 242, 205, 0.22)",
    cardBg: "rgba(255, 255, 255, 0.08)",
    cardBorder: "rgba(118, 242, 205, 0.24)",
    heroBg: "rgba(11, 31, 56, 0.88)",
    heroBorder: "rgba(118, 242, 205, 0.48)",
    ink: "#f3f9ff",
    muted: "#b4cce0",
    accent: "#76f2cd",
    accentInk: "#071a26",
    pillBg: "rgba(118, 242, 205, 0.15)",
    pillInk: "#99f7dc",
    ringColor: "rgba(125, 211, 252, 0.12)",
    footerBg: "rgba(6, 14, 26, 0.85)",
  },
];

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
  aspect: AdasheFlyerAspectMeta;
}

function fmtNaira(amount: number): string {
  const n = Number(amount) || 0;
  return `₦${n.toLocaleString("en-NG", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtStartDate(iso?: string | null): string {
  if (!iso) return "Soon";
  const d = new Date(iso);
  return isValid(d) ? format(d, "MMM d, yyyy") : "Soon";
}

function makeFileSlug(name: string): string {
  const clean = name
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 36);
  return clean || "Adashe_Circle";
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
  const spotsLeft = Math.max(0, config.memberLimit - config.spotsFilled);
  const payout = computeAdashePayoutFee(config.potAmount, config.feePercent, config.feeCap);
  const lines = [
    `${config.headline.trim() || "JOIN OUR ADASHE CIRCLE"} — ${config.groupName}`,
    "",
    `💰 Each person pays: ${fmtNaira(config.contributionAmount)} ${formatAdasheFrequencyAdverb(config.frequency)}`,
    `🏆 Round payout: ${fmtNaira(payout.net)}${payout.fee > 0 ? ` net (from ${fmtNaira(payout.gross)} pot)` : " (0% payout fee)"}`,
    `👥 Circle size: ${config.memberLimit} members (${formatAdasheDuration(config.memberLimit, config.frequency)})`,
    `🎲 Turn order: ${formatPayoutOrderMode(config.payoutOrderMode)}`,
    `📅 First round due: ${fmtStartDate(config.startDate)}`,
    spotsLeft > 0 ? `🔥 Only ${spotsLeft} of ${config.memberLimit} spots left!` : null,
    config.ctaNote.trim() ? `\n${config.ctaNote.trim()}` : null,
    "",
    "Protected on CollectiPay: BVN-verified members, automated wallet payouts, and transparent turn records.",
    `👉 Join here: ${config.joinLink}`,
  ];
  return lines.filter((line) => line !== null).join("\n");
}

export async function renderAdasheFlyer(config: AdasheFlyerConfig): Promise<RenderedAdasheFlyer> {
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
    config.useCoverPhoto ? loadImageSafe(config.coverUrl) : Promise.resolve(null),
    loadImageSafe("/collectipay-mark.svg"),
    fontsReady,
  ]);

  const payout = computeAdashePayoutFee(config.potAmount, config.feePercent, config.feeCap);
  const spotsLeft = Math.max(0, config.memberLimit - config.spotsFilled);
  const joinAddress = config.joinLink.replace(/^https?:\/\//, "");
  const isWide = aspect.id === "landscape";
  const isStory = aspect.id === "story";
  const isSquare = aspect.id === "square";

  const font = (size: number, weight: number) =>
    `${weight} ${Math.round(size)}px "Instrument Sans", "Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif`;

  const trimDangling = (chars: string[]) => {
    while (chars.length > 0 && /^[\s\uFE0E\uFE0F\u200D\u200C]$/.test(chars[chars.length - 1])) {
      chars.pop();
    }
    return chars;
  };

  const truncate = (value: string, size: number, weight: number, maxWidth: number) => {
    ctx.font = font(size, weight);
    if (ctx.measureText(value).width <= maxWidth) return value;
    const chars = splitGraphemes(value);
    while (chars.length > 1 && ctx.measureText(`${trimDangling([...chars]).join("")}…`).width > maxWidth) {
      chars.pop();
    }
    const clean = trimDangling(chars).join("");
    return clean ? `${clean}…` : "…";
  };

  const wrapLines = (value: string, size: number, weight: number, maxWidth: number, maxLines = 3) => {
    ctx.font = font(size, weight);
    const out: string[] = [];
    let current = "";
    const words = value.trim().split(/\s+/).filter(Boolean);
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) out.push(current);
        current = word;
        if (out.length === maxLines - 1) {
          // Consume remaining words on the last line and truncate gracefully
          break;
        }
      }
    }
    if (current && out.length < maxLines) out.push(current);
    // If there were leftover words, combine remaining words into the last line and truncate
    const consumedWords = out.join(" ").split(/\s+/).filter(Boolean).length;
    if (out.length === maxLines && consumedWords < words.length) {
      const rest = words.slice(consumedWords - out[maxLines - 1].split(/\s+/).length).join(" ");
      out[maxLines - 1] = truncate(rest, size, weight, maxWidth);
    } else if (out.length > 0) {
      out[out.length - 1] = truncate(out[out.length - 1], size, weight, maxWidth);
    }
    return out;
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
    ctx.roundRect(x, y, w, h, r);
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
    align: CanvasTextAlign = "left"
  ) => {
    ctx.save();
    ctx.font = font(size, weight);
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

  // ── 1. STUDIO BACKGROUND ──────────────────────────────────────────────────
  const bgGrad = ctx.createLinearGradient(0, 0, W * 0.85, H);
  bgGrad.addColorStop(0, template.bgStart);
  bgGrad.addColorStop(0.55, template.bgMid);
  bgGrad.addColorStop(1, template.bgEnd);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Optional Circle Cover Photo Backdrop (softly blended so text stays 100% crisp)
  if (coverImg) {
    ctx.save();
    const scale = Math.max(W / coverImg.naturalWidth, H / coverImg.naturalHeight);
    const dw = coverImg.naturalWidth * scale;
    const dh = coverImg.naturalHeight * scale;
    ctx.globalAlpha = template.isLight ? 0.14 : 0.24;
    ctx.drawImage(coverImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();

    const wash = ctx.createLinearGradient(0, 0, 0, H);
    if (template.isLight) {
      wash.addColorStop(0, "rgba(244, 252, 247, 0.78)");
      wash.addColorStop(0.5, "rgba(236, 249, 241, 0.88)");
      wash.addColorStop(1, "rgba(242, 251, 246, 0.94)");
    } else {
      wash.addColorStop(0, `${template.bgStart}cc`);
      wash.addColorStop(0.45, `${template.bgMid}d9`);
      wash.addColorStop(1, `${template.bgEnd}f2`);
    }
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, W, H);
  }

  // Luminous radial glows
  const drawGlow = (cx: number, cy: number, radius: number, color: string) => {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    g.addColorStop(0, color);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
  };
  drawGlow(W * 0.86, H * 0.14, Math.max(W, H) * 0.42, template.glowA);
  drawGlow(W * 0.14, H * 0.84, Math.max(W, H) * 0.36, template.glowB);

  // Architectural concentric rings motif
  ctx.save();
  ctx.strokeStyle = template.ringColor;
  ctx.lineWidth = 2;
  const ringCx = isWide ? W * 0.92 : W * 0.88;
  const ringCy = isWide ? H * 0.18 : H * 0.12;
  for (const r of [140, 220, 310, 410, 520]) {
    ctx.beginPath();
    ctx.arc(ringCx, ringCy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Luxury subtle inner frame for Royal Gold / Clean Poster
  if (template.id === "royal_gold" || template.id === "clean_poster") {
    ctx.save();
    ctx.strokeStyle = template.id === "royal_gold" ? "rgba(242, 202, 107, 0.32)" : "rgba(15, 106, 71, 0.18)";
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(24, 24, W - 48, H - 48, 36);
    ctx.stroke();
    ctx.restore();
  }

  // ── 2. LAYOUT CONTENT ─────────────────────────────────────────────────────
  const padX = isWide ? 68 : 64;
  const contentW = W - padX * 2;
  const heroTextInk = template.isLight ? "#ffffff" : template.ink;
  const heroMutedInk = template.isLight ? "#cce9da" : template.muted;
  const heroAccentInk = template.isLight ? "#dbf5b4" : template.accent;

  const statItems: Array<{ label: string; value: string; sub: string }> = [
    {
      label: "EACH PERSON PAYS",
      value: fmtNaira(config.contributionAmount),
      sub: formatAdasheFrequency(config.frequency),
    },
    {
      label: "CIRCLE SIZE",
      value: `${config.memberLimit} Members`,
      sub: formatAdasheDuration(config.memberLimit, config.frequency),
    },
    {
      label: "TURN ORDER",
      value:
        config.payoutOrderMode === "random_draw"
          ? "Fair Draw"
          : config.payoutOrderMode === "join_order"
            ? "Join Order"
            : "Group Vote",
      sub: "Locked & transparent",
    },
    {
      label: "FIRST ROUND DUE",
      value: fmtStartDate(config.startDate),
      sub: `${config.gracePeriodHours}h grace period`,
    },
  ];

  const drawTopHeader = (y: number, maxW: number) => {
    const brandPillH = isWide ? 54 : 58;
    const brandPillW = isWide ? 286 : 304;
    fillRoundRect(
      padX,
      y,
      brandPillW,
      brandPillH,
      brandPillH / 2,
      template.isLight ? "#0b352a" : "rgba(255,255,255,0.12)",
      template.isLight ? undefined : "rgba(255,255,255,0.18)",
      1.5
    );
    drawBrandMark(padX + 10, y + (brandPillH - 38) / 2, 38);
    drawText(
      "CollectiPay",
      padX + 58,
      y + brandPillH * 0.62,
      isWide ? 23 : 24,
      800,
      "#ffffff"
    );
    drawText(
      "· ADASHE",
      padX + 188,
      y + brandPillH * 0.62,
      isWide ? 18 : 19,
      700,
      "#dbf5b4"
    );

    if (config.showSpotsBadge) {
      const badgeText =
        spotsLeft > 0
          ? `${spotsLeft} OF ${config.memberLimit} SPOTS LEFT`
          : `${config.memberLimit} MEMBER CIRCLE`;
      ctx.font = font(isWide ? 18 : 20, 800);
      const textW = ctx.measureText(badgeText).width;
      const pillW = Math.min(maxW - brandPillW - 20, textW + 44);
      const pillX = padX + maxW - pillW;
      fillRoundRect(pillX, y + 4, pillW, brandPillH - 8, (brandPillH - 8) / 2, template.accent);
      drawText(
        truncate(badgeText, isWide ? 18 : 20, 800, pillW - 28),
        pillX + pillW / 2,
        y + brandPillH * 0.63,
        isWide ? 18 : 20,
        800,
        template.accentInk,
        "center"
      );
    }
    return y + brandPillH;
  };

  if (isWide) {
    // ── WIDESCREEN 16:9 TWO-COLUMN AD BANNER ────────────────────────────────
    const topEnd = drawTopHeader(48, contentW);
    const bodyY = topEnd + 36;
    const colGap = 40;
    const leftW = Math.round(contentW * 0.54);
    const rightW = contentW - leftW - colGap;
    const rightX = padX + leftW + colGap;

    // Left Column: Headline pill, Title, Payout Hero Card
    const headlineText = (config.headline.trim() || "JOIN OUR ADASHE CIRCLE").toUpperCase();
    ctx.font = font(18, 800);
    const hlW = Math.min(leftW, ctx.measureText(headlineText).width + 36);
    fillRoundRect(padX, bodyY, hlW, 40, 20, template.pillBg);
    drawText(truncate(headlineText, 18, 800, hlW - 24), padX + 18, bodyY + 26, 18, 800, template.pillInk);

    const titleLines = wrapLines(config.groupName, 54, 800, leftW, 2);
    let cursorY = bodyY + 104;
    for (const line of titleLines) {
      drawText(line, padX, cursorY, 54, 800, template.ink);
      cursorY += 64;
    }

    if (config.showOrganizer && config.organizerName) {
      drawText(
        truncate(`Hosted by ${config.organizerName}  ·  BVN Verified Circle`, 21, 600, leftW),
        padX,
        cursorY + 2,
        21,
        600,
        template.muted
      );
      cursorY += 36;
    }

    // Payout Spotlight Box (Left bottom)
    const heroBoxY = Math.max(cursorY + 14, bodyY + 250);
    const heroBoxH = 224;
    fillRoundRect(padX, heroBoxY, leftW, heroBoxH, 30, template.heroBg, template.heroBorder, 2.5);
    drawText(
      payout.fee > 0 ? "ROUND PAYOUT POT (EST. NET TO WINNER)" : "FULL ROUND PAYOUT POT (0% FEE)",
      padX + 32,
      heroBoxY + 46,
      18,
      700,
      heroAccentInk
    );
    const payoutAmountText = fmtNaira(payout.net);
    const payoutSize = payoutAmountText.length > 11 ? 66 : 78;
    drawText(payoutAmountText, padX + 32, heroBoxY + 132, payoutSize, 900, heroTextInk);
    drawText(
      payout.fee > 0
        ? `Gross pot ${fmtNaira(payout.gross)} · ${payout.feePercent}% payout fee · Paid straight to wallet`
        : "Auto-credited to each winner’s CollectiPay wallet every round",
      padX + 32,
      heroBoxY + 184,
      19,
      600,
      heroMutedInk
    );

    // Right Column: 2x2 Stats Grid + Trust Box
    const gridGap = 18;
    const cellW = (rightW - gridGap) / 2;
    const cellH = 152;
    statItems.forEach((item, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cx = rightX + col * (cellW + gridGap);
      const cy = bodyY + row * (cellH + gridGap);
      fillRoundRect(cx, cy, cellW, cellH, 24, template.cardBg, template.cardBorder, 1.8);
      drawText(item.label, cx + 24, cy + 38, 15, 700, template.muted);
      drawText(truncate(item.value, 30, 800, cellW - 44), cx + 24, cy + 88, 30, 800, template.ink);
      drawText(truncate(item.sub, 18, 600, cellW - 44), cx + 24, cy + 124, 18, 600, template.muted);
    });

    const trustY = bodyY + cellH * 2 + gridGap * 2 + 6;
    const trustH = heroBoxY + heroBoxH - trustY;
    fillRoundRect(rightX, trustY, rightW, Math.max(122, trustH), 24, template.cardBg, template.cardBorder, 1.8);
    drawText("SAFE & DEMOCRATIC ADASHE", rightX + 24, trustY + 38, 15, 800, template.accent);
    drawText("✓ BVN-Verified Members   ✓ Wallet Auto-Payout", rightX + 24, trustY + 74, 19, 700, template.ink);
    drawText(
      truncate(config.ctaNote.trim() || "Tap the CollectiPay link to request your spot before it fills up.", 18, 500, rightW - 48),
      rightX + 24,
      trustY + 108,
      18,
      500,
      template.muted
    );

    // Footer CTA Bar
    const footH = 92;
    const footY = H - footH - 42;
    fillRoundRect(padX, footY, contentW, footH, 26, template.footerBg, template.cardBorder, 1.5);
    drawText("JOIN LINK", padX + 28, footY + 34, 14, 800, template.accent);
    drawText(truncate(joinAddress, 24, 700, contentW - 340), padX + 28, footY + 68, 24, 700, template.ink);

    const ctaW = 270;
    fillRoundRect(padX + contentW - ctaW - 14, footY + 15, ctaW, footH - 30, 18, template.accent);
    drawText("REQUEST TO JOIN →", padX + contentW - ctaW / 2 - 14, footY + 56, 20, 800, template.accentInk, "center");
  } else {
    // ── VERTICAL / PORTRAIT / SQUARE LAYOUTS (9:16 DEFAULT, 4:5, 1:1) ──────
    const topY = isStory ? 84 : isSquare ? 44 : 56;
    const topEnd = drawTopHeader(topY, contentW);

    // Headline Kicker Pill
    let y = topEnd + (isStory ? 66 : isSquare ? 28 : 42);
    const headlineText = (config.headline.trim() || "JOIN OUR ADASHE CIRCLE").toUpperCase();
    const hlFontSize = isSquare ? 19 : 22;
    ctx.font = font(hlFontSize, 800);
    const hlW = Math.min(contentW, ctx.measureText(headlineText).width + 44);
    fillRoundRect(padX, y, hlW, isSquare ? 42 : 48, 24, template.pillBg);
    drawText(
      truncate(headlineText, hlFontSize, 800, hlW - 32),
      padX + 22,
      y + (isSquare ? 28 : 32),
      hlFontSize,
      800,
      template.pillInk
    );

    // Group Title
    y += isStory ? 112 : isSquare ? 82 : 94;
    const titleFontSize = isStory ? 74 : isSquare ? 52 : 62;
    const titleLineH = isStory ? 86 : isSquare ? 60 : 72;
    const titleLines = wrapLines(config.groupName, titleFontSize, 800, contentW, isStory ? 3 : 2);
    for (const line of titleLines) {
      drawText(line, padX, y, titleFontSize, 800, template.ink);
      y += titleLineH;
    }

    // Organizer / Plain-English Subtitle
    if (config.showOrganizer && config.organizerName) {
      drawText(
        truncate(`Hosted by ${config.organizerName}  ·  BVN-Verified Private Circle`, isSquare ? 21 : 25, 600, contentW),
        padX,
        y + 4,
        isSquare ? 21 : 25,
        600,
        template.muted
      );
      y += isStory ? 44 : isSquare ? 28 : 34;
    } else {
      y += isStory ? 18 : 10;
    }

    // Hero Payout Spotlight Card
    const heroY = y + (isStory ? 26 : 12);
    const heroH = isStory ? 350 : isSquare ? 210 : 258;
    fillRoundRect(padX, heroY, contentW, heroH, 36, template.heroBg, template.heroBorder, 3);

    // Accent strip inside hero card
    fillRoundRect(padX + 36, heroY + 34, 10, heroH - 68, 5, heroAccentInk);

    const heroLeft = padX + 70;
    drawText(
      payout.fee > 0
        ? "EACH WINNER COLLECTS (NET PAYOUT)"
        : "EACH WINNER COLLECTS (0% PAYOUT FEE)",
      heroLeft,
      heroY + (isStory ? 74 : isSquare ? 54 : 62),
      isSquare ? 18 : 22,
      800,
      heroAccentInk
    );

    const payoutAmountText = fmtNaira(payout.net);
    const bigSize = isStory
      ? payoutAmountText.length > 10
        ? 92
        : 112
      : isSquare
        ? payoutAmountText.length > 10
          ? 64
          : 76
        : payoutAmountText.length > 10
          ? 76
          : 90;
    drawText(
      payoutAmountText,
      heroLeft,
      heroY + (isStory ? 200 : isSquare ? 132 : 158),
      bigSize,
      900,
      heroTextInk
    );

    const heroSub =
      payout.fee > 0
        ? `Gross pot ${fmtNaira(payout.gross)} · ${payout.feePercent}% fee · Auto-paid to CollectiPay wallet`
        : `${config.memberLimit} members × ${fmtNaira(config.contributionAmount)} · Auto-paid to wallet`;
    drawText(
      truncate(heroSub, isSquare ? 19 : 23, 600, contentW - 104),
      heroLeft,
      heroY + (isStory ? 256 : isSquare ? 174 : 204),
      isSquare ? 19 : 23,
      600,
      heroMutedInk
    );

    if (isStory) {
      // Visual spots filled progress bar inside Story hero
      const barY = heroY + 292;
      const barW = contentW - 104;
      fillRoundRect(heroLeft, barY, barW, 16, 8, "rgba(255,255,255,0.16)");
      const pct = Math.max(0.1, Math.min(1, config.spotsFilled / Math.max(1, config.memberLimit)));
      fillRoundRect(heroLeft, barY, Math.round(barW * pct), 16, 8, heroAccentInk);
    }

    // 2×2 Circle Stats Grid
    const gridY = heroY + heroH + (isStory ? 44 : isSquare ? 22 : 30);
    const gridGap = isStory ? 24 : isSquare ? 16 : 20;
    const cellW = (contentW - gridGap) / 2;
    const cellH = isStory ? 198 : isSquare ? 136 : 162;

    statItems.forEach((item, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cx = padX + col * (cellW + gridGap);
      const cy = gridY + row * (cellH + gridGap);
      fillRoundRect(cx, cy, cellW, cellH, 28, template.cardBg, template.cardBorder, 2);
      drawText(item.label, cx + 28, cy + (isSquare ? 36 : 46), isSquare ? 15 : 18, 700, template.muted);
      drawText(
        truncate(item.value, isSquare ? 30 : 38, 800, cellW - 52),
        cx + 28,
        cy + (isSquare ? 82 : 106),
        isSquare ? 30 : 38,
        800,
        template.ink
      );
      drawText(
        truncate(item.sub, isSquare ? 17 : 22, 600, cellW - 52),
        cx + 28,
        cy + (isSquare ? 114 : 152),
        isSquare ? 17 : 22,
        600,
        template.muted
      );
    });

    // Trust Safeguards Banner (Story & Portrait)
    const afterGridY = gridY + cellH * 2 + gridGap;
    if (isStory || aspect.id === "portrait") {
      const trustY = afterGridY + (isStory ? 38 : 24);
      const trustH = isStory ? 182 : 112;
      fillRoundRect(padX, trustY, contentW, trustH, 28, template.cardBg, template.cardBorder, 2);
      if (isStory) {
        drawText("WHY MEMBERS TRUST THIS CIRCLE", padX + 32, trustY + 46, 19, 800, template.accent);
        const pillars = [
          "✓ Every member verifies their 11-digit BVN before joining",
          "✓ In-app wallet payments — instant automated pot payout",
          "✓ Locked turn schedule & democratic member voting",
        ];
        pillars.forEach((p, i) => {
          drawText(truncate(p, 23, 600, contentW - 64), padX + 32, trustY + 90 + i * 36, 23, 600, template.ink);
        });
      } else {
        drawText("PROTECTED ON COLLECTIPAY", padX + 28, trustY + 40, 17, 800, template.accent);
        drawText(
          "✓ BVN-Verified Members   ✓ Auto Wallet Payouts   ✓ Member Voting",
          padX + 28,
          trustY + 80,
          22,
          700,
          template.ink
        );
      }
    }

    // Bottom CTA & Join Link Footer Card
    const footH = isStory ? 228 : isSquare ? 156 : 186;
    const footY = H - footH - (isStory ? 66 : isSquare ? 40 : 48);
    fillRoundRect(padX, footY, contentW, footH, 32, template.footerBg, template.cardBorder, 2);

    const ctaText =
      config.ctaNote.trim() ||
      (spotsLeft > 0
        ? `Only ${spotsLeft} ${spotsLeft === 1 ? "spot" : "spots"} left — tap the invite link to join!`
        : "Private invite-only circle on CollectiPay");
    drawText(
      truncate(ctaText, isSquare ? 21 : 25, 700, contentW - 64),
      padX + 32,
      footY + (isStory ? 56 : isSquare ? 44 : 50),
      isSquare ? 21 : 25,
      700,
      template.ink
    );

    // Join URL + CTA Pill
    const barInnerY = footY + (isStory ? 88 : isSquare ? 68 : 78);
    const barInnerH = isStory ? 74 : isSquare ? 58 : 66;
    fillRoundRect(
      padX + 28,
      barInnerY,
      contentW - 56,
      barInnerH,
      20,
      template.isLight ? "#eef8f2" : "rgba(255,255,255,0.09)",
      template.cardBorder,
      1.5
    );
    const ctaPillW = isSquare ? 196 : 230;
    drawText(
      truncate(joinAddress, isSquare ? 19 : 22, 700, contentW - 56 - ctaPillW - 44),
      padX + 50,
      barInnerY + barInnerH * 0.62,
      isSquare ? 19 : 22,
      700,
      template.ink
    );
    fillRoundRect(
      padX + contentW - 28 - ctaPillW - 8,
      barInnerY + 8,
      ctaPillW,
      barInnerH - 16,
      14,
      template.accent
    );
    drawText(
      "JOIN NOW →",
      padX + contentW - 28 - ctaPillW / 2 - 8,
      barInnerY + barInnerH * 0.61,
      isSquare ? 18 : 21,
      800,
      template.accentInk,
      "center"
    );

    if (isStory || aspect.id === "portrait") {
      drawText(
        "collectipay.com.ng  ·  Save together. Decide together.",
        W / 2,
        footY + footH - 22,
        18,
        600,
        template.muted,
        "center"
      );
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Couldn’t export flyer PNG."))),
      "image/png",
      1.0
    );
  });

  const fileSlug = makeFileSlug(config.groupName);
  const fileName = `CollectiPay_Adashe_Flyer_${fileSlug}_${aspect.id}.png`;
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
  const pdfH = Math.round((pdfW * rendered.height) / rendered.width * 100) / 100;

  const doc = new jsPDF({
    orientation: isLandscape ? "landscape" : "portrait",
    unit: "mm",
    format: [pdfW, pdfH],
    compress: true,
  });

  doc.addImage(rendered.dataUrl, "PNG", 0, 0, pdfW, pdfH, undefined, "FAST");
  doc.save(`CollectiPay_Adashe_Flyer_${rendered.fileSlug}_${rendered.aspect.id}.pdf`);
}
