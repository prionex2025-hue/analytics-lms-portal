/**
 * CSV serialisation for report exports.
 *
 * Zero-dependency and RFC 4180 compliant. Also guards against CSV injection:
 * a value beginning with =, +, -, @, tab or CR is prefixed with a single quote
 * so spreadsheet software treats it as text rather than executing it as a
 * formula when the file is opened.
 */

const FORMULA_PREFIXES = ["=", "+", "-", "@", "\t", "\r"];
// A leading "-" is only a formula lead-in when what follows is NOT a plain
// number, so negative metrics (e.g. discrimination "-0.0540", "-5", "-1.5e-4")
// survive as numbers instead of being quoted into text.
const NEGATIVE_NUMBER = /^-\d+(\.\d+)?([eE][+-]?\d+)?$/;

const escapeCell = (value) => {
  if (value == null) return "";

  let text = value instanceof Date ? value.toISOString() : String(value);

  const isFormula = FORMULA_PREFIXES.some((prefix) => {
    if (!text.startsWith(prefix)) return false;
    return !(prefix === "-" && NEGATIVE_NUMBER.test(text));
  });
  if (isFormula) {
    text = `'${text}`;
  }

  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
};

/**
 * @param columns [{ key, label, format? }]
 * @param rows    array of plain objects
 */
const toCsv = (columns = [], rows = []) => {
  if (!columns.length) return "";

  const header = columns.map((column) => escapeCell(column.label ?? column.key)).join(",");
  const body = rows.map((row) =>
    columns
      .map((column) => {
        const raw = column.format ? column.format(row[column.key], row) : row[column.key];
        return escapeCell(raw);
      })
      .join(",")
  );

  // Leading BOM so Excel opens UTF-8 accented names correctly.
  return `﻿${[header, ...body].join("\r\n")}\r\n`;
};

const buildFileName = (prefix) => {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `${prefix}-${stamp}.csv`;
};

module.exports = {
  toCsv,
  escapeCell,
  buildFileName,
};
