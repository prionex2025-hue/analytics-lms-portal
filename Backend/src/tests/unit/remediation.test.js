const { reportEnd, boundedRows, isScored, MAX_BYTES } = require("../../services/report-limits");
const { encodeReport } = require("../../services/report-payload-store.service");
const { finishFailure, retryOrFail } = require("../../services/report-queue-failure.service");
const { recordExamViolation } = require("../../services/exam-violation.service");

it("keeps UTC date-only filters inclusive and honors explicit instants", () => {
  expect(reportEnd("2026-12-25").toISOString()).toBe("2026-12-25T23:59:59.999Z");
  expect(reportEnd("2026-12-25T00:00:00+05:30").toISOString()).toBe("2026-12-24T18:30:00.000Z");
  expect([null, undefined, "", " ", NaN, 0, "0", -1].map(isScored)).toEqual([false,false,false,false,false,true,true,true]);
});

it("limits reads before hydration and rejects oversized exports", async () => {
  const model = { findMany: jest.fn().mockResolvedValue([1,2,3]) };
  await expect(boundedRows(model, {}, 2)).rejects.toMatchObject({ statusCode: 413 });
  expect(model.findMany).toHaveBeenCalledWith({ take: 3 });
  const encode = async (data) => {
    const chunks = [];
    for await (const chunk of encodeReport(data)) chunks.push(chunk);
    return chunks.join("");
  };
  const data = { rows: [{ date: new Date(), more: [0, false, undefined], absent: undefined }], text: "é".repeat(40000) };
  expect(await encode(data)).toEqual(JSON.stringify(data));
  await expect(encode(["é".repeat(MAX_BYTES/2)])).rejects.toMatchObject({ statusCode: 413 });
});

it("requeues temporary report errors, terminates bad requests and guards completed rows", async () => {
  const model = { updateMany: jest.fn(), update: jest.fn() };
  const outage = new Error("outage");
  await expect(retryOrFail(model, "job", outage)).rejects.toBe(outage);
  expect(model.updateMany).toHaveBeenCalledWith({ where: { id: "job", status: "PROCESSING" }, data: { status: "QUEUED" } });
  await expect(retryOrFail(model, "job", { statusCode: 413 })).rejects.toMatchObject({ name: "UnrecoverableError" });
  expect(model.updateMany).toHaveBeenCalledTimes(1);
  await finishFailure(model, "job");
  expect(model.update.mock.calls[0][0].where.status.in).toEqual(["QUEUED", "PROCESSING"]);
});

it("sums legacy occurrences and counts retried violation IDs once", async () => {
  const rows = [{ count: 3 }, {}];
  const db = { violation: {
    findFirst: async ({ where }) => rows.find(r => r.eventId === where.eventId),
    create: async ({ data }) => { rows.push(data); return data; },
    findMany: async () => rows,
  } };
  const send = eventId => recordExamViolation({ db, submission: { id: "attempt" }, type: "blur", metadata: { eventId } });
  expect((await send("a")).violationCount).toBe(5);
  expect((await send("a")).violationCount).toBe(5);
  expect((await send("b")).violationCount).toBe(6);
});
