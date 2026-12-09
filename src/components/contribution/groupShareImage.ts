import { splitGraphemes } from "@/lib/groupDescription";

export const COLLECTIPAY_SHARE_HOST = "collectipay.com.ng";

export const sharePalettes = {
  emerald: { paper: "#092b24", surface: "#133d33", ink: "#f5fcf8", muted: "#bbd8cc", accent: "#ddf5b7", line: "#396359" },
  mint: { paper: "#edf7ee", surface: "#ffffff", ink: "#143a2d", muted: "#416456", accent: "#15684e", line: "#c1d9cb" },
  midnight: { paper: "#151e26", surface: "#222e37", ink: "#f4f9fb", muted: "#b7cbd2", accent: "#abe4e0", line: "#4b606a" },
};

export type GroupShareTheme = keyof typeof sharePalettes;
export type GroupShareFormat = "story" | "square";
type BankDetails = { number: string; bank: string; name: string };
export type GroupShareContributor = { name: string; amount: number };

export type GroupShareArtwork = {
  name: string;
  category: string;
  coverUrl?: string | null;
  joinLink?: string;
  bank?: BankDetails;
  contributors?: GroupShareContributor[];
} & (
  | { kind: "bank"; bank: BankDetails }
  | { kind: "poster"; format: GroupShareFormat; theme: GroupShareTheme; description?: string; raised: number; target: number }
);

const WIDTH = 540;
const INSET = 30;
const CONTENT = WIDTH - INSET * 2;
const naira = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 2 });
const nairaCompact = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatShareContributorsCaption(contributors?: GroupShareContributor[]): string | undefined {
  if (!contributors || contributors.length === 0) return undefined;
  const maxLines = 20;
  const visible = contributors.slice(0, maxLines);
  const overflow = contributors.slice(maxLines);
  const total = contributors.reduce((sum, item) => sum + item.amount, 0);
  const lines = [
    "Contributors:",
    ...visible.map((item) => `• ${item.name} - ${nairaCompact.format(item.amount)}`),
  ];
  if (overflow.length > 0) {
    const overflowTotal = overflow.reduce((sum, item) => sum + item.amount, 0);
    lines.push(
      `• +${overflow.length} more contributor${overflow.length === 1 ? "" : "s"} - ${nairaCompact.format(overflowTotal)}`
    );
  }
  lines.push(`Total: ${nairaCompact.format(total)}`);
  return lines.join("\n");
}

async function loadArtwork(url?: string | null) {
  if (!url) return null;
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.src = url;
  let timer: number | undefined;
  try {
    return await Promise.race([
      image.decode().then(() => image),
      new Promise<null>((resolve) => { timer = window.setTimeout(() => resolve(null), 8_000); }),
    ]);
  } catch { return null; }
  finally { window.clearTimeout(timer); }
}

export async function renderGroupShareImage(artwork: GroupShareArtwork) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image export is unavailable.");
  const fontsReady =
    typeof document !== "undefined" && document.fonts?.ready
      ? Promise.race([
          document.fonts.ready,
          new Promise<void>((resolve) => window.setTimeout(resolve, 800)),
        ]).catch(() => undefined)
      : Promise.resolve();
  const [cover, mark] = await Promise.all([
    loadArtwork(artwork.coverUrl),
    loadArtwork("/collectipay-mark.svg"),
    fontsReady,
  ]);
  const palette = sharePalettes[artwork.kind === "bank" ? "emerald" : artwork.theme];
  const joinAddress = artwork.joinLink?.replace(/^https?:\/\//, "");

  const font = (size: number, weight: number) => `${weight} ${size}px "Instrument Sans", "Plus Jakarta Sans", system-ui, "Segoe UI", sans-serif`;
  const trimDanglingMarks = (chars: string[]) => {
    while (
      chars.length > 0 &&
      /^[\s\uFE0E\uFE0F\u200D\u200C]$/.test(chars[chars.length - 1])
    ) {
      chars.pop();
    }
    return chars;
  };
  const truncateText = (value: string, size: number, weight: number, maxWidth: number, forceEllipsis = false) => {
    ctx.font = font(size, weight);
    if (!forceEllipsis && ctx.measureText(value).width <= maxWidth) return value;
    // Slice by grapheme clusters so multi-codepoint emojis (e.g. 👨‍👩‍👧‍👦, 🇳🇬) are never split in half.
    const chars = splitGraphemes(value);
    if (forceEllipsis && ctx.measureText(`${value.trimEnd()}…`).width <= maxWidth) {
      return `${trimDanglingMarks(chars).join("")}…`;
    }
    while (chars.length > 1 && ctx.measureText(`${trimDanglingMarks([...chars]).join("")}…`).width > maxWidth) {
      chars.pop();
    }
    const clean = trimDanglingMarks(chars).join("");
    return clean ? `${clean}…` : "…";
  };
  const lines = (value: string, size: number, weight: number, width = CONTENT) => {
    ctx.font = font(size, weight);
    const output: string[] = [];
    let line = "";
    for (const word of value.trim().split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (ctx.measureText(candidate).width <= width) {
        line = candidate;
        continue;
      }
      if (line) output.push(line);
      line = "";
      for (const character of splitGraphemes(word)) {
        if (line && ctx.measureText(line + character).width > width) {
          output.push(line);
          line = "";
        }
        line += character;
      }
    }
    if (line) output.push(line);
    return output;
  };
  const text = (value: string, x: number, y: number, size: number, weight: number, color = palette.ink) => {
    ctx.font = font(size, weight);
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  };
  const round = (x: number, y: number, width: number, height: number, radius: number, color: string) => {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
    ctx.fillStyle = color;
    ctx.fill();
  };
  const drawMark = (x: number, y: number, size: number) => {
    if (mark) ctx.drawImage(mark, x, y, size, size);
    else {
      round(x, y, size, size, size / 2, "#198250");
      text("C", x + size * .25, y + size * .73, size * .68, 800, "#fff");
    }
  };

  const isStory = artwork.kind === "poster" && artwork.format === "story";
  const contributors = (artwork.contributors || []).filter((item) => Number.isFinite(item.amount) && item.amount > 0);
  const hasContributors = contributors.length > 0;
  const maxVisibleContributors = artwork.kind === "poster" && !isStory ? 8 : 15;
  const visibleContributors = contributors.slice(0, maxVisibleContributors);
  const overflowContributors = contributors.slice(maxVisibleContributors);
  const contributorTotal = contributors.reduce((sum, item) => sum + item.amount, 0);
  const contributorRowCount = visibleContributors.length + (overflowContributors.length > 0 ? 1 : 0);
  const contributorRowHeight = 32;
  const contributorsPanelHeight = hasContributors ? 38 + contributorRowCount * contributorRowHeight + 44 : 0;

  const nameSize = artwork.kind === "bank" || isStory ? 37 : 30;
  const trimmedName = artwork.name.trim();
  const nameChars = splitGraphemes(trimmedName);
  const name = nameChars.length > 180 ? `${trimDanglingMarks(nameChars.slice(0, 179)).join("")}…` : trimmedName;
  const nameLines = lines(name, nameSize, 770);
  const lineLimit = isStory ? 3 : 2;
  const fitTitle = artwork.kind === "poster" && nameLines.length > lineLimit;
  const compactTitle = fitTitle ? lines(name, 24, 770) : nameLines;
  const title = artwork.kind === "bank" ? compactTitle : compactTitle.slice(0, lineLimit);
  const titleSize = fitTitle ? 24 : nameSize;
  const titleStep = titleSize + 6;
  const bankNameLines = artwork.kind === "bank" ? lines(artwork.bank.bank, 21, 650, CONTENT - 36) : [];
  const accountNameLines = artwork.kind === "bank" ? lines(artwork.bank.name, 21, 650, CONTENT - 36) : [];
  const descriptionLines = artwork.kind === "poster" && artwork.description && isStory
    ? lines(artwork.description, 18, 500)
    : [];

  const heroHeight = artwork.kind === "bank"
    ? 206
    : isStory
      ? hasContributors ? 268 : 466
      : hasContributors ? 156 : 176;
  const heroY = artwork.kind === "bank" ? 21 : 16;

  // Measure exact content height so dynamic contributor lists never collide with the footer.
  let estimatedY = heroY + heroHeight + 33 + title.length * titleStep + 22;
  if (artwork.kind === "bank") {
    estimatedY += 103;
    estimatedY += 39 + bankNameLines.length * 28 + 11;
    estimatedY += 39 + accountNameLines.length * 28 + 11;
    if (hasContributors) estimatedY += 4 + contributorsPanelHeight + 16;
  } else {
    if (descriptionLines.length > 0) estimatedY += Math.min(descriptionLines.length, 2) * 23 + 9;
    if (artwork.target > 0) estimatedY += 67;
    if (artwork.bank) estimatedY += 77 + (hasContributors ? 14 : 12);
    if (hasContributors) estimatedY += contributorsPanelHeight + 16;
  }
  const footerReserve = joinAddress ? 76 : 66;
  const baseHeight = artwork.kind === "bank"
    ? 554 + nameLines.length * 43 + (bankNameLines.length + accountNameLines.length) * 28
    : isStory ? 960 : 540;
  const height = Math.max(baseHeight, estimatedY + footerReserve);

  canvas.width = WIDTH * 2;
  canvas.height = height * 2;
  ctx.scale(2, 2);
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, WIDTH, height);

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(16, heroY, WIDTH - 32, heroHeight, 20);
  ctx.clip();
  const gradient = ctx.createLinearGradient(16, heroY, WIDTH - 16, heroY + heroHeight);
  gradient.addColorStop(0, "#104f42");
  gradient.addColorStop(1, "#082820");
  ctx.fillStyle = gradient;
  ctx.fillRect(16, heroY, WIDTH - 32, heroHeight);
  if (cover) {
    const scale = Math.max((WIDTH - 32) / cover.naturalWidth, heroHeight / cover.naturalHeight);
    const width = cover.naturalWidth * scale;
    const imageHeight = cover.naturalHeight * scale;
    ctx.drawImage(cover, (WIDTH - width) / 2, heroY + (heroHeight - imageHeight) / 2, width, imageHeight);
  } else {
    ctx.strokeStyle = "#c4f1d335";
    for (const radius of [69, 96, 125, 158, 193, 230]) {
      ctx.beginPath();
      ctx.arc(WIDTH * .73, heroY + heroHeight * .42, radius, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.globalAlpha = .75;
    const size = Math.min(104, heroHeight * .43);
    drawMark(WIDTH * .73 - size / 2, heroY + heroHeight * .42 - size / 2, size);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  const badgeY = heroY + heroHeight - 43;
  round(29, badgeY, 172, 30, 15, "#072b24eb");
  drawMark(35, badgeY + 4, 22);
  text("Created with CollectiPay", 62, badgeY + 20, 11.5, 700, "#ffffff");

  let y = heroY + heroHeight + 33;
  text(artwork.kind === "bank" ? "GROUP BANK ACCOUNT" : artwork.category.toUpperCase(), INSET, y, 12, 760, palette.accent);
  title.forEach((line, index) => {
    y += titleStep;
    const truncated = artwork.kind === "poster" && index === lineLimit - 1 && compactTitle.length > lineLimit
      ? truncateText(line, titleSize, 770, CONTENT, true)
      : line;
    text(truncated, INSET, y, titleSize, 770);
  });
  y += 22;

  const drawContributorsLedger = (startY: number) => {
    if (!hasContributors) return startY;
    const padX = 16;
    const panelX = INSET;
    const panelW = CONTENT;
    const panelH = contributorsPanelHeight;
    const isLight = artwork.kind === "poster" && artwork.theme === "mint";

    // Card surface + subtle crisp border
    round(panelX, startY, panelW, panelH, 16, palette.surface);
    ctx.save();
    ctx.strokeStyle = palette.line;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(panelX, startY, panelW, panelH, 16);
    ctx.stroke();
    ctx.restore();

    // Header row
    text("CONTRIBUTORS", panelX + padX, startY + 23, 10.5, 760, palette.accent);
    ctx.textAlign = "right";
    text(
      `${contributors.length} ${contributors.length === 1 ? "contributor" : "contributors"}`,
      panelX + panelW - padX,
      startY + 23,
      11,
      600,
      palette.muted
    );
    ctx.textAlign = "left";

    // Header divider
    ctx.save();
    ctx.fillStyle = palette.line;
    ctx.globalAlpha = 0.4;
    ctx.fillRect(panelX + padX, startY + 35, panelW - padX * 2, 1);
    ctx.restore();

    let rowY = startY + 38;
    visibleContributors.forEach((entry, index) => {
      const amountLabel = nairaCompact.format(entry.amount);
      ctx.font = font(13.5, 740);
      const amountWidth = ctx.measureText(amountLabel).width;

      // Subtle rank pill
      const badgeSize = 19;
      const badgeYPos = rowY + (contributorRowHeight - badgeSize) / 2;
      ctx.save();
      ctx.globalAlpha = isLight ? 0.45 : 0.32;
      round(panelX + padX, badgeYPos, badgeSize, badgeSize, 9.5, palette.line);
      ctx.restore();
      ctx.textAlign = "center";
      text(String(index + 1), panelX + padX + badgeSize / 2, rowY + 20, 10, 750, palette.accent);
      ctx.textAlign = "left";

      // Contributor name (truncated to never collide with amount)
      const nameX = panelX + padX + badgeSize + 10;
      const maxNameWidth = Math.max(80, panelW - padX * 2 - badgeSize - 10 - amountWidth - 14);
      const displayName = truncateText(entry.name, 13.5, 620, maxNameWidth);
      text(displayName, nameX, rowY + 21, 13.5, 620, palette.ink);

      // Right-aligned amount
      ctx.textAlign = "right";
      text(amountLabel, panelX + panelW - padX, rowY + 21, 13.5, 740, palette.ink);
      ctx.textAlign = "left";

      rowY += contributorRowHeight;
      if (index < contributorRowCount - 1) {
        ctx.save();
        ctx.fillStyle = palette.line;
        ctx.globalAlpha = 0.22;
        ctx.fillRect(panelX + padX, rowY, panelW - padX * 2, 1);
        ctx.restore();
      }
    });

    if (overflowContributors.length > 0) {
      const overflowTotal = overflowContributors.reduce((sum, item) => sum + item.amount, 0);
      const overflowAmount = nairaCompact.format(overflowTotal);
      ctx.font = font(13, 700);
      const overflowAmountWidth = ctx.measureText(overflowAmount).width;
      const maxOverflowLabelWidth = Math.max(80, panelW - padX * 2 - overflowAmountWidth - 14);
      const overflowLabel = truncateText(
        `+${overflowContributors.length} more contributor${overflowContributors.length === 1 ? "" : "s"}`,
        12.5,
        600,
        maxOverflowLabelWidth
      );
      text(overflowLabel, panelX + padX, rowY + 21, 12.5, 600, palette.muted);
      ctx.textAlign = "right";
      text(overflowAmount, panelX + panelW - padX, rowY + 21, 13, 700, palette.muted);
      ctx.textAlign = "left";
      rowY += contributorRowHeight;
    }

    // Bottom Total strip clipped cleanly to the rounded card corners
    const totalStripY = startY + panelH - 44;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(panelX, startY, panelW, panelH, 16);
    ctx.clip();
    ctx.fillStyle = isLight ? "#e1f2e7" : "#ffffff0d";
    ctx.fillRect(panelX, totalStripY, panelW, 44);
    ctx.fillStyle = palette.line;
    ctx.globalAlpha = 0.45;
    ctx.fillRect(panelX, totalStripY, panelW, 1);
    ctx.restore();

    text("TOTAL CONTRIBUTED", panelX + padX, totalStripY + 27, 11, 760, palette.muted);
    ctx.textAlign = "right";
    text(nairaCompact.format(contributorTotal), panelX + panelW - padX, totalStripY + 28, 16.5, 800, palette.accent);
    ctx.textAlign = "left";

    return startY + panelH;
  };

  if (artwork.kind === "bank") {
    round(INSET, y, CONTENT, 88, 16, palette.surface);
    text("ACCOUNT NUMBER", INSET + 18, y + 24, 11, 740, palette.muted);
    text(artwork.bank.number, INSET + 18, y + 64, 33, 780);
    y += 103;
    for (const [label, valueLines] of [["BANK", bankNameLines], ["ACCOUNT NAME", accountNameLines]] as const) {
      const rowHeight = 39 + valueLines.length * 28;
      round(INSET, y, CONTENT, rowHeight, 14, palette.surface);
      text(label, INSET + 18, y + 21, 11, 740, palette.muted);
      valueLines.forEach((value, index) => text(value, INSET + 18, y + 49 + index * 28, 21, 650));
      y += rowHeight + 11;
    }
    if (hasContributors) {
      y += 4;
      y = drawContributorsLedger(y);
    }
  } else {
    if (descriptionLines.length > 0) {
      descriptionLines.slice(0, 2).forEach((line, index) => {
        const displayLine = index === 1 && descriptionLines.length > 2
          ? truncateText(line, 18, 500, CONTENT, true)
          : line;
        text(displayLine, INSET, y + 23 * index, 18, 500, palette.muted);
      });
      y += Math.min(descriptionLines.length, 2) * 23 + 9;
    }
    if (artwork.target > 0) {
      const progress = Math.max(0, Math.min(1, artwork.raised / artwork.target));
      text(`${naira.format(artwork.raised)} raised`, INSET, y + 12, 20, 740);
      text(`Goal ${naira.format(artwork.target)}`, INSET, y + 35, 14, 550, palette.muted);
      round(INSET, y + 47, CONTENT, 6, 3, palette.line);
      if (progress > 0) round(INSET, y + 47, CONTENT * progress, 6, 3, palette.accent);
      y += 67;
    }
    if (artwork.bank) {
      const summary = [artwork.bank.bank, artwork.bank.name].map((value) =>
        truncateText(value, 13, 550, CONTENT - 28)
      );
      round(INSET, y, CONTENT, 77, 13, palette.surface);
      text("DIRECT BANK TRANSFER", INSET + 14, y + 17, 10, 740, palette.muted);
      text(artwork.bank.number, INSET + 14, y + 38, 20, 750);
      summary.forEach((line, index) => text(line, INSET + 14, y + 55 + index * 15, 13, 550, palette.muted));
      y += 77 + (hasContributors ? 14 : 0);
    }
    if (hasContributors) {
      y = drawContributorsLedger(y);
    }
  }

  ctx.fillStyle = palette.line;
  const footerOffset = joinAddress ? 9 : 0;
  ctx.fillRect(INSET, height - 57 - footerOffset, CONTENT, 1);
  drawMark(INSET, height - 43 - footerOffset, 28);
  text("CollectiPay", INSET + 36, height - 24 - footerOffset, 15, 750);
  ctx.textAlign = "right";
  text(COLLECTIPAY_SHARE_HOST, WIDTH - INSET, height - 24 - footerOffset, 15, 690, palette.accent);
  ctx.textAlign = "left";
  if (joinAddress) {
    ctx.font = font(11, 550);
    ctx.fillStyle = palette.muted;
    ctx.fillText(joinAddress, INSET, height - 12, CONTENT);
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Image export failed.")), "image/png");
  });
  const filename = artwork.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 64) || "group";
  return { canvas, file: new File([blob], `collectipay-${filename}-${artwork.kind === "bank" ? "bank-card" : artwork.format}.png`, { type: blob.type }) };
}
