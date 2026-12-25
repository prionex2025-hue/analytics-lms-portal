import { describe, expect, it } from "vitest";
import { formatTestAudience } from "@/lib/testAudience";

describe("formatTestAudience", () => {
  it("labels everyone assessments including year scoping", () => {
    expect(formatTestAudience({ assignmentMethod: "everyone", years: [1, 2, 3, 4] })).toBe("Everyone");
    expect(formatTestAudience({ assignmentMethod: "everyone", years: [1, 3] })).toBe("Everyone · Year 1, 3");
  });

  it("labels batch-wise assessments from batch assignments instead of assignedTo", () => {
    expect(formatTestAudience({
      assignmentMethod: "batch_wise",
      assignedTo: [],
      batchAssignments: [{ batchId: "b1", batch: { name: "CSE 2024" } }],
      years: [2],
    })).toBe("CSE 2024 · Year 2");
    expect(formatTestAudience({
      assignmentMethod: "batch_wise",
      assignedTo: [],
      batchAssignments: [{ batchId: "b1" }, { batchId: "b2" }],
    })).toBe("2 batches");
  });

  it("labels department-wise assessments from assignedTo or department relation", () => {
    expect(formatTestAudience({
      assignmentMethod: "department_wise",
      assignedTo: ["d1", "d2"],
    }, { departmentNameById: { d1: "CSE", d2: "ECE" } })).toBe("CSE, ECE");
    expect(formatTestAudience({
      assignmentMethod: "department_wise",
      departmentId: "d1",
      department: { id: "d1", name: "CSE" },
    })).toBe("CSE");
  });

  it("never returns '-' for configured audiences", () => {
    expect(formatTestAudience({ assignmentMethod: "batch_wise", batchAssignments: [] }))
      .toBe("Batches not assigned");
    expect(formatTestAudience({ assignmentMethod: "department_wise", assignedTo: [] }))
      .toBe("Department not assigned");
    expect(formatTestAudience(null)).toBe("-");
  });
});
