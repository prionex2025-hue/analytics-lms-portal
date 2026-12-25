const ExcelJS = require("exceljs");
const { PASS_THRESHOLD_PERCENT } = require("../utils/stats");

/**
 * Consolidated multi-test Excel export, modelled on
 * `CKCET CSE CONSOLIDATED REPORT.xlsx`.
 *
 * Layout (one four-column group per selected test):
 *   row 1  title (merged across every column)
 *   row 2  A:B "DATE / TEST NO" · one merged group header per test
 *   row 3  B "TOPIC" · one merged group sub-header per test
 *   row 4  A "S.NO" · B "NAME" · per test: [Score, Percentage, Duration, Submit reason]
 *   row 5+ one row per student, identity columns written once
 *
 * The student identity columns (S.NO, NAME) appear a single time on the left;
 * every selected test contributes its own four columns to the right of them,
 * ordered by the selection order passed in `tests`.
 */

const SHEET_NAME_LIMIT = 31;
const IDENTITY_COLUMN_COUNT = 2; // S.NO + NAME
const GROUP_SIZE = 4; // Score / Percentage / Duration / Submit reason

const TITLE_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E79" } };
const HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2E75B6" } };
const SUBHEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9E1F2" } };
const THIN_BORDER = {
  top: { style: "thin" },
  left: { style: "thin" },
  bottom: { style: "thin" },
  right: { style: "thin" },
};

const toPercentText = (value) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? `${numeric.toFixed(1)}%` : "";
};

// Durations are stored as an Excel time value (a fraction of a day) so they
// render as a duration rather than a number, matching the reference workbook's
// Duration column.
const toDurationSerialSeconds = (seconds) => {
  const numeric = Number(seconds);
  if (!Number.isFinite(numeric) || numeric <= 0) return "";
  return numeric / 86400;
};

// The reference workbook writes dates as DD/MM/YYYY.
const formatShortDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${date.getFullYear()}`;
};

// The reference workbook writes the score/percentage/duration/submit-reason of
// every column for a non-attempted student as the literal "Not Attempted".
const NOT_ATTEMPTED = "Not Attempted";

const deriveSubmitReason = (cell) => {
  const status = String(cell?.submitStatus || "").toUpperCase();
  if (status === "SUBMITTED" || status === "GRADED") return "Submitted by student successfully";
  if (status === "AUTO_SUBMITTED") return "Auto submitted due to test timeout";
  return "";
};

const buildConsolidatedRow = (student, testCodes) => {
  const cells = Array.isArray(student?.cells) ? student.cells : [];
  // Cells may be keyed by `code` (payload path) or `testId` (export path).
  const byCode = new Map(cells.map((cell) => [String(cell?.code || cell?.testId || ""), cell]));
  const row = {
    sno: student?.sno ?? null,
    name: student?.name || "Student",
  };

  testCodes.forEach((code, index) => {
    const cell = byCode.get(code);
    const prefix = `t${index}`;
    const attempted = cell && cell.status !== "absent" && cell.status !== "not_assigned";
    if (!attempted) {
      row[`${prefix}_score`] = NOT_ATTEMPTED;
      row[`${prefix}_percent`] = NOT_ATTEMPTED;
      row[`${prefix}_duration`] = NOT_ATTEMPTED;
      row[`${prefix}_reason`] = NOT_ATTEMPTED;
      return;
    }
    row[`${prefix}_score`] = Number.isFinite(Number(cell.score)) ? `${Number(cell.score)}/${Number(cell.maxMarks || 0)}` : "";
    row[`${prefix}_percent`] = toPercentText(cell.scorePercent);
    row[`${prefix}_duration`] = toDurationSerialSeconds(cell.timeTakenSeconds);
    row[`${prefix}_reason`] = deriveSubmitReason(cell);
  });

  return row;
};

/**
 * Builds a consolidated .xlsx buffer for one or more selected tests.
 *
 * @param {object} params
 * @param {string} params.titleReportLine e.g. "CKCET - CSE - THIRD YEAR TEST REPORT"
 * @param {Array}  params.tests [{ code, title, maxMarks, startedAt, topic }]
 * @param {Array}  params.students [{ name, cells: [{ code, status, score, maxMarks, scorePercent, timeTakenSeconds }] }]
 */
const buildConsolidatedResultsXlsx = async ({ titleReportLine, tests = [], students = [], notice = null }) => {
  if (!Array.isArray(tests) || tests.length === 0) {
    throw new Error("Consolidated export requires at least one selected test");
  }

  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(String(titleReportLine || "Consolidated Report").slice(0, SHEET_NAME_LIMIT) || "Report");

  // Tests may be keyed by `code` (payload path) or `id` (export path); cells
  // are matched against the same key.
  const testCodes = tests.map((test) => String(test.code || test.id));
  const totalColumns = IDENTITY_COLUMN_COUNT + tests.length * GROUP_SIZE;

  // Column widths: identity columns are narrow, each test's Score/Percentage/
  // Duration/Submit reason follow the reference workbook proportions.
  const widths = [8, 26];
  tests.forEach(() => widths.push(14, 12, 12, 34));
  widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });

  // Row 1: report title merged across the whole table.
  const titleRow = sheet.getRow(1);
  titleRow.getCell(1).value = String(titleReportLine || "").trim() || "Test Report";
  sheet.mergeCells(1, 1, 1, totalColumns);
  titleRow.height = 26;
  for (let column = 1; column <= totalColumns; column += 1) {
    const cell = titleRow.getCell(column);
    cell.fill = TITLE_FILL;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 14 };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = THIN_BORDER;
  }

  // Row 2: A:B "DATE / TEST NO" + one merged group header per test.
  const headerRow = sheet.getRow(2);
  headerRow.getCell(1).value = "DATE / TEST NO";
  sheet.mergeCells(2, 1, 2, IDENTITY_COLUMN_COUNT);
  tests.forEach((test, index) => {
    const startColumn = IDENTITY_COLUMN_COUNT + index * GROUP_SIZE + 1;
    const endColumn = startColumn + GROUP_SIZE - 1;
    const label = [formatShortDate(test.startedAt || test.startsAt), `TEST NO ${index + 1}`, test.title]
      .filter(Boolean)
      .join(" - ");
    headerRow.getCell(startColumn).value = label;
    sheet.mergeCells(2, startColumn, 2, endColumn);
    for (let column = startColumn; column <= endColumn; column += 1) {
      const cell = headerRow.getCell(column);
      cell.fill = HEADER_FILL;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = THIN_BORDER;
    }
  });
  for (let column = 1; column <= IDENTITY_COLUMN_COUNT; column += 1) {
    const cell = headerRow.getCell(column);
    cell.fill = HEADER_FILL;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = THIN_BORDER;
  }
  headerRow.height = 32;

  // Row 3: B "TOPIC" + one merged sub-header per test.
  const topicRow = sheet.getRow(3);
  topicRow.getCell(2).value = "TOPIC";
  tests.forEach((test, index) => {
    const startColumn = IDENTITY_COLUMN_COUNT + index * GROUP_SIZE + 1;
    const endColumn = startColumn + GROUP_SIZE - 1;
    topicRow.getCell(startColumn).value = test.topic || test.subject || "";
    sheet.mergeCells(3, startColumn, 3, endColumn);
    for (let column = startColumn; column <= endColumn; column += 1) {
      const cell = topicRow.getCell(column);
      cell.fill = SUBHEADER_FILL;
      cell.font = { bold: true };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = THIN_BORDER;
    }
  });
  for (let column = 1; column <= IDENTITY_COLUMN_COUNT; column += 1) {
    const cell = topicRow.getCell(column);
    cell.fill = SUBHEADER_FILL;
    cell.font = { bold: true };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = THIN_BORDER;
  }
  topicRow.height = 20;

  // Row 4: S.NO / NAME + the four column labels repeated per test group.
  const columnRow = sheet.getRow(4);
  columnRow.getCell(1).value = "S.NO";
  columnRow.getCell(2).value = "NAME";
  tests.forEach((test, index) => {
    const startColumn = IDENTITY_COLUMN_COUNT + index * GROUP_SIZE + 1;
    columnRow.getCell(startColumn).value = `Test (Max Marks:${Number(test.maxMarks || test.totalMarks || 0)})`;
    columnRow.getCell(startColumn + 1).value = "percentage";
    columnRow.getCell(startColumn + 2).value = "Duration";
    columnRow.getCell(startColumn + 3).value = "Submit reason";
    for (let column = startColumn; column <= startColumn + GROUP_SIZE - 1; column += 1) {
      const cell = columnRow.getCell(column);
      cell.fill = HEADER_FILL;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = THIN_BORDER;
    }
  });
  for (let column = 1; column <= IDENTITY_COLUMN_COUNT; column += 1) {
    const cell = columnRow.getCell(column);
    cell.fill = HEADER_FILL;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = THIN_BORDER;
  }
  columnRow.height = 30;

  // Student rows: identity columns once, then each test's four values.
  (Array.isArray(students) ? students : []).forEach((student, rowIndex) => {
    const row = buildConsolidatedRow({ ...student, sno: student?.sno ?? rowIndex + 1 }, testCodes);
    const sheetRow = sheet.getRow(5 + rowIndex);
    sheetRow.getCell(1).value = row.sno;
    sheetRow.getCell(2).value = row.name;

    tests.forEach((_, index) => {
      const startColumn = IDENTITY_COLUMN_COUNT + index * GROUP_SIZE + 1;
      const scoreValue = row[`t${index}_score`];
      const durationValue = row[`t${index}_duration`];

      const scoreCell = sheetRow.getCell(startColumn);
      scoreCell.value = scoreValue === NOT_ATTEMPTED ? NOT_ATTEMPTED : scoreValue || "";

      const percentCell = sheetRow.getCell(startColumn + 1);
      percentCell.value = row[`t${index}_percent`] || NOT_ATTEMPTED;

      const durationCell = sheetRow.getCell(startColumn + 2);
      if (durationValue === NOT_ATTEMPTED) {
        durationCell.value = NOT_ATTEMPTED;
      } else if (durationValue === "") {
        durationCell.value = "";
      } else {
        durationCell.value = durationValue;
        durationCell.numFmt = "[m]:ss";
      }

      sheetRow.getCell(startColumn + 3).value = row[`t${index}_reason`] || (scoreValue === NOT_ATTEMPTED ? NOT_ATTEMPTED : "");
    });

    for (let column = 1; column <= totalColumns; column += 1) {
      const cell = sheetRow.getCell(column);
      cell.border = THIN_BORDER;
      cell.alignment = {
        horizontal: column <= IDENTITY_COLUMN_COUNT ? "left" : "center",
        vertical: "middle",
        wrapText: column > IDENTITY_COLUMN_COUNT,
      };
    }
  });

  // Optional truncation notice row so a capped export is never silently short.
  if (notice) {
    const studentCount = Array.isArray(students) ? students.length : 0;
    const noticeRow = sheet.getRow(5 + studentCount);
    const noticeCell = noticeRow.getCell(1);
    noticeCell.value = String(notice);
    sheet.mergeCells(noticeRow.number, 1, noticeRow.number, totalColumns);
    noticeCell.font = { bold: true, color: { argb: "FFB00020" } };
    noticeCell.alignment = { horizontal: "left", vertical: "middle", wrapText: true };
    for (let column = 1; column <= totalColumns; column += 1) {
      noticeRow.getCell(column).border = THIN_BORDER;
    }
  }

  // Freeze the header block and the identity columns.
  sheet.views = [{ state: "frozen", xSplit: IDENTITY_COLUMN_COUNT, ySplit: 4 }];

  return workbook.xlsx.writeBuffer();
};

const buildConsolidatedFileName = (prefix = "consolidated-report") => {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `${prefix}-${stamp}.xlsx`;
};

// Overall result (PASS/FAIL) for a single test's percentage, used by callers
// that also want a pass marker alongside the percentage.
const resultForPercent = (percent) =>
  Number(percent) >= PASS_THRESHOLD_PERCENT ? "PASS" : "FAIL";

module.exports = {
  GROUP_SIZE,
  NOT_ATTEMPTED,
  buildConsolidatedRow,
  buildConsolidatedResultsXlsx,
  buildConsolidatedFileName,
  resultForPercent,
};
