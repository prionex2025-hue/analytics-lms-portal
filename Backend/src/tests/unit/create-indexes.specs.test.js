const fs = require("fs");
const path = require("path");

const scriptPath = path.join(__dirname, "../../../scripts/mongo/create-indexes.js");
const attemptSchemaPath = path.join(__dirname, "../../models/attempt.schema.js");
const agreementSchemaPath = path.join(__dirname, "../../models/validation/test-instruction-agreement.schema.js");

const source = fs.readFileSync(scriptPath, "utf8");
const attemptSchema = fs.readFileSync(attemptSchemaPath, "utf8");
const agreementSchema = fs.readFileSync(agreementSchemaPath, "utf8");

describe("create-indexes specs", () => {
  it("mirrors the attempt schema indexes exactly", () => {
    const declared = [
      "{ userId: 1, testId: 1, status: 1 }",
      "{ testId: 1, status: 1, updatedAt: -1 }",
      "{ departmentId: 1, testId: 1 }",
    ];

    for (const spec of declared) {
      // The schema is the source of truth ...
      expect(attemptSchema).toContain(`AttemptSchema.index(${spec})`);
      // ... and the create-indexes script must carry the same specs.
      expect(source).toContain(`["attempt", ${spec}]`);
    }

    // submissionId is `unique: true` in the schema.
    expect(source).toContain(
      '["attempt", { submissionId: 1 }, { unique: true, name: "uniq_attempt_submissionId" }]'
    );
  });

  it("enforces one agreement per student per test", () => {
    expect(agreementSchema).toContain("TestInstructionAgreementValidationSchema.index({ userId: 1, testId: 1 }, { unique: true })");
    expect(source).toContain(
      '["testInstructionAgreement", { userId: 1, testId: 1 }, { unique: true, name: "uniq_testInstructionAgreement_user_test" }]'
    );
  });

  it("indexes the legacy user email lookup as unique", () => {
    expect(source).toContain(
      '["user", { email: 1 }, { unique: true, name: "uniq_user_email", partialFilterExpression: { email: { $type: "string" } } }]'
    );
  });

  it("indexes the student login lookup fields and userId link", () => {
    for (const spec of [
      '["student", { userId: 1 }]',
      '["student", { studentId: 1 }]',
      '["student", { enrollNumber: 1 }]',
      '["student", { enrollmentNumber: 1 }]',
    ]) {
      expect(source).toContain(spec);
    }
  });

  it("indexes the auditLog college activity feed", () => {
    expect(source).toContain('["auditLog", { collegeId: 1, createdAt: -1 }]');
  });
});
