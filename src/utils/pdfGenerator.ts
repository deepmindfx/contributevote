import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface ContributionData {
  id: string;
  amount: number;
  description: string;
  status: string;
  payment_method: string;
  reference_id: string;
  created_at: string;
}

export interface ReceiptData {
  contributorName: string;
  groupName: string;
  groupId: string;
  contributions: ContributionData[];
  totalAmount: number;
  contributionCount: number;
}

export interface GroupMemberPdfRow {
  name: string;
  totalContributed: number;
  contributionCount: number;
  method: string;
  lastContributedAt?: string | null;
  hasVotingRights?: boolean;
  anonymous?: boolean;
}

export interface GroupMembersReportData {
  groupId?: string;
  groupName: string;
  category?: string | null;
  privacy?: string | null;
  frequency?: string | null;
  targetAmount: number;
  currentAmount: number;
  bankName?: string | null;
  accountNumber?: string | null;
  members: GroupMemberPdfRow[];
}

export interface AdasheSchedulePdfRow {
  cycleNumber: number;
  recipientName: string;
  dueDate: string;
  expectedAmount: number;
  collectedAmount: number;
  paidCount: number;
  memberLimit: number;
  status: string;
  paidOutAt?: string | null;
}

export interface AdasheScheduleReportData {
  groupId?: string;
  circleName: string;
  category?: string | null;
  frequency: string;
  payoutOrderMode: string;
  circleStatus: string;
  memberLimit: number;
  contributionAmount: number;
  potAmount: number;
  gracePeriodHours: number;
  drawSeed?: string | null;
  feePercent?: number;
  feeCap?: number;
  cycles: AdasheSchedulePdfRow[];
}

const EVERGREEN = '#0b352a';
const EVERGREEN_DEEP = '#07241c';
const RING_OUTER = '#134a3c';
const RING_INNER = '#1b5e4c';
const BRAND_GREEN = '#158059';
const FOREST = '#0f6a47';
const LIME_PILL = '#dcf6b8';
const INK = '#0f241d';
const MUTED = '#526b62';
const BORDER = '#d8e6de';
const SOFT_BG = '#f6faf7';
const PALE_GREEN = '#e9f6ee';
const ZEBRA_BG = '#f4f9f6';

const MONEY_FMT = new Intl.NumberFormat('en-NG', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * jsPDF built-in Helvetica only supports WinAnsi/Latin-1 characters.
 * Normalize punctuation and strip emojis/non-Latin-1 glyphs so exported PDFs
 * never show garbled bytes (like "¦" or "â€™").
 */
function pdfSafe(raw?: string | null, fallback = ''): string {
  const value = String(raw ?? '').trim();
  if (!value) return fallback;
  const cleaned = value
    .replace(/₦/g, 'NGN ')
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022|\u00B7/g, ' | ')
    .replace(/[\u00A0\u202F\u2009]/g, ' ')
    // Remove emojis and any characters outside basic printable ASCII + Latin-1
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

function fmtNgn(amount: number): string {
  const n = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  return `NGN ${MONEY_FMT.format(n)}`;
}

function fmtAmountPlain(amount: number): string {
  const n = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  return MONEY_FMT.format(n);
}

function safeFileSlug(raw: string): string {
  const slug = pdfSafe(raw, 'Group')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return slug || 'Group';
}

function formatDate(dateString?: string | null): string {
  if (!dateString) return '-';
  const d = new Date(dateString);
  if (Number.isNaN(d.getTime())) return '-';
  return pdfSafe(
    d.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }),
    '-'
  );
}

function formatTime(dateString?: string | null): string {
  if (!dateString) return '-';
  const d = new Date(dateString);
  if (Number.isNaN(d.getTime())) return '-';
  return pdfSafe(
    d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }),
    '-'
  );
}

function formatDateTime(dateString?: string | null): string {
  if (!dateString) return '-';
  const d = new Date(dateString);
  if (Number.isNaN(d.getTime())) return '-';
  return `${formatDate(dateString)}, ${formatTime(dateString)}`;
}

function formatMethod(raw?: string | null): string {
  const cleaned = pdfSafe(raw || 'Wallet', 'Wallet').replace(/_/g, ' ');
  return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function drawText(
  doc: jsPDF,
  value: string,
  x: number,
  y: number,
  size: number,
  color: string,
  bold = false,
  align: 'left' | 'right' | 'center' = 'left'
) {
  doc.setFont('helvetica', bold ? 'bold' : 'normal');
  doc.setFontSize(size);
  doc.setTextColor(color);
  doc.text(pdfSafe(value), x, y, align !== 'left' ? { align } : undefined);
}

function drawBrandMark(doc: jsPDF, x: number, y: number, compact = false) {
  const r = compact ? 3.2 : 4.2;
  doc.saveGraphicsState();
  doc.setFillColor(BRAND_GREEN);
  doc.circle(x + r, y - 1.2, r, 'F');
  // Inner crisp white "C" ring
  doc.setDrawColor('#ffffff');
  doc.setLineWidth(compact ? 0.7 : 0.9);
  doc.circle(x + r, y - 1.2, r * 0.56, 'S');
  // Small opening notch on the right of the C
  doc.setFillColor(BRAND_GREEN);
  doc.rect(x + r + r * 0.25, y - 1.2 - r * 0.35, r * 0.65, r * 0.7, 'F');
  doc.restoreGraphicsState();

  drawText(doc, 'CollectiPay', x + r * 2 + 2.8, y, compact ? 11.5 : 15, '#ffffff', true);
}

function drawHeroRingBackdrop(
  doc: jsPDF,
  clipX: number,
  clipY: number,
  clipW: number,
  clipH: number
) {
  // Clip concentric "C" rings strictly to the emerald header box so they never bleed onto white areas
  doc.saveGraphicsState();
  doc.rect(clipX, clipY, clipW, clipH, null);
  doc.clip();
  doc.discardPath();

  const cx = clipX + clipW - 18;
  const cy = clipY + clipH * 0.5;
  doc.setFillColor(RING_OUTER);
  doc.circle(cx, cy, 32, 'F');
  doc.setFillColor(RING_INNER);
  doc.circle(cx, cy, 20.5, 'F');
  doc.setFillColor(EVERGREEN);
  doc.circle(cx, cy, 11.5, 'F');
  // Right opening notch to echo the CollectiPay "C" emblem watermark
  doc.setFillColor(RING_OUTER);
  doc.rect(cx + 2, cy - 6.5, 22, 13, 'F');

  doc.restoreGraphicsState();
}

function drawVerifiedPill(doc: jsPDF, rightX: number, topY: number, label: string) {
  const safeLabel = pdfSafe(label);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  const pillW = Math.max(30, doc.getTextWidth(safeLabel) + 11);
  const pillH = 6.8;
  const x = rightX - pillW;

  doc.setFillColor(LIME_PILL);
  doc.roundedRect(x, topY, pillW, pillH, 3.4, 3.4, 'F');
  doc.setFillColor(BRAND_GREEN);
  doc.circle(x + 4, topY + pillH / 2, 1.35, 'F');
  drawText(doc, safeLabel, x + 7.2, topY + 4.7, 7.5, EVERGREEN_DEEP, true);
}

function drawReceiptPerforation(doc: jsPDF, margin: number, pageWidth: number, y: number) {
  doc.setDrawColor('#c5dacd');
  doc.setLineWidth(0.35);
  // Dashed receipt tear line across the card width
  const startX = margin + 4;
  const endX = pageWidth - margin - 4;
  for (let x = startX; x < endX; x += 4.2) {
    doc.line(x, y, Math.min(x + 2.2, endX), y);
  }
  // Subtle ticket cutouts on both sides
  doc.setFillColor('#ffffff');
  doc.circle(margin, y, 2.4, 'F');
  doc.circle(pageWidth - margin, y, 2.4, 'F');
}

function drawContinuationHeader(doc: jsPDF, margin: number, pageWidth: number, rightLabel: string) {
  doc.setFillColor(EVERGREEN);
  doc.rect(0, 0, pageWidth, 17, 'F');
  doc.setFillColor(LIME_PILL);
  doc.rect(0, 16.2, pageWidth, 0.8, 'F');
  drawBrandMark(doc, margin, 10.6, true);
  drawText(doc, rightLabel, pageWidth - margin, 10.4, 8.5, '#c8e9d8', false, 'right');
}

function drawVerifiedFooter(doc: jsPDF, margin: number, pageWidth: number, pageHeight: number) {
  const totalPages = doc.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    const lineY = pageHeight - 16;
    doc.setDrawColor(BORDER);
    doc.setLineWidth(0.3);
    doc.line(margin, lineY, pageWidth - margin, lineY);

    // Green verification dot matching CollectiPayReceipt
    doc.setFillColor(BRAND_GREEN);
    doc.circle(margin + 1.5, pageHeight - 10.7, 1.2, 'F');
    drawText(
      doc,
      'Verified by CollectiPay  |  support@collectipay.com.ng  |  collectipay.com.ng',
      margin + 4.8,
      pageHeight - 9.7,
      7.5,
      MUTED
    );
    drawText(
      doc,
      `Page ${page} of ${totalPages}`,
      pageWidth - margin,
      pageHeight - 9.7,
      7.8,
      INK,
      true,
      'right'
    );
  }
}

export class PDFGenerator {
  /**
   * Generate a single contribution receipt — flagship CollectiPay receipt aesthetic
   */
  static generateSingleReceipt(
    contribution: ContributionData,
    contributorName: string,
    groupName: string
  ): void {
    const doc = new jsPDF({ format: 'a4', unit: 'mm', compress: true });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 16;
    const cardW = pageWidth - margin * 2;
    const safeGroup = pdfSafe(groupName, 'CollectiPay Group');
    const safeName = pdfSafe(contributorName, 'Contributor');
    const safeRef = pdfSafe(contribution.reference_id || contribution.id, 'N/A');

    doc.setProperties({
      title: `CollectiPay Receipt - ${safeGroup}`,
      author: 'CollectiPay',
    });

    // Soft outer canvas
    doc.setFillColor('#eef4f0');
    doc.rect(0, 0, pageWidth, pageHeight, 'F');

    // Outer white receipt container
    doc.setFillColor('#ffffff');
    doc.setDrawColor(BORDER);
    doc.setLineWidth(0.35);
    doc.roundedRect(margin, 14, cardW, 206, 4.5, 4.5, 'FD');

    // Deep evergreen receipt hero header
    const heroH = 62;
    doc.setFillColor(EVERGREEN);
    doc.roundedRect(margin, 14, cardW, heroH, 4.5, 4.5, 'F');
    doc.rect(margin, 14 + heroH - 6, cardW, 6, 'F');
    drawHeroRingBackdrop(doc, margin, 14, cardW, heroH);

    drawBrandMark(doc, margin + 8, 28);
    drawText(doc, 'CONTRIBUTION RECEIPT', margin + 19.2, 33, 7.5, '#b8decc', true);
    drawVerifiedPill(doc, pageWidth - margin - 8, 22, (contribution.status || 'SUCCESSFUL').toUpperCase());

    drawText(doc, 'GROUP CONTRIBUTION', margin + 8, 49, 8, '#b8decc', true);
    drawText(doc, fmtNgn(contribution.amount), margin + 8, 63, 24, '#ffffff', true);
    drawText(doc, formatDateTime(contribution.created_at) + ' WAT', margin + 8, 70, 8.5, '#c8e9d8');

    drawReceiptPerforation(doc, margin, pageWidth, 14 + heroH);

    // From -> To card matching CollectiPayReceipt
    const flowY = 14 + heroH + 8;
    const innerX = margin + 8;
    const innerW = cardW - 16;
    doc.setFillColor(SOFT_BG);
    doc.setDrawColor(BORDER);
    doc.roundedRect(innerX, flowY, innerW, 38, 3, 3, 'FD');

    drawText(doc, 'FROM CONTRIBUTOR', innerX + 6, flowY + 8, 7.5, MUTED, true);
    drawText(doc, safeName, innerX + 6, flowY + 14, 11, INK, true);

    doc.setDrawColor(BORDER);
    doc.line(innerX + 6, flowY + 19, innerX + innerW - 6, flowY + 19);

    drawText(doc, 'TO GROUP POOL', innerX + 6, flowY + 26, 7.5, MUTED, true);
    drawText(doc, safeGroup, innerX + 6, flowY + 32, 11, INK, true);

    // Detail rows
    const rows: [string, string][] = [
      ['Payment Method', formatMethod(contribution.payment_method)],
      ['Status', formatMethod(contribution.status || 'Completed')],
      ['Date & Time', formatDateTime(contribution.created_at) + ' WAT'],
      ['Reference', safeRef],
    ];
    if (contribution.description) {
      rows.push(['Narration', pdfSafe(contribution.description)]);
    }

    let rowY = flowY + 48;
    rows.forEach(([label, val], idx) => {
      if (idx > 0) {
        doc.setDrawColor('#ebf2ee');
        doc.line(innerX, rowY - 5, innerX + innerW, rowY - 5);
      }
      drawText(doc, label, innerX, rowY, 9, MUTED);
      const wrapped = doc.splitTextToSize(val, innerW * 0.6) as string[];
      wrapped.slice(0, 2).forEach((line, i) => {
        drawText(doc, line, innerX + innerW, rowY + i * 4.5, 9.5, INK, true, 'right');
      });
      rowY += 11 + (Math.min(wrapped.length, 2) - 1) * 4.5;
    });

    // Bottom seal inside receipt card
    doc.setFillColor(BRAND_GREEN);
    doc.circle(innerX + 1.5, 211.5, 1.3, 'F');
    drawText(doc, 'Verified by CollectiPay', innerX + 5, 212.5, 8.5, FOREST, true);
    drawText(doc, 'collectipay.com.ng', innerX + innerW, 212.5, 8, MUTED, false, 'right');

    const fileName = `CollectiPay_Receipt_${safeFileSlug(safeRef.slice(0, 14))}.pdf`;
    doc.save(fileName);
  }

  /**
   * Generate an individual contributor's full Contribution History PDF Report
   * Designed to match CollectiPay's flagship Payment Receipt aesthetic
   */
  static generateFullReport(data: ReceiptData): void {
    const doc = new jsPDF({ format: 'a4', unit: 'mm', compress: true });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 14;
    const contentW = pageWidth - margin * 2;

    const safeGroup = pdfSafe(data.groupName, 'CollectiPay Group');
    const safeContributor = pdfSafe(data.contributorName, 'Contributor');
    const avg = data.contributionCount > 0 ? data.totalAmount / data.contributionCount : 0;
    const nowIso = new Date().toISOString();
    const reportCode = `CP-HST-${String(data.groupId || 'GRP').slice(0, 6).toUpperCase()}`;

    doc.setProperties({
      title: `CollectiPay Contribution History - ${safeContributor}`,
      author: 'CollectiPay',
      subject: safeGroup,
    });

    // ── EVERGREEN RECEIPT HERO HEADER ─────────────────────────────────────
    const heroH = 58;
    doc.setFillColor(EVERGREEN);
    doc.rect(0, 0, pageWidth, heroH, 'F');
    drawHeroRingBackdrop(doc, 0, 0, pageWidth, heroH);
    doc.setFillColor(LIME_PILL);
    doc.rect(0, heroH - 1.4, pageWidth, 1.4, 'F');

    drawBrandMark(doc, margin, 15.5);
    drawText(doc, 'CONTRIBUTION HISTORY REPORT', margin + 11.2, 20.5, 7.5, '#b8decc', true);
    drawVerifiedPill(doc, pageWidth - margin, 9.5, 'VERIFIED STATEMENT');

    drawText(doc, 'TOTAL CONTRIBUTED BY MEMBER', margin, 32, 8, '#b8decc', true);
    drawText(doc, fmtNgn(data.totalAmount), margin, 44.5, 22, '#ffffff', true);
    drawText(
      doc,
      `${safeGroup}  |  NGN  |  WAT`,
      margin,
      52,
      9.5,
      '#d5eee0'
    );

    // ── RECEIPT IDENTITY CARD ─────────────────────────────────────────────
    const metaY = heroH + 7;
    doc.setFillColor(SOFT_BG);
    doc.setDrawColor(BORDER);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, metaY, contentW, 24, 3, 3, 'FD');

    drawText(doc, 'CONTRIBUTOR', margin + 5, metaY + 6.5, 7.5, MUTED, true);
    const nameLines = doc.splitTextToSize(safeContributor, contentW * 0.56) as string[];
    drawText(doc, nameLines[0] || safeContributor, margin + 5, metaY + 13, 12, INK, true);
    drawText(doc, `Pool: ${safeGroup}`.slice(0, 56), margin + 5, metaY + 19.5, 8.5, MUTED);

    drawText(doc, 'GENERATED', pageWidth - margin - 5, metaY + 6.5, 7.5, MUTED, true, 'right');
    drawText(doc, formatDateTime(nowIso) + ' WAT', pageWidth - margin - 5, metaY + 13, 9.5, INK, true, 'right');
    drawText(doc, `Report ID: ${reportCode}`, pageWidth - margin - 5, metaY + 19.5, 8, MUTED, false, 'right');

    // ── 3 KPI SUMMARY TILES ───────────────────────────────────────────────
    const summaryY = metaY + 29;
    const gap = 3;
    const tileW = (contentW - gap * 2) / 3;
    const metrics: [string, string, boolean][] = [
      ['TOTAL PAID', fmtNgn(data.totalAmount), true],
      ['CONTRIBUTIONS', `${data.contributionCount} ${data.contributionCount === 1 ? 'payment' : 'payments'}`, false],
      ['AVERAGE PAYMENT', fmtNgn(avg), false],
    ];

    metrics.forEach(([label, formatted, highlight], idx) => {
      const x = margin + idx * (tileW + gap);
      doc.setFillColor(highlight ? PALE_GREEN : '#ffffff');
      doc.setDrawColor(highlight ? '#b6dbc7' : BORDER);
      doc.roundedRect(x, summaryY, tileW, 20, 2.8, 2.8, 'FD');
      drawText(doc, label, x + 4.5, summaryY + 6.8, 7.5, FOREST, true);
      doc.setFont('helvetica', 'bold').setFontSize(12.5);
      const fittedSize = Math.min(12.5, ((tileW - 9) * 12.5) / Math.max(1, doc.getTextWidth(formatted)));
      drawText(doc, formatted, x + 4.5, summaryY + 15, fittedSize, INK, true);
    });

    // ── LEDGER TABLE ──────────────────────────────────────────────────────
    const tableTitleY = summaryY + 29;
    drawText(doc, 'Payment Ledger', margin, tableTitleY, 12, INK, true);
    drawText(
      doc,
      `${data.contributions.length} ${data.contributions.length === 1 ? 'record' : 'records'}`,
      pageWidth - margin,
      tableTitleY,
      8.5,
      MUTED,
      false,
      'right'
    );

    const tableData = data.contributions.map((c, idx) => {
      const ref = pdfSafe(c.reference_id || c.id, '-');
      return [
        String(idx + 1),
        `${formatDate(c.created_at)}\n${formatTime(c.created_at)}`,
        formatMethod(c.payment_method),
        formatMethod(c.status || 'Completed'),
        ref.length > 22 ? `${ref.slice(0, 22)}...` : ref,
        fmtAmountPlain(c.amount),
      ];
    });

    autoTable(doc, {
      startY: tableTitleY + 4,
      margin: { left: margin, right: margin, top: 23, bottom: 22 },
      theme: 'plain',
      showHead: 'everyPage',
      showFoot: 'lastPage',
      rowPageBreak: 'avoid',
      head: [['#', 'Date & Time', 'Method', 'Status', 'Reference', 'Amount (NGN)']],
      body: tableData.length
        ? tableData
        : [[{ content: 'No verified contributions recorded yet.', colSpan: 6 }]],
      foot: tableData.length
        ? [[
            { content: 'TOTAL CONTRIBUTED', colSpan: 5, styles: { halign: 'right', fontStyle: 'bold', textColor: EVERGREEN } },
            { content: fmtAmountPlain(data.totalAmount), styles: { halign: 'right', fontStyle: 'bold', textColor: EVERGREEN } },
          ]]
        : undefined,
      styles: {
        font: 'helvetica',
        fontSize: 8.5,
        cellPadding: { top: 3, right: 2.5, bottom: 3, left: 2.5 },
        valign: 'middle',
        overflow: 'linebreak',
        textColor: INK,
        lineColor: BORDER,
      },
      headStyles: {
        fillColor: EVERGREEN,
        textColor: '#ffffff',
        fontStyle: 'bold',
        fontSize: 8,
      },
      footStyles: {
        fillColor: PALE_GREEN,
        textColor: EVERGREEN,
        fontStyle: 'bold',
        fontSize: 9,
      },
      alternateRowStyles: { fillColor: ZEBRA_BG },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center', textColor: MUTED },
        1: { cellWidth: 34 },
        2: { cellWidth: 28 },
        3: { cellWidth: 22, halign: 'center' },
        4: { cellWidth: 'auto', fontSize: 7.5, textColor: MUTED },
        5: { cellWidth: 32, halign: 'right', fontStyle: 'bold', textColor: FOREST },
      },
      didParseCell: ({ cell, column, section }) => {
        if (section !== 'body' || column.index !== 3) return;
        cell.styles.fontStyle = 'bold';
        const val = (cell.text[0] || '').toLowerCase();
        cell.styles.textColor =
          val.includes('complet') || val.includes('success')
            ? FOREST
            : val.includes('fail')
              ? '#b42336'
              : '#9a6213';
      },
      willDrawPage: ({ pageNumber }) => {
        if (pageNumber === 1) return;
        drawContinuationHeader(doc, margin, pageWidth, `Contribution History  |  ${safeGroup}`);
      },
    });

    drawVerifiedFooter(doc, margin, pageWidth, pageHeight);

    const fileName = `CollectiPay_History_${safeFileSlug(safeContributor)}_${safeFileSlug(safeGroup)}.pdf`;
    doc.save(fileName);
  }

  /**
   * Generate a flagship Receipt-Styled Group Members & Contributions Statement PDF
   */
  static generateGroupMembersReport(data: GroupMembersReportData): void {
    const doc = new jsPDF({ format: 'a4', unit: 'mm', compress: true });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 14;
    const contentW = pageWidth - margin * 2;

    const safeGroup = pdfSafe(data.groupName, 'CollectiPay Group');
    const target = Number.isFinite(Number(data.targetAmount)) ? Number(data.targetAmount) : 0;
    const membersTotal = data.members.reduce((sum, m) => sum + Number(m.totalContributed || 0), 0);
    const raised = Number(data.currentAmount) > 0 ? Number(data.currentAmount) : membersTotal;
    const progressPct = target > 0 ? Math.min(100, Math.max(0, (raised / target) * 100)) : 0;
    const avgPerMember = data.members.length > 0 ? raised / data.members.length : 0;
    const nowIso = new Date().toISOString();
    const reportCode = `CP-GRP-${String(data.groupId || 'MEM').slice(0, 6).toUpperCase()}`;

    doc.setProperties({
      title: `CollectiPay Group Members Report - ${safeGroup}`,
      author: 'CollectiPay',
      subject: 'Official Group Contributions Statement',
    });

    // ── EVERGREEN RECEIPT HERO HEADER WITH PROGRESS BAR ───────────────────
    const heroH = 66;
    doc.setFillColor(EVERGREEN);
    doc.rect(0, 0, pageWidth, heroH, 'F');
    drawHeroRingBackdrop(doc, 0, 0, pageWidth, heroH);
    doc.setFillColor(LIME_PILL);
    doc.rect(0, heroH - 1.4, pageWidth, 1.4, 'F');

    drawBrandMark(doc, margin, 15);
    drawText(doc, 'GROUP MEMBERS STATEMENT', margin + 11.2, 20, 7.5, '#b8decc', true);
    drawVerifiedPill(doc, pageWidth - margin, 9, 'OFFICIAL LEDGER');

    drawText(doc, 'TOTAL POOL RAISED', margin, 30.5, 7.8, '#b8decc', true);
    drawText(doc, fmtNgn(raised), margin, 42.5, 22, '#ffffff', true);

    // Funding progress bar right inside the emerald header
    const barW = Math.min(115, contentW * 0.65);
    const barY = 47.5;
    doc.setFillColor('#184f40');
    doc.roundedRect(margin, barY, barW, 2.8, 1.4, 1.4, 'F');
    if (progressPct > 0) {
      doc.setFillColor(LIME_PILL);
      doc.roundedRect(margin, barY, Math.max(3, (barW * progressPct) / 100), 2.8, 1.4, 1.4, 'F');
    }
    drawText(
      doc,
      target > 0
        ? `${progressPct.toFixed(progressPct > 0 && progressPct < 1 ? 1 : 0)}% of ${fmtNgn(target)} goal`
        : `${data.members.length} verified ${data.members.length === 1 ? 'contributor' : 'contributors'}`,
      margin,
      56.5,
      8.5,
      '#d5eee0'
    );
    drawText(doc, 'NGN  |  WAT', pageWidth - margin, 56.5, 8.5, LIME_PILL, true, 'right');

    // ── POOL IDENTITY & RECEIPT META CARD ─────────────────────────────────
    const metaY = heroH + 7;
    const hasBank = Boolean(data.accountNumber);
    const metaH = hasBank ? 28 : 23;
    doc.setFillColor(SOFT_BG);
    doc.setDrawColor(BORDER);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, metaY, contentW, metaH, 3, 3, 'FD');

    drawText(doc, 'GROUP POOL', margin + 5, metaY + 6.5, 7.5, MUTED, true);
    const groupLines = doc.splitTextToSize(safeGroup, contentW * 0.56) as string[];
    drawText(doc, groupLines[0] || safeGroup, margin + 5, metaY + 12.8, 11.5, INK, true);

    const metaBits = [
      data.category ? formatMethod(data.category) : null,
      data.privacy ? `${formatMethod(data.privacy)} Pool` : null,
      data.frequency ? formatMethod(data.frequency) : null,
    ].filter(Boolean);
    drawText(doc, metaBits.join('  |  ') || 'CollectiPay Contribution Pool', margin + 5, metaY + 18.8, 8.2, MUTED);

    if (hasBank) {
      const bankLine = `Pool Account: ${pdfSafe(data.accountNumber)} (${pdfSafe(data.bankName || 'Dedicated Virtual Account')})`;
      drawText(doc, bankLine, margin + 5, metaY + 24.2, 8, FOREST, true);
    }

    drawText(doc, 'ISSUED', pageWidth - margin - 5, metaY + 6.5, 7.5, MUTED, true, 'right');
    drawText(doc, formatDateTime(nowIso) + ' WAT', pageWidth - margin - 5, metaY + 12.8, 9.2, INK, true, 'right');
    drawText(doc, `Statement ID: ${reportCode}`, pageWidth - margin - 5, metaY + 18.8, 8, MUTED, false, 'right');

    // ── 3 KPI SUMMARY TILES ───────────────────────────────────────────────
    const summaryY = metaY + metaH + 5;
    const gap = 3;
    const tileW = (contentW - gap * 2) / 3;
    const metrics: [string, string, boolean][] = [
      ['TOTAL RAISED', fmtNgn(raised), true],
      [
        'CONTRIBUTORS',
        `${data.members.length} ${data.members.length === 1 ? 'member' : 'members'}`,
        false,
      ],
      [target > 0 ? 'TARGET GOAL' : 'AVERAGE / MEMBER', fmtNgn(target > 0 ? target : avgPerMember), false],
    ];

    metrics.forEach(([label, formatted, highlight], idx) => {
      const x = margin + idx * (tileW + gap);
      doc.setFillColor(highlight ? PALE_GREEN : '#ffffff');
      doc.setDrawColor(highlight ? '#b6dbc7' : BORDER);
      doc.roundedRect(x, summaryY, tileW, 20, 2.8, 2.8, 'FD');
      drawText(doc, label, x + 4.5, summaryY + 6.8, 7.5, FOREST, true);
      doc.setFont('helvetica', 'bold').setFontSize(12.5);
      const fittedSize = Math.min(12.5, ((tileW - 9) * 12.5) / Math.max(1, doc.getTextWidth(formatted)));
      drawText(doc, formatted, x + 4.5, summaryY + 15, fittedSize, INK, true);
    });

    // ── RANKED MEMBERS TABLE ──────────────────────────────────────────────
    const tableTitleY = summaryY + 29;
    drawText(doc, 'Members Contribution Breakdown', margin, tableTitleY, 12, INK, true);
    drawText(
      doc,
      `Sorted by highest contribution  |  ${data.members.length} total`,
      pageWidth - margin,
      tableTitleY,
      8.2,
      MUTED,
      false,
      'right'
    );

    const sortedMembers = [...data.members].sort(
      (a, b) => Number(b.totalContributed || 0) - Number(a.totalContributed || 0)
    );
    const shareBase = membersTotal > 0 ? membersTotal : raised;

    const rows = sortedMembers.map((member, index) => {
      const amt = Number(member.totalContributed || 0);
      const sharePct = shareBase > 0 ? `${Math.round((amt / shareBase) * 100)}%` : '0%';
      const displayName = member.anonymous ? 'Anonymous' : pdfSafe(member.name, 'Contributor');
      const rawCount = Number(member.contributionCount ?? 0);
      const countLabel = `${Number.isFinite(rawCount) ? Math.max(0, rawCount) : 0}`;
      return [
        String(index + 1),
        displayName,
        formatMethod(member.method),
        countLabel,
        member.lastContributedAt ? `${formatDate(member.lastContributedAt)}\n${formatTime(member.lastContributedAt)}` : '-',
        sharePct,
        fmtAmountPlain(amt),
      ];
    });

    autoTable(doc, {
      startY: tableTitleY + 4,
      margin: { left: margin, right: margin, top: 23, bottom: 22 },
      theme: 'plain',
      showHead: 'everyPage',
      showFoot: 'lastPage',
      rowPageBreak: 'avoid',
      head: [['#', 'Contributor', 'Channel', 'Count', 'Last Paid (WAT)', 'Share', 'Total (NGN)']],
      body: rows.length
        ? rows
        : [[{ content: 'No member contributions recorded yet.', colSpan: 7 }]],
      foot: rows.length
        ? [[
            { content: `TOTAL (${sortedMembers.length} ${sortedMembers.length === 1 ? 'MEMBER' : 'MEMBERS'})`, colSpan: 5, styles: { halign: 'right', fontStyle: 'bold', textColor: EVERGREEN } },
            { content: '100%', styles: { halign: 'center', fontStyle: 'bold', textColor: EVERGREEN } },
            { content: fmtAmountPlain(membersTotal), styles: { halign: 'right', fontStyle: 'bold', textColor: EVERGREEN } },
          ]]
        : undefined,
      styles: {
        font: 'helvetica',
        fontSize: 8.5,
        cellPadding: { top: 3, right: 2.5, bottom: 3, left: 2.5 },
        valign: 'middle',
        overflow: 'linebreak',
        textColor: INK,
        lineColor: BORDER,
      },
      headStyles: {
        fillColor: EVERGREEN,
        textColor: '#ffffff',
        fontStyle: 'bold',
        fontSize: 8,
      },
      footStyles: {
        fillColor: PALE_GREEN,
        textColor: EVERGREEN,
        fontStyle: 'bold',
        fontSize: 9,
      },
      alternateRowStyles: { fillColor: ZEBRA_BG },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center', textColor: MUTED },
        1: { cellWidth: 'auto', fontStyle: 'bold' },
        2: { cellWidth: 26 },
        3: { cellWidth: 14, halign: 'center' },
        4: { cellWidth: 32 },
        5: { cellWidth: 15, halign: 'center', textColor: MUTED },
        6: { cellWidth: 30, halign: 'right', fontStyle: 'bold', textColor: FOREST },
      },
      willDrawPage: ({ pageNumber }) => {
        if (pageNumber === 1) return;
        drawContinuationHeader(doc, margin, pageWidth, `Group Members Statement  |  ${safeGroup}`);
      },
    });

    drawVerifiedFooter(doc, margin, pageWidth, pageHeight);

    const fileName = `CollectiPay_Members_${safeFileSlug(safeGroup)}.pdf`;
    doc.save(fileName);
  }

  /**
   * Generate a flagship Evergreen PDF Rotation Schedule & Settlement Report
   * for an Adashe (Rotational Savings) circle.
   */
  static generateAdasheScheduleReport(data: AdasheScheduleReportData): void {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 14;
    const contentW = pageWidth - margin * 2;

    const nowIso = new Date().toISOString();
    const safeName = pdfSafe(data.circleName, 'Adashe Circle');
    const reportCode = `CP-ADA-${(data.groupId || Date.now().toString()).slice(0, 8).toUpperCase()}`;
    const feePct = Math.max(0, Number(data.feePercent || 0));
    const feeCap = Math.max(0, Number(data.feeCap || 0));
    const feeTag =
      feePct > 0
        ? feeCap > 0
          ? `${Number.isInteger(feePct) ? feePct : feePct.toFixed(2)}% payout fee (max NGN ${feeCap.toLocaleString('en-NG')})`
          : `${Number.isInteger(feePct) ? feePct : feePct.toFixed(2)}% payout fee`
        : '0% payout fee';

    // ── EVERGREEN HERO BANNER ─────────────────────────────────────────────
    const heroH = 38;
    doc.setFillColor(EVERGREEN);
    doc.rect(0, 0, pageWidth, heroH, 'F');
    drawHeroRingBackdrop(doc, 0, 0, pageWidth, heroH);
    doc.setFillColor(LIME_PILL);
    doc.rect(0, heroH - 1.2, pageWidth, 1.2, 'F');

    drawBrandMark(doc, margin, 13.5, false);
    drawText(doc, 'Adashe Rotation Schedule & Ledger', margin, 23.2, 13, '#ffffff', true);
    drawText(
      doc,
      `Private rotational savings (Ajo / Esusu)  |  ${feeTag}  |  Immutable turn record`,
      margin,
      30.2,
      8.5,
      '#c8e9d8'
    );
    drawVerifiedPill(doc, pageWidth - margin, 9, formatMethod(data.circleStatus));

    // ── CIRCLE META CARD ──────────────────────────────────────────────────
    const metaY = heroH + 7;
    const hasSeed = Boolean(data.drawSeed);
    const metaH = hasSeed ? 29 : 24;
    doc.setFillColor(SOFT_BG);
    doc.setDrawColor(BORDER);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, metaY, contentW, metaH, 3, 3, 'FD');

    drawText(doc, 'ADASHE CIRCLE', margin + 5, metaY + 6.5, 7.5, MUTED, true);
    const titleLines = doc.splitTextToSize(safeName, contentW * 0.56) as string[];
    drawText(doc, titleLines[0] || safeName, margin + 5, metaY + 12.8, 11.5, INK, true);

    const metaBits = [
      data.category ? formatMethod(data.category) : null,
      'Private Circle',
      formatMethod(data.frequency),
      formatMethod(data.payoutOrderMode),
    ].filter(Boolean);
    drawText(doc, metaBits.join('  |  '), margin + 5, metaY + 18.8, 8.2, MUTED);

    if (hasSeed) {
      drawText(
        doc,
        `Fair Random Draw Seed: ${pdfSafe(data.drawSeed)}  |  Grace Period: ${data.gracePeriodHours}h`,
        margin + 5,
        metaY + 24.5,
        7.8,
        FOREST,
        true
      );
    }

    drawText(doc, 'GENERATED', pageWidth - margin - 5, metaY + 6.5, 7.5, MUTED, true, 'right');
    drawText(doc, formatDateTime(nowIso) + ' WAT', pageWidth - margin - 5, metaY + 12.8, 9.2, INK, true, 'right');
    drawText(doc, `Schedule ID: ${reportCode}`, pageWidth - margin - 5, metaY + 18.8, 8, MUTED, false, 'right');

    // ── 3 KPI SUMMARY TILES ───────────────────────────────────────────────
    const summaryY = metaY + metaH + 5;
    const gap = 3;
    const tileW = (contentW - gap * 2) / 3;
    const metrics: [string, string, boolean][] = [
      ['POT PER ROUND', fmtNgn(data.potAmount), true],
      ['EACH PERSON PAYS', fmtNgn(data.contributionAmount), false],
      ['CIRCLE SIZE', `${data.memberLimit} members (${data.memberLimit} rounds)`, false],
    ];

    metrics.forEach(([label, formatted, highlight], idx) => {
      const x = margin + idx * (tileW + gap);
      doc.setFillColor(highlight ? PALE_GREEN : '#ffffff');
      doc.setDrawColor(highlight ? '#b6dbc7' : BORDER);
      doc.roundedRect(x, summaryY, tileW, 20, 2.8, 2.8, 'FD');
      drawText(doc, label, x + 4.5, summaryY + 6.8, 7.5, FOREST, true);
      doc.setFont('helvetica', 'bold').setFontSize(12);
      const fittedSize = Math.min(12, ((tileW - 9) * 12) / Math.max(1, doc.getTextWidth(formatted)));
      drawText(doc, formatted, x + 4.5, summaryY + 15, fittedSize, INK, true);
    });

    // ── ROTATION SCHEDULE TABLE ───────────────────────────────────────────
    const tableTitleY = summaryY + 29;
    drawText(doc, 'Turn-by-Turn Payout Schedule', margin, tableTitleY, 12, INK, true);
    drawText(
      doc,
      `${data.cycles.length} scheduled rounds  |  ${feeTag}`,
      pageWidth - margin,
      tableTitleY,
      8.2,
      MUTED,
      false,
      'right'
    );

    const rows = data.cycles.map((cycle) => [
      `#${cycle.cycleNumber}`,
      pdfSafe(cycle.recipientName, 'Circle Member'),
      formatDate(cycle.dueDate),
      `${cycle.paidCount} / ${cycle.memberLimit}`,
      fmtAmountPlain(cycle.collectedAmount),
      fmtAmountPlain(cycle.expectedAmount),
      cycle.status === 'paid_out' && cycle.paidOutAt
        ? `Paid Out\n${formatDate(cycle.paidOutAt)}`
        : formatMethod(cycle.status),
    ]);

    autoTable(doc, {
      startY: tableTitleY + 4,
      margin: { left: margin, right: margin, top: 23, bottom: 22 },
      theme: 'plain',
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      head: [['Round', 'Recipient', 'Due Date', 'Paid', 'Collected (NGN)', 'Pot (NGN)', 'Status']],
      body: rows.length
        ? rows
        : [[{ content: 'Schedule will appear once all members join and turns are set.', colSpan: 7 }]],
      styles: {
        font: 'helvetica',
        fontSize: 8.5,
        cellPadding: { top: 3, right: 2.5, bottom: 3, left: 2.5 },
        valign: 'middle',
        overflow: 'linebreak',
        textColor: INK,
        lineColor: BORDER,
      },
      headStyles: {
        fillColor: EVERGREEN,
        textColor: '#ffffff',
        fontStyle: 'bold',
        fontSize: 8,
      },
      alternateRowStyles: { fillColor: ZEBRA_BG },
      columnStyles: {
        0: { cellWidth: 15, halign: 'center', fontStyle: 'bold', textColor: EVERGREEN },
        1: { cellWidth: 'auto', fontStyle: 'bold' },
        2: { cellWidth: 24 },
        3: { cellWidth: 16, halign: 'center' },
        4: { cellWidth: 28, halign: 'right' },
        5: { cellWidth: 28, halign: 'right', fontStyle: 'bold', textColor: FOREST },
        6: { cellWidth: 26, halign: 'center' },
      },
      willDrawPage: ({ pageNumber }) => {
        if (pageNumber === 1) return;
        drawContinuationHeader(doc, margin, pageWidth, `Adashe Schedule  |  ${safeName}`);
      },
    });

    drawVerifiedFooter(doc, margin, pageWidth, pageHeight);
    doc.save(`CollectiPay_Adashe_Schedule_${safeFileSlug(safeName)}.pdf`);
  }
}
