/**
 * Consistent audience label for assessment lists. Mirrors the backend's
 * assignment criteria (assignmentMethod + department/assignedTo/batches/years)
 * instead of relying on a single field such as `assignedTo`, which is empty for
 * everyone and batch-wise assessments.
 */
const normalizeIds = (values = []) =>
  [...new Set((Array.isArray(values) ? values : []).filter(Boolean).map(String))];

const formatYears = (years) => {
  const list = normalizeIds(years).map(Number).filter((year) => Number.isInteger(year) && year >= 1 && year <= 24);
  if (list.length === 0 || (list.length === 4 && [1, 2, 3, 4].every((year) => list.includes(year)))) {
    return null;
  }
  return `Year ${list.sort((a, b) => a - b).join(", ")}`;
};

export const formatTestAudience = (test, options = {}) => {
  if (!test) return "-";
  if (test.audienceSummary) return test.audienceSummary;

  const departmentNameById = options.departmentNameById || {};
  const method = String(test.assignmentMethod || "").trim().toLowerCase();
  const years = formatYears(test.years);
  const withYears = (label) => (years ? `${label} · ${years}` : label);

  if (method === "everyone") {
    return withYears("Everyone");
  }

  if (method === "batch_wise") {
    const batchAssignments = Array.isArray(test.batchAssignments) ? test.batchAssignments : [];
    const batchNames = [
      ...new Set(batchAssignments.map((row) => row?.batch?.name || row?.name).filter(Boolean)),
    ];
    if (batchNames.length > 0) {
      const suffix = batchNames.length > 3 ? ` +${batchNames.length - 3} more` : "";
      return withYears(`${batchNames.slice(0, 3).join(", ")}${suffix}`);
    }
    const batchCount = normalizeIds([
      ...batchAssignments.map((row) => row?.batchId || row?.batch?.id),
      test.batchId,
    ]).length;
    if (batchCount > 0) return withYears(`${batchCount} batch${batchCount === 1 ? "" : "es"}`);
    return withYears("Batches not assigned");
  }

  if (method === "department_wise" || !method) {
    const deptIds = normalizeIds([
      ...(Array.isArray(test.assignedTo) ? test.assignedTo : []),
      ...(Array.isArray(test.departments) ? test.departments.map((dept) => dept?.id ?? dept) : []),
      test.departmentId,
    ]);
    const names = [...new Set(deptIds.map((id) => {
      if (departmentNameById[id]) return departmentNameById[id];
      if (test.department?.name && (String(test.departmentId) === id || String(test.department.id) === id)) {
        return test.department.name;
      }
      return null;
    }).filter(Boolean))];
    if (names.length > 0) {
      const suffix = names.length > 3 ? ` +${names.length - 3} more` : "";
      const extra = deptIds.length > names.length ? ` +${deptIds.length - names.length} more` : suffix;
      return withYears(`${names.slice(0, 3).join(", ")}${deptIds.length > names.length || names.length > 3 ? extra : ""}`);
    }
    if (deptIds.length > 0) return withYears(`${deptIds.length} department${deptIds.length === 1 ? "" : "s"}`);
    if (method === "department_wise") return withYears("Department not assigned");
    if (batchAssignmentsCount(test) > 0) return withYears(`${batchAssignmentsCount(test)} batch(es)`);
    return "-";
  }

  return "-";
};

const batchAssignmentsCount = (test) =>
  normalizeIds([
    ...(Array.isArray(test?.batchAssignments) ? test.batchAssignments.map((row) => row?.batchId) : []),
    test?.batchId,
  ]).length;
