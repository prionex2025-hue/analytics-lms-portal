const {
  STUDENT_STATUS,
  resolveCanonicalStudentStatus,
  resolveAuthoritativePassoutYear,
  detectLifecycleContradictions,
  needsStatusMigration,
  summarizeLegacyStatusCombinations,
  normalizeLegacyLifecycle,
} = require("../../services/student-status-migration.service");

describe("Legacy student status migration contract", () => {
  it("exposes exactly two canonical statuses", () => {
    expect(STUDENT_STATUS).toEqual({ ACTIVE: "ACTIVE", PASSOUT: "PASSOUT" });
  });

  it("normalizes legacy lifecycle labels", () => {
    expect(normalizeLegacyLifecycle(" graduated ")).toBe("GRADUATED");
    expect(normalizeLegacyLifecycle("pass out")).toBe("PASS_OUT");
    expect(normalizeLegacyLifecycle(null)).toBe("");
  });

  describe("resolveCanonicalStudentStatus", () => {
    it("keeps an already-canonical status untouched", () => {
      expect(resolveCanonicalStudentStatus({ studentStatus: "ACTIVE" })).toBe("ACTIVE");
      expect(resolveCanonicalStudentStatus({ studentStatus: "PASSOUT" })).toBe("PASSOUT");
    });

    it("classifies legacy passout lifecycle values as PASSOUT", () => {
      expect(resolveCanonicalStudentStatus({ lifecycleStatus: "ALUMNI" })).toBe("PASSOUT");
      expect(resolveCanonicalStudentStatus({ lifecycleStatus: "GRADUATED" })).toBe("PASSOUT");
      expect(resolveCanonicalStudentStatus({ disabledReason: "PASSOUT" })).toBe("PASSOUT");
    });

    it("classifies clearly-active records as ACTIVE", () => {
      expect(resolveCanonicalStudentStatus({ lifecycleStatus: "ACTIVE" })).toBe("ACTIVE");
      expect(resolveCanonicalStudentStatus({ isActive: true })).toBe("ACTIVE");
    });

    it("returns null for records that need human review instead of guessing", () => {
      expect(resolveCanonicalStudentStatus({ isActive: false, disabledReason: "SUSPENDED" })).toBeNull();
      expect(resolveCanonicalStudentStatus({ lifecycleStatus: "BLOCKED" })).toBeNull();
    });
  });

  describe("resolveAuthoritativePassoutYear", () => {
    it("never fabricates a year", () => {
      expect(resolveAuthoritativePassoutYear({})).toBeNull();
      expect(resolveAuthoritativePassoutYear({ passoutYear: null })).toBeNull();
      expect(resolveAuthoritativePassoutYear({ passoutYear: "not-a-year" })).toBeNull();
      expect(resolveAuthoritativePassoutYear({ year: 4 })).toBeNull();
    });

    it("copies a real year from an authoritative source", () => {
      expect(resolveAuthoritativePassoutYear({ passoutYear: 2026 })).toBe(2026);
      expect(resolveAuthoritativePassoutYear({ graduationYear: "2024" })).toBe(2024);
      expect(resolveAuthoritativePassoutYear({ passedOutYear: 1999 })).toBeNull();
    });
  });

  describe("detectLifecycleContradictions", () => {
    it("flags a passout record that is still active", () => {
      expect(detectLifecycleContradictions({ studentStatus: "PASSOUT", isActive: true, passoutYear: 2026 })).toContain(
        "PASSOUT_BUT_IS_ACTIVE"
      );
    });

    it("flags an active record with legacy passout state", () => {
      expect(
        detectLifecycleContradictions({ studentStatus: "ACTIVE", lifecycleStatus: "GRADUATED" })
      ).toContain("ACTIVE_BUT_LEGACY_PASSOUT");
    });

    it("flags passout records without an authoritative year", () => {
      expect(detectLifecycleContradictions({ studentStatus: "PASSOUT" })).toContain(
        "PASSOUT_WITHOUT_AUTHORITATIVE_YEAR"
      );
    });

    it("reports no issues for a clean canonical record", () => {
      expect(detectLifecycleContradictions({ studentStatus: "ACTIVE" })).toEqual([]);
      expect(
        detectLifecycleContradictions({ studentStatus: "PASSOUT", isActive: false, passoutYear: 2025 })
      ).toEqual([]);
    });
  });

  describe("summarizeLegacyStatusCombinations", () => {
    it("counts each legacy combination and surfaces contradictions", () => {
      const summary = summarizeLegacyStatusCombinations([
        { id: "1", studentStatus: "ACTIVE" },
        { id: "2", studentStatus: "ACTIVE" },
        { id: "3", studentStatus: "PASSOUT", isActive: true, passoutYear: 2025 },
        { id: "4", lifecycleStatus: "GRADUATED" },
      ]);

      expect(summary.total).toBe(4);
      const combos = Object.fromEntries(summary.combinations.map((entry) => [entry.combination, entry.count]));
      expect(combos["studentStatus=ACTIVE | lifecycleStatus=∅ | isActive=∅"]).toBe(2);
      // Row 3 (PASSOUT but still active) is the only genuine contradiction.
      expect(summary.contradictions).toBe(1);
      expect(summary.contradictionSamples.map((sample) => sample.id)).toEqual(["3"]);
      // Row 4 is the normal migration backlog (legacy GRADUATED, no canonical status).
      expect(summary.needsMigration).toBe(1);
    });
  });

  describe("needsStatusMigration", () => {
    it("flags records whose stored status disagrees with the canonical classification", () => {
      expect(needsStatusMigration({ lifecycleStatus: "GRADUATED" })).toBe(true);
      expect(needsStatusMigration({ studentStatus: "ACTIVE" })).toBe(false);
      expect(needsStatusMigration({ studentStatus: "PASSOUT" })).toBe(false);
      expect(needsStatusMigration({ isActive: false, disabledReason: "SUSPENDED" })).toBe(false);
    });
  });
});
