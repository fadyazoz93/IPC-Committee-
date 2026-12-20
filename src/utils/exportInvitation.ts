import { Committee, MonthlyMinute } from '../types/minutes';
import {
  formatMeetingNumberArabic,
  formatMonthYearPlain,
  formatSlashDate,
  getDefaultExtraAgendaItems,
  getMonthNumberPlain,
  getPreviousMonthKey,
} from './months';
import {
  buildDefaultCommitteeSettings,
  resolvePageTitleTemplate,
} from './storage';
import { buildImageCandidates } from './driveImage';

interface ExportInvitationOptions {
  committee: Committee;
  minute: MonthlyMinute;
  previousMonthKey?: string | null;
  includeSubItems?: boolean;
}

const FONT_FAMILY = "'IBM Plex Sans Arabic', 'Segoe UI', Tahoma, sans-serif";
const METRIC_FONT = "'Inter', 'IBM Plex Sans Arabic', sans-serif";

function loadImageSafe(url: string): Promise<HTMLImageElement | null> {
  const candidates = buildImageCandidates(url);
  if (candidates.length === 0) return Promise.resolve(null);

  const tryOne = (src: string): Promise<HTMLImageElement | null> =>
    new Promise((resolve) => {
      const img = new Image();
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(null);
        }
      }, 2500);

      if (!src.startsWith('data:')) {
        img.crossOrigin = 'anonymous';
      }

      img.onload = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      };
      img.src = src;
    });

  return (async () => {
    for (const candidate of candidates) {
      const loaded = await tryOne(candidate);
      if (loaded) return loaded;
    }
    return null;
  })();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [''];
  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const testLine = current ? `${current} ${word}` : word;
    if (ctx.measureText(testLine).width <= maxWidth || !current) {
      current = testLine;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawContainedImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  align: 'left' | 'center' | 'right' = 'center',
) {
  const ratio = Math.min(boxW / img.naturalWidth, boxH / img.naturalHeight);
  const drawW = img.naturalWidth * ratio;
  const drawH = img.naturalHeight * ratio;
  const drawY = boxY + (boxH - drawH) / 2;
  let drawX = boxX + (boxW - drawW) / 2;
  if (align === 'left') drawX = boxX;
  if (align === 'right') drawX = boxX + boxW - drawW;
  ctx.drawImage(img, drawX, drawY, drawW, drawH);
}

interface AgendaRenderLine {
  kind: 'main' | 'sub';
  text: string;
  color: string;
}

export async function downloadStandaloneInvitationPng({
  committee,
  minute,
  previousMonthKey,
  includeSubItems = false,
}: ExportInvitationOptions): Promise<void> {
  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed with available system Arabic fonts
    }
  }

  const settings = buildDefaultCommitteeSettings(committee, minute);
  const prevKey = previousMonthKey || getPreviousMonthKey(minute.monthKey);
  const prevMonthPlain = formatMonthYearPlain(prevKey);
  const currMonthPlain = formatMonthYearPlain(minute.monthKey);
  const monthNumberPlain = getMonthNumberPlain(minute.monthKey);

  const bannerTitle = resolvePageTitleTemplate(
    settings.agendaPageTitle.trim() || `جدول أعمال ${committee.name}`,
    {
      meetingNumberPlain: monthNumberPlain,
      monthYearPlain: currMonthPlain,
    },
  );

  const meetingNumberDisplay =
    minute.invitation.meetingNumber?.trim() || formatMeetingNumberArabic(minute.monthKey);
  const dateDisplay = formatSlashDate(minute.invitation.date);
  const timeDisplay =
    minute.invitation.timeText?.trim() ||
    minute.invitation.startTime ||
    'الساعة العاشرة صباحاً';
  const locationDisplay = minute.invitation.location?.trim() || 'قاعة الاجتماعات';

  const extraItems =
    Array.isArray(minute.invitation.extraAgendaItems) &&
    minute.invitation.extraAgendaItems.length > 0
      ? minute.invitation.extraAgendaItems
      : getDefaultExtraAgendaItems(minute.monthKey);

  const headerLines = settings.headerLines
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const cleanCommitteeName = committee.name.trim();
  const showCommitteeInHeader =
    cleanCommitteeName.length > 0 &&
    !settings.headerLines.trim().includes(cleanCommitteeName);

  const [rightLogo, leftLogo, chairSigImg] = await Promise.all([
    settings.rightLogoUrl.trim() ? loadImageSafe(settings.rightLogoUrl) : Promise.resolve(null),
    settings.leftLogoUrl.trim() ? loadImageSafe(settings.leftLogoUrl) : Promise.resolve(null),
    settings.chairpersonSignatureUrl.trim()
      ? loadImageSafe(settings.chairpersonSignatureUrl)
      : Promise.resolve(null),
  ]);

  const chairpersonTitle = settings.chairpersonTitle.trim() || 'رئيس اللجنة';
  const chairpersonName =
    settings.chairpersonName.trim() || minute.invitation.chairperson || '';
  const chairpersonSigText = settings.chairpersonSignatureText.trim();

  // Base logical dimensions (rendered at 2x Retina DPR for razor-sharp text)
  const scale = 2;
  const canvasW = 900;
  const outerMargin = 28;
  const cardX = outerMargin;
  const cardW = canvasW - outerMargin * 2;
  const innerPadX = 36;
  const contentX = cardX + innerPadX;
  const contentW = cardW - innerPadX * 2;

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  // Table layout (RTL: label column on right, value column on left)
  const labelColW = 195;
  const valueColW = contentW - labelColW;
  const valuePadX = 24;
  const agendaTextMaxW = valueColW - valuePadX * 2;

  // Build wrapped agenda lines
  const agendaLines: AgendaRenderLine[] = [];

  const pushMainItem = (num: number, text: string) => {
    mctx.font = `700 18px ${FONT_FAMILY}`;
    const wrapped = wrapText(mctx, `${num}. ${text}`, agendaTextMaxW);
    wrapped.forEach((line, idx) => {
      agendaLines.push({
        kind: 'main',
        text: idx === 0 ? line : `   ${line}`,
        color: '#0F172A',
      });
    });
  };

  const pushSubItems = (items: { topic: string }[], color: string) => {
    if (!includeSubItems || items.length === 0) return;
    mctx.font = `500 15px ${FONT_FAMILY}`;
    for (const item of items) {
      const wrapped = wrapText(mctx, `• ${item.topic}`, agendaTextMaxW - 24);
      for (const line of wrapped) {
        agendaLines.push({ kind: 'sub', text: line, color });
      }
    }
  };

  pushMainItem(1, `ما تم إنجازه من اجتماع شهر ${prevMonthPlain}`);
  pushSubItems(minute.accomplishedTopics, '#047857');

  pushMainItem(2, `ما لم يتم إنجازه من اجتماع شهر ${prevMonthPlain}`);
  pushSubItems(minute.notAccomplishedTopics, '#B91C1C');

  pushMainItem(3, `موضوعات اجتماع شهر ${currMonthPlain}`);
  pushSubItems(minute.currentTopics, '#334155');

  extraItems.forEach((extra, idx) => {
    pushMainItem(idx + 4, extra);
  });

  // Measure header height
  const hasHeader = Boolean(
    headerLines.length > 0 || showCommitteeInHeader || rightLogo || leftLogo,
  );
  const headerTextBlockH =
    headerLines.length * 24 + (showCommitteeInHeader ? 26 : 0);
  const headerContentH = hasHeader
    ? Math.max(headerTextBlockH, rightLogo || leftLogo ? 74 : 0)
    : 0;
  const headerSectionH = hasHeader ? headerContentH + 22 : 0;

  // Measure banner height
  mctx.font = `700 22px ${FONT_FAMILY}`;
  const bannerLines = wrapText(mctx, bannerTitle, contentW - 44);
  const bannerH = Math.max(54, bannerLines.length * 32 + 24);

  // Measure 4 metadata rows
  const metaRows = [
    { label: 'رقم الاجتماع', value: meetingNumberDisplay, isLtr: false },
    { label: 'التاريخ', value: dateDisplay, isLtr: true },
    { label: 'الوقت', value: timeDisplay, isLtr: false },
    { label: 'المكان', value: locationDisplay, isLtr: false },
  ];

  mctx.font = `700 18px ${FONT_FAMILY}`;
  const measuredMetaRows = metaRows.map((row) => {
    const lines = wrapText(mctx, row.value, valueColW - 36);
    const height = Math.max(48, lines.length * 28 + 20);
    return { ...row, lines, height };
  });

  // Measure Topics row height
  let agendaContentH = 0;
  agendaLines.forEach((l, idx) => {
    agendaContentH += l.kind === 'main' ? 34 : 26;
    if (idx > 0 && l.kind === 'main' && agendaLines[idx - 1].kind === 'sub') {
      agendaContentH += 6;
    }
  });
  const topicsRowH = Math.max(190, agendaContentH + 44);

  // Signature block height
  const signatureSectionH = 148;

  const cardTopPad = 32;
  const cardBottomPad = 28;
  const totalCardH =
    cardTopPad +
    headerSectionH +
    (hasHeader ? 20 : 0) +
    bannerH +
    20 +
    measuredMetaRows.reduce((acc, r) => acc + r.height, 0) +
    topicsRowH +
    signatureSectionH +
    cardBottomPad;

  const canvasH = totalCardH + outerMargin * 2;

  // Create final high-DPI canvas
  const canvas = document.createElement('canvas');
  canvas.width = canvasW * scale;
  canvas.height = canvasH * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  ctx.scale(scale, scale);
  ctx.textBaseline = 'middle';

  // Soft clinical canvas background
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Main white official document frame
  ctx.save();
  drawRoundedRect(ctx, cardX, outerMargin, cardW, totalCardH, 16);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.clip();

  // Top deep teal accent bar
  ctx.fillStyle = '#0F766E';
  ctx.fillRect(cardX, outerMargin, cardW, 8);
  ctx.restore();

  // Teal frame outline
  drawRoundedRect(ctx, cardX, outerMargin, cardW, totalCardH, 16);
  ctx.strokeStyle = '#0D9488';
  ctx.lineWidth = 2;
  ctx.stroke();

  let cursorY = outerMargin + cardTopPad;

  // 1. Official Header (Logos + Organization + Centered Committee Name)
  if (hasHeader) {
    const logoBoxW = 110;
    const logoBoxH = 70;
    if (rightLogo) {
      drawContainedImage(
        ctx,
        rightLogo,
        contentX + contentW - logoBoxW,
        cursorY + (headerContentH - logoBoxH) / 2,
        logoBoxW,
        logoBoxH,
        'right',
      );
    }
    if (leftLogo) {
      drawContainedImage(
        ctx,
        leftLogo,
        contentX,
        cursorY + (headerContentH - logoBoxH) / 2,
        logoBoxW,
        logoBoxH,
        'left',
      );
    }

    const centerX = contentX + contentW / 2;
    let textY = cursorY + (headerContentH - headerTextBlockH) / 2 + 12;
    ctx.direction = 'rtl';
    ctx.textAlign = 'center';

    ctx.font = `700 16px ${FONT_FAMILY}`;
    ctx.fillStyle = '#0F172A';
    for (const line of headerLines) {
      ctx.fillText(line, centerX, textY);
      textY += 24;
    }
    if (showCommitteeInHeader) {
      ctx.font = `700 17px ${FONT_FAMILY}`;
      ctx.fillStyle = '#0F766E';
      ctx.fillText(cleanCommitteeName, centerX, textY + 2);
    }

    cursorY += headerContentH + 14;
    ctx.beginPath();
    ctx.moveTo(contentX, cursorY);
    ctx.lineTo(contentX + contentW, cursorY);
    ctx.strokeStyle = '#CCFBF1';
    ctx.lineWidth = 2;
    ctx.stroke();
    cursorY += 22;
  }

  // 2. Deep Medical Teal Banner
  drawRoundedRect(ctx, contentX, cursorY, contentW, bannerH, 10);
  ctx.fillStyle = '#0F766E';
  ctx.fill();

  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.font = `700 22px ${FONT_FAMILY}`;
  ctx.fillStyle = '#FFFFFF';
  const bannerStartY =
    cursorY + (bannerH - (bannerLines.length - 1) * 30) / 2;
  bannerLines.forEach((line, idx) => {
    ctx.fillText(line, contentX + contentW / 2, bannerStartY + idx * 30);
  });

  cursorY += bannerH + 20;

  // 3. Official 2-Column RTL Table
  const tableStartY = cursorY;
  const labelX = contentX + valueColW;
  const valueX = contentX;

  for (const row of measuredMetaRows) {
    // Label cell fill
    ctx.fillStyle = '#E6F7F5';
    ctx.fillRect(labelX, cursorY, labelColW, row.height);

    // Value cell fill
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(valueX, cursorY, valueColW, row.height);

    // Cell borders
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(labelX, cursorY, labelColW, row.height);
    ctx.strokeRect(valueX, cursorY, valueColW, row.height);

    // Label text
    ctx.direction = 'rtl';
    ctx.textAlign = 'center';
    ctx.font = `700 17px ${FONT_FAMILY}`;
    ctx.fillStyle = '#0F766E';
    ctx.fillText(row.label, labelX + labelColW / 2, cursorY + row.height / 2);

    // Value text
    ctx.direction = row.isLtr ? 'ltr' : 'rtl';
    ctx.textAlign = 'center';
    ctx.font = row.isLtr ? `700 18px ${METRIC_FONT}` : `700 18px ${FONT_FAMILY}`;
    ctx.fillStyle = '#0F172A';
    const vStartY = cursorY + (row.height - (row.lines.length - 1) * 28) / 2;
    row.lines.forEach((line, i) => {
      ctx.fillText(line, valueX + valueColW / 2, vStartY + i * 28);
    });

    cursorY += row.height;
  }

  // Topics Row
  ctx.fillStyle = '#E6F7F5';
  ctx.fillRect(labelX, cursorY, labelColW, topicsRowH);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(valueX, cursorY, valueColW, topicsRowH);

  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(labelX, cursorY, labelColW, topicsRowH);
  ctx.strokeRect(valueX, cursorY, valueColW, topicsRowH);

  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.font = `700 18px ${FONT_FAMILY}`;
  ctx.fillStyle = '#0F766E';
  ctx.fillText('الموضوعات', labelX + labelColW / 2, cursorY + topicsRowH / 2);

  // Topics list (right-aligned inside value column)
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  const textRightX = valueX + valueColW - valuePadX;
  let itemY = cursorY + 34;

  agendaLines.forEach((line, idx) => {
    if (idx > 0 && line.kind === 'main' && agendaLines[idx - 1].kind === 'sub') {
      itemY += 6;
    }
    if (line.kind === 'main') {
      ctx.font = `700 17.5px ${FONT_FAMILY}`;
      ctx.fillStyle = line.color;
      ctx.fillText(line.text, textRightX, itemY);
      itemY += 34;
    } else {
      ctx.font = `500 14.5px ${FONT_FAMILY}`;
      ctx.fillStyle = line.color;
      ctx.fillText(line.text, textRightX - 22, itemY);
      itemY += 26;
    }
  });

  // Outer crisp border around the full table
  const totalTableH = cursorY + topicsRowH - tableStartY;
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(contentX, tableStartY, contentW, totalTableH);

  cursorY += topicsRowH;

  // 4. Chairperson Signature Block (bottom-left in RTL, matching official Page 1)
  const sigBoxW = 240;
  const sigCenterX = contentX + sigBoxW / 2 + 16;
  const sigTopY = cursorY + 36;

  // Subtle top divider line above chairperson title
  ctx.beginPath();
  ctx.moveTo(sigCenterX - 95, sigTopY);
  ctx.lineTo(sigCenterX + 95, sigTopY);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.font = `700 19px ${FONT_FAMILY}`;
  ctx.fillStyle = '#0F766E';
  ctx.fillText(chairpersonTitle, sigCenterX, sigTopY + 26);

  if (chairSigImg) {
    drawContainedImage(ctx, chairSigImg, sigCenterX - 85, sigTopY + 42, 170, 48, 'center');
  } else if (chairpersonSigText) {
    ctx.font = `italic 600 16px ${FONT_FAMILY}`;
    ctx.fillStyle = '#1E293B';
    ctx.fillText(chairpersonSigText, sigCenterX, sigTopY + 66);
  } else {
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(sigCenterX - 72, sigTopY + 76);
    ctx.lineTo(sigCenterX + 72, sigTopY + 76);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  if (chairpersonName) {
    ctx.font = `600 15px ${FONT_FAMILY}`;
    ctx.fillStyle = '#334155';
    ctx.fillText(chairpersonName, sigCenterX, sigTopY + 104);
  }

  // Trigger clean PNG download
  const safeCommName = cleanCommitteeName
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '_');
  const filename = `دعوة_${safeCommName || 'اللجنة'}_${minute.monthKey}.png`;

  await new Promise<void>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to generate PNG blob'));
          return;
        }
        const blobUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
        resolve();
      },
      'image/png',
      1,
    );
  });
}
