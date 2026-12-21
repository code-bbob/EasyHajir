/**
 * Exports built from the attendance register endpoint:
 *  - buildAttendanceReportPdf: per-employee monthly report (planned vs actual,
 *    OT, late/early, remark), one employee per page, grouped by department.
 *  - buildStatisticXlsx / buildStatisticPdf: employees x days grid with
 *    colour-coded cells (see GRID_STYLE), used by the Detailed Monthly page.
 */
import jsPDF from 'jspdf';
import autoTable, { type CellDef, type RowInput } from 'jspdf-autotable';
import type { AttendanceRegister, RegisterDay, RegisterEmployee } from '@/lib/api-client';

type DateFormat = 'ad' | 'bs';
type RGB = [number, number, number];

/**
 * Day codes shared by the Detailed Monthly screen grid and its exports, so the
 * on-screen colours and the downloaded files always match.
 */
export type GridCode = 'P' | 'L' | 'E' | 'P*' | 'A' | 'Lv' | '½' | 'H';

export const GRID_STYLE: Record<GridCode, { fill: RGB; text: RGB; label: string }> = {
  P: { fill: [34, 160, 84], text: [255, 255, 255], label: 'Present' },
  L: { fill: [200, 235, 190], text: [20, 83, 45], label: 'Late' },
  E: { fill: [134, 205, 130], text: [20, 83, 45], label: 'Left early' },
  'P*': { fill: [59, 130, 246], text: [255, 255, 255], label: 'Worked on off day' },
  A: { fill: [245, 130, 32], text: [255, 255, 255], label: 'Absent' },
  Lv: { fill: [190, 190, 190], text: [30, 41, 59], label: 'Leave' },
  '½': { fill: [226, 232, 240], text: [30, 41, 59], label: 'Half leave' },
  H: { fill: [221, 214, 254], text: [76, 29, 149], label: 'Holiday / weekend' },
};

/** Map a register day to its grid code ('' for days still in the future). */
export function registerDayCode(day: RegisterDay): GridCode | '' {
  switch (day.status) {
    case 'P':
      if (!day.is_working_day) return 'P*';
      if (day.late_in_minutes > 0) return 'L';
      if (day.early_out_minutes > 0) return 'E';
      return 'P';
    case 'A':
      return 'A';
    case 'W':
    case 'H':
      return 'H';
    case 'L':
      return 'Lv';
    case 'HL':
      return '½';
    default:
      return '';
  }
}

const GRID_HEAD: RGB = [226, 232, 240];
const LINE: RGB = [148, 163, 184];

export function fmtMinutes(minutes: number | null | undefined, blankZero = false): string {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if (blankZero && m === 0) return '';
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function dayDate(day: { date_ad: string; date_bs: string | null }, dateFormat: DateFormat) {
  return ((dateFormat === 'bs' ? day.date_bs : null) || day.date_ad).replace(/-/g, '/');
}

export function dayOfMonth(day: { date_ad: string; date_bs: string | null }, dateFormat: DateFormat) {
  const value = (dateFormat === 'bs' ? day.date_bs : null) || day.date_ad;
  return value.slice(-2);
}

/** Cell text for the statistic grid: the code, or the holiday name on holidays. */
export function gridLabel(day: RegisterDay): string {
  const code = registerDayCode(day);
  if (code === 'H') return day.holiday ? day.holiday.slice(0, 10) : 'H';
  return code;
}

export function periodLabel(data: AttendanceRegister, dateFormat: DateFormat) {
  const start = (dateFormat === 'bs' ? data.start_date_bs : null) || data.start_date;
  const end = (dateFormat === 'bs' ? data.end_date_bs : null) || data.end_date;
  return `${start.replace(/-/g, '/')} – ${end.replace(/-/g, '/')}${dateFormat === 'bs' ? ' (BS)' : ''}`;
}

const printTime = () =>
  new Date().toLocaleString('en-US', {
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
  });

function drawReportHeader(doc: jsPDF, title: string, enterprise: string, period: string, printedAt: string) {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setTextColor(0, 0, 0);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(enterprise, pageWidth / 2, 12, { align: 'center' });
  doc.setFontSize(9.5);
  doc.text(`${title} · ${period}`, pageWidth / 2, 17.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text(`Print Time : ${printedAt}`, pageWidth - 8, 17.5, { align: 'right' });
}

function drawFooter(doc: jsPDF, pageNumber: number) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(60, 60, 60);
  doc.text(`Page - ${pageNumber}`, pageWidth / 2, pageHeight - 7, { align: 'center' });
  doc.setTextColor(148, 163, 184);
  doc.text('EasyHajir', 8, pageHeight - 7);
}

/* ------------------------------------------------------------------ */
/* Per-employee monthly attendance report (PDF, portrait)              */
/* ------------------------------------------------------------------ */

export function buildAttendanceReportPdf(data: AttendanceRegister, dateFormat: DateFormat, filename: string) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const enterprise = data.enterprise.name;
  const period = periodLabel(data, dateFormat);
  const printedAt = printTime();
  const COLS = 16;

  const head: RowInput[] = [
    [
      { content: 'Date', rowSpan: 2 },
      { content: 'Day', rowSpan: 2 },
      { content: 'Planned Time', colSpan: 3 },
      { content: 'Actual Time', colSpan: 5 },
      { content: 'OT', rowSpan: 2 },
      { content: 'Late', colSpan: 2 },
      { content: 'Early', colSpan: 2 },
      { content: 'Remark', rowSpan: 2 },
    ],
    ['In', 'Out', 'Work', 'In', 'Out', 'Break Out', 'Break In', 'Actual', 'In', 'Out', 'In', 'Out'],
  ];

  const weekdayFor = new Map(data.days.map((d) => [d.date_ad, d.weekday]));
  let pageCounter = 0;

  data.employees.forEach((row: RegisterEmployee, index: number) => {
    if (index > 0) doc.addPage();

    const label = (content: string): CellDef => ({ content, styles: { fontStyle: 'bold', halign: 'left' } });
    const banner = (content: string): CellDef => ({ content, colSpan: COLS - 1, styles: { fontStyle: 'bold' } });

    const body: RowInput[] = [
      [label('Department'), banner(row.employee.department || '—')],
      [label('Employee'), banner(`${row.employee.employee_code ? `${row.employee.employee_code} - ` : ''}${row.employee.name}`)],
      ...row.days.map((day) => [
        dayDate(day, dateFormat),
        weekdayFor.get(day.date_ad) || '',
        day.planned_in || '',
        day.planned_out || '',
        fmtMinutes(day.planned_minutes),
        day.check_in || '',
        day.check_out || '',
        day.break_out || '',
        day.break_in || '',
        fmtMinutes(day.worked_minutes),
        fmtMinutes(day.ot_minutes, true),
        fmtMinutes(day.late_in_minutes, true),
        fmtMinutes(day.late_out_minutes, true),
        fmtMinutes(day.early_in_minutes, true),
        fmtMinutes(day.early_out_minutes, true),
        day.remark,
      ]),
    ];

    const t = row.totals;
    const foot: RowInput[] = [
      [
        { content: 'Total', colSpan: 4, styles: { halign: 'left' } },
        fmtMinutes(t.planned_minutes),
        { content: '', colSpan: 4 },
        fmtMinutes(t.worked_minutes),
        fmtMinutes(t.ot_minutes, true),
        fmtMinutes(t.late_in_minutes, true),
        '',
        '',
        fmtMinutes(t.early_out_minutes, true),
        { content: `P ${t.present} · A ${t.absent} · L ${t.leave}`, styles: { fontSize: 6 } },
      ],
    ];

    autoTable(doc, {
      head,
      body,
      foot,
      showFoot: 'lastPage',
      startY: 22,
      margin: { left: 8, right: 8, top: 22, bottom: 14 },
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 6.6,
        cellPadding: { top: 0.9, bottom: 0.9, left: 0.8, right: 0.8 },
        halign: 'center',
        valign: 'middle',
        lineColor: LINE,
        lineWidth: 0.15,
        textColor: [0, 0, 0],
      },
      headStyles: { fillColor: GRID_HEAD, textColor: [0, 0, 0], fontStyle: 'bold', fontSize: 6.8 },
      footStyles: { fillColor: GRID_HEAD, textColor: [0, 0, 0], fontStyle: 'bold' },
      // 194mm usable: date 16 + day 8 + 13 time columns x 9.6 + remark 45.2
      columnStyles: {
        0: { cellWidth: 16 },
        1: { cellWidth: 8 },
        ...Object.fromEntries(Array.from({ length: 13 }, (_, i) => [i + 2, { cellWidth: 9.6 }])),
        15: { cellWidth: 45.2, halign: 'left' },
      },
      didParseCell: (hook) => {
        if (hook.section !== 'body' || hook.row.index < 2) {
          if (hook.section === 'body') hook.cell.styles.fillColor = [241, 245, 249];
          return;
        }
        const day = row.days[hook.row.index - 2];
        if (!day) return;
        if (day.status === 'W' || day.status === 'H') hook.cell.styles.fillColor = [243, 244, 246];
        if (hook.column.index === 15) {
          if (day.status === 'A') hook.cell.styles.textColor = [194, 65, 12];
          else if (day.status === 'P') hook.cell.styles.textColor = [21, 128, 61];
          else hook.cell.styles.textColor = [71, 85, 105];
        }
      },
      didDrawPage: () => {
        pageCounter += 1;
        drawReportHeader(doc, 'Monthly Attendance Report', enterprise, period, printedAt);
        drawFooter(doc, pageCounter);
      },
    });
  });

  if (data.employees.length === 0) {
    drawReportHeader(doc, 'Monthly Attendance Report', enterprise, period, printedAt);
    doc.setFontSize(10);
    doc.text('No employees match the selected filters.', 105, 40, { align: 'center' });
  }

  doc.save(filename);
}

/* ------------------------------------------------------------------ */
/* Monthly statistic grid (PDF, landscape)                             */
/* ------------------------------------------------------------------ */

export function buildStatisticPdf(data: AttendanceRegister, dateFormat: DateFormat, filename: string) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const enterprise = data.enterprise.name;
  const period = periodLabel(data, dateFormat);
  const printedAt = printTime();
  const dayCount = data.days.length;

  const codeW = 10;
  const nameW = 34;
  const totalW = 8;
  const totalsCols = ['Pres', 'Abs', 'Late', 'Leave', 'Hours'];
  const available = pageWidth - 16 - codeW - nameW - totalW * totalsCols.length;
  const dayW = available / Math.max(dayCount, 1);

  const head: RowInput[] = [
    [
      { content: 'Code', rowSpan: 2 },
      { content: 'Name', rowSpan: 2 },
      ...data.days.map((d) => d.weekday),
      ...totalsCols.map((c) => ({ content: c, rowSpan: 2 })),
    ],
    data.days.map((d) => dayOfMonth(d, dateFormat)),
  ];

  const body: RowInput[] = [];
  const rowRefs: Array<RegisterEmployee | null> = [];
  let currentDept: string | null | undefined;
  for (const emp of data.employees) {
    if (emp.employee.department !== currentDept) {
      currentDept = emp.employee.department;
      body.push([
        {
          content: currentDept || 'No department',
          colSpan: 2 + dayCount + totalsCols.length,
          styles: { halign: 'left', fontStyle: 'bold', fillColor: [241, 245, 249] },
        },
      ]);
      rowRefs.push(null);
    }
    body.push([
      emp.employee.employee_code || '',
      emp.employee.name,
      ...emp.days.map(gridLabel),
      String(emp.totals.present),
      String(emp.totals.absent),
      String(emp.totals.late_count),
      String(emp.totals.leave),
      (emp.totals.worked_minutes / 60).toFixed(1),
    ]);
    rowRefs.push(emp);
  }

  autoTable(doc, {
    head,
    body,
    startY: 22,
    margin: { left: 8, right: 8, top: 22, bottom: 14 },
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 5.6,
      cellPadding: 0.7,
      halign: 'center',
      valign: 'middle',
      lineColor: LINE,
      lineWidth: 0.15,
      textColor: [0, 0, 0],
      overflow: 'linebreak',
    },
    headStyles: { fillColor: GRID_HEAD, textColor: [0, 0, 0], fontStyle: 'bold', fontSize: 5.8 },
    columnStyles: {
      0: { cellWidth: codeW },
      1: { cellWidth: nameW, halign: 'left' },
      ...Object.fromEntries(data.days.map((_, i) => [i + 2, { cellWidth: dayW }])),
      ...Object.fromEntries(totalsCols.map((_, i) => [i + 2 + dayCount, { cellWidth: totalW, fontStyle: 'bold' }])),
    },
    didParseCell: (hook) => {
      if (hook.section !== 'body') return;
      const emp = rowRefs[hook.row.index];
      const dayIndex = hook.column.index - 2;
      if (!emp || dayIndex < 0 || dayIndex >= dayCount) return;
      const code = registerDayCode(emp.days[dayIndex]);
      if (!code) return;
      const style = GRID_STYLE[code];
      hook.cell.styles.fillColor = style.fill;
      hook.cell.styles.textColor = style.text;
      if (code === 'H' && emp.days[dayIndex].holiday) hook.cell.styles.fontSize = 4.4;
    },
    didDrawPage: (hook) => {
      drawReportHeader(doc, 'Monthly Attendance Statistic', enterprise, period, printedAt);
      drawFooter(doc, hook.pageNumber);
    },
  });

  // Legend under the table
  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 30;
  if (finalY < doc.internal.pageSize.getHeight() - 20) {
    let x = 8;
    doc.setFontSize(6.5);
    for (const [code, style] of Object.entries(GRID_STYLE)) {
      doc.setFillColor(...style.fill);
      doc.setDrawColor(...LINE);
      doc.rect(x, finalY + 4, 4, 3, 'FD');
      doc.setTextColor(0, 0, 0);
      doc.text(`${code} ${style.label}`, x + 5, finalY + 6.4);
      x += 30;
    }
  }

  doc.save(filename);
}

/* ------------------------------------------------------------------ */
/* Monthly statistic grid (Excel)                                      */
/* ------------------------------------------------------------------ */

const argb = (rgb: RGB) => `FF${rgb.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;

export async function buildStatisticXlsx(data: AttendanceRegister, dateFormat: DateFormat, filename: string) {
  const ExcelJS = (await import('exceljs')).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'EasyHajir';
  const sheet = workbook.addWorksheet('Monthly Statistic', {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    views: [{ state: 'frozen', xSplit: 3, ySplit: 5 }],
  });

  const dayCount = data.days.length;
  const totalsCols = ['Present', 'Absent', 'Leave', 'Holiday', 'Hours', 'OT Hours', 'Late (days)'];
  const lastCol = 3 + dayCount + totalsCols.length;
  const thin = { style: 'thin' as const, color: { argb: 'FF94A3B8' } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };

  sheet.mergeCells(1, 1, 1, lastCol);
  sheet.getCell(1, 1).value = data.enterprise.name;
  sheet.getCell(1, 1).font = { name: 'Arial', bold: true, size: 14 };
  sheet.getCell(1, 1).alignment = { horizontal: 'center' };
  sheet.mergeCells(2, 1, 2, lastCol);
  sheet.getCell(2, 1).value = `Monthly Attendance Statistic Report · ${periodLabel(data, dateFormat)}`;
  sheet.getCell(2, 1).font = { name: 'Arial', bold: true, size: 11 };
  sheet.getCell(2, 1).alignment = { horizontal: 'center' };
  sheet.mergeCells(3, 1, 3, lastCol);
  sheet.getCell(3, 1).value = `Print time: ${printTime()}`;
  sheet.getCell(3, 1).font = { name: 'Arial', size: 8, color: { argb: 'FF64748B' } };
  sheet.getCell(3, 1).alignment = { horizontal: 'right' };

  // Two header rows: weekday / day-of-month
  const h1 = sheet.getRow(4);
  const h2 = sheet.getRow(5);
  h1.values = ['Code', 'Name', 'Department', ...data.days.map((d) => d.weekday), ...totalsCols];
  h2.values = ['', '', '', ...data.days.map((d) => dayOfMonth(d, dateFormat)), ...totalsCols.map(() => '')];
  for (const col of [1, 2, 3, ...totalsCols.map((_, i) => 4 + dayCount + i)]) {
    sheet.mergeCells(4, col, 5, col);
  }
  for (const row of [h1, h2]) {
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { name: 'Arial', bold: true, size: 9 };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(GRID_HEAD) } };
      cell.border = border;
    });
  }

  let r = 6;
  for (const emp of data.employees) {
    const row = sheet.getRow(r);
    const t = emp.totals;
    row.values = [
      emp.employee.employee_code || '',
      emp.employee.name,
      emp.employee.department || '',
      ...emp.days.map(gridLabel),
      t.present,
      t.absent,
      t.leave,
      t.holiday + t.weekend,
      Number((t.worked_minutes / 60).toFixed(2)),
      Number((t.ot_minutes / 60).toFixed(2)),
      t.late_count,
    ];
    row.height = 18;
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      cell.border = border;
      cell.font = { name: 'Arial', size: 9 };
      cell.alignment = { horizontal: colNumber <= 3 ? 'left' : 'center', vertical: 'middle', wrapText: true };
      const day = emp.days[colNumber - 4];
      const code = colNumber > 3 && colNumber <= 3 + dayCount && day ? registerDayCode(day) : '';
      if (code) {
        const style = GRID_STYLE[code];
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(style.fill) } };
        cell.font = { name: 'Arial', size: code === 'H' && day.holiday ? 7 : 9, color: { argb: argb(style.text) } };
        if (day.remark) cell.note = day.remark;
      }
      if (colNumber > 3 + dayCount) cell.font = { name: 'Arial', size: 9, bold: true };
    });
    r += 1;
  }

  // Legend
  r += 1;
  sheet.getCell(r, 2).value = 'Legend';
  sheet.getCell(r, 2).font = { name: 'Arial', bold: true, size: 9 };
  Object.entries(GRID_STYLE).forEach(([code, style], i) => {
    const cell = sheet.getCell(r + 1 + i, 2);
    cell.value = `${code} – ${style.label}`;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(style.fill) } };
    cell.font = { name: 'Arial', size: 9, color: { argb: argb(style.text) } };
    cell.border = border;
  });

  sheet.getColumn(1).width = 8;
  sheet.getColumn(2).width = 24;
  sheet.getColumn(3).width = 16;
  for (let i = 0; i < dayCount; i += 1) sheet.getColumn(4 + i).width = 6;
  for (let i = 0; i < totalsCols.length; i += 1) sheet.getColumn(4 + dayCount + i).width = 9;

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
