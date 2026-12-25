const { ApiError } = require("../utils/http");

const MAX_BYTES = 16 * 1024 * 1024;

const reportEnd = (value) => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return undefined;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) date.setUTCHours(23, 59, 59, 999);
  return date;
};

const boundedRows = async (model, options, maximum = 10000) => {
  const rows = await model.findMany({ ...options, take: maximum + 1 });
  if (rows.length > maximum) throw new ApiError(413, "Narrow the report filters", null, "REPORT_TOO_LARGE");
  return rows;
};

const group = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    const id = String(row[key]);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return groups;
};

const unique = (rows, key) => [...new Set(rows.map((row) => row[key]).filter(Boolean))];

// Hydrate the shared institutional report in batches. The generic include
// resolver would fetch the same test and its entire question set for each row.
const reportSubmissions = async (db, { where, include }) => {
  const rows = await boundedRows(db.submission, { where, orderBy: { id: "asc" } });
  if (!rows.length) return rows;
  const missingUsers = rows.filter((row) => !row.user);
  const missingTests = rows.filter((row) => !row.test);
  const users = missingUsers.length ? await boundedRows(db.student, {
    where: { id: { in: unique(missingUsers, "userId") } },
    select: { ...include.user.select, batch: false, batchId: true },
  }) : [];
  const batches = include.user.select.batch && unique(users, "batchId").length ? await boundedRows(db.batch, {
    where: { id: { in: unique(users, "batchId") } },
    select: { id: true, ...include.user.select.batch.select },
  }) : [];
  const byBatch = new Map(batches.map((row) => [String(row.id), row]));
  const byUser = new Map(users.map((row) => [String(row.id), { ...row, batch: byBatch.get(String(row.batchId)) }]));
  for (const row of missingUsers) row.user = byUser.get(String(row.userId));
  if (!include.test) return rows;

  const tests = missingTests.length ? await boundedRows(db.test, {
    where: { id: { in: unique(missingTests, "testId") } }, select: include.test.select,
  }, 500) : [];
  const byTest = new Map(tests.map((row) => [String(row.id), row]));
  for (const row of missingTests) row.test = byTest.get(String(row.testId));

  let remaining = 150000;
  for (let offset = 0; offset < rows.length; offset += 250) {
    const part = rows.slice(offset, offset + 250);
    const ids = unique(part.filter((row) => !Array.isArray(row.answers)), "id");
    if (!ids.length) continue;
    const filter = { submissionId: { in: ids } };
    const answers = await boundedRows(db.answer, { where: filter, select: {
      submissionId: true, questionId: true, selectedOption: true, selectedOptions: true, selectedBoolean: true,
      selectedText: true, answerBoolean: true, answerText: true, isCorrect: true, timeSpentSeconds: true,
    } }, remaining);
    remaining -= answers.length;
    const violations = await boundedRows(db.violation, { where: filter, select: {
      submissionId: true, type: true, count: true,
    } });
    const answerGroups = group(answers, "submissionId");
    const violationGroups = group(violations, "submissionId");
    for (const row of part) {
      row.answers ??= answerGroups.get(String(row.id)) || [];
      row.violations ??= violationGroups.get(String(row.id)) || [];
    }
  }
  return rows;
};

const isScored = (value) => value != null && String(value).trim() !== "" && Number.isFinite(Number(value));

module.exports = { reportSubmissions, MAX_BYTES, reportEnd, boundedRows, isScored };
