const { bindReportWorkspace } = require("../../middleware/report-workspace");
const { REPORT_WORKSPACE, normalizeReportWorkspace } = require("../../constants/studentStatus");
const {
  STUDENT_STATUS,
  ACADEMIC_STATUS,
  resolveRequestReportScope,
  resolveRequestAcademicStatus,
  applyWorkspaceScope,
  buildStudentLifecycleWhere,
} = require("../../services/report-scope.service");

describe("Trusted report workspace binding", () => {
  describe("bindReportWorkspace middleware", () => {
    it("binds the declared workspace onto req.reportWorkspace", () => {
      const req = { query: {} };
      bindReportWorkspace(REPORT_WORKSPACE.PASSOUT)(req, {}, () => {});
      expect(req.reportWorkspace).toBe(REPORT_WORKSPACE.PASSOUT);
    });

    it("defaults to the current workspace when none is declared", () => {
      const req = { query: {} };
      bindReportWorkspace(undefined)(req, {}, () => {});
      expect(req.reportWorkspace).toBe(REPORT_WORKSPACE.CURRENT);
    });

    it("never writes the workspace into req.query (validation strips unknown keys)", () => {
      const req = { query: { studentScope: "passout" } };
      bindReportWorkspace(REPORT_WORKSPACE.CURRENT)(req, {}, () => {});
      expect(req.query.studentScope).toBe("passout");
      expect(req.query.reportWorkspace).toBeUndefined();
      expect(req.reportWorkspace).toBe(REPORT_WORKSPACE.CURRENT);
    });

    it("normalizes unknown workspaces to current", () => {
      expect(normalizeReportWorkspace("garbage")).toBe(REPORT_WORKSPACE.CURRENT);
      expect(normalizeReportWorkspace("PASSOUT")).toBe(REPORT_WORKSPACE.PASSOUT);
    });

    it("calls next()", () => {
      const next = jest.fn();
      bindReportWorkspace(REPORT_WORKSPACE.CURRENT)({ query: {} }, {}, next);
      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  describe("resolveRequestReportScope", () => {
    it("honours the trusted workspace even when the query contradicts it", () => {
      expect(
        resolveRequestReportScope({ reportWorkspace: "current", query: { studentScope: "passout" } })
      ).toBe(ACADEMIC_STATUS.CURRENT);
      expect(
        resolveRequestReportScope({ reportWorkspace: "passout", query: { studentScope: "current" } })
      ).toBe(ACADEMIC_STATUS.PASSOUT);
    });

    it("falls back to the query only when no trusted workspace is bound", () => {
      expect(resolveRequestReportScope({ query: { studentScope: "passout" } })).toBe(
        ACADEMIC_STATUS.PASSOUT
      );
      expect(resolveRequestReportScope({ query: {} })).toBe(ACADEMIC_STATUS.CURRENT);
    });
  });

  describe("resolveRequestAcademicStatus", () => {
    it("honours the trusted workspace over the query", () => {
      expect(
        resolveRequestAcademicStatus({ reportWorkspace: "passout", query: { academicStatus: "current" } })
      ).toBe(ACADEMIC_STATUS.PASSOUT);
      expect(
        resolveRequestAcademicStatus({ reportWorkspace: "current", query: { academicStatus: "all" } })
      ).toBe(ACADEMIC_STATUS.CURRENT);
    });
  });

  describe("applyWorkspaceScope", () => {
    it("forces the workspace scope onto arbitrary client filters", () => {
      const scoped = applyWorkspaceScope(
        { studentScope: "passout", passoutYear: 2026 },
        { reportWorkspace: "current", query: { studentScope: "passout" } }
      );
      expect(scoped.studentScope).toBe(ACADEMIC_STATUS.CURRENT);
      // Passout-only filters are preserved but are inert under the current scope.
      expect(scoped.passoutYear).toBe(2026);
    });

    it("produces a lifecycle where clause that only matches the workspace status", () => {
      const currentFilters = applyWorkspaceScope({ studentScope: "passout" }, {
        reportWorkspace: "current",
        query: {},
      });
      expect(buildStudentLifecycleWhere(currentFilters)).toEqual({
        studentStatus: STUDENT_STATUS.ACTIVE,
        // Reports mirror the dashboards: suspended students (isActive false,
        // studentStatus still ACTIVE) are excluded from Current Reports.
        isActive: true,
      });

      const passoutFilters = applyWorkspaceScope({ studentScope: "current" }, {
        reportWorkspace: "passout",
        query: {},
      });
      expect(buildStudentLifecycleWhere(passoutFilters)).toEqual({
        studentStatus: STUDENT_STATUS.PASSOUT,
      });
    });

    it("can never yield an unfiltered ALL scope from a legacy query value", () => {
      const filters = applyWorkspaceScope(
        { studentScope: "all" },
        { reportWorkspace: "current", query: { studentScope: "all" } }
      );
      expect(filters.studentScope).toBe(ACADEMIC_STATUS.CURRENT);
      expect(buildStudentLifecycleWhere(filters).studentStatus).toBe(STUDENT_STATUS.ACTIVE);
    });
  });
});

describe("Report workspace route wiring", () => {
  const fs = require("fs");
  const path = require("path");
  const appSource = fs.readFileSync(path.join(__dirname, "../../app.js"), "utf8");

  it("binds the CURRENT workspace to each current reports mount", () => {
    for (const mount of [
      "/api/admin/reports",
      "/api/college-admin/reports",
      "/api/super-admin/reports",
      "/api/superadmin/reports",
    ]) {
      expect(appSource).toMatch(
        new RegExp(`"${mount.replace(/\//g, "\\/")}"[^\n]*bindReportWorkspace\\(REPORT_WORKSPACE\\.CURRENT\\)`)
      );
    }
  });

  it("mounts a dedicated PASSOUT workspace route per portal", () => {
    for (const mount of [
      "/api/admin/passout-reports",
      "/api/college-admin/passout-reports",
      "/api/super-admin/passout-reports",
      "/api/superadmin/passout-reports",
    ]) {
      expect(appSource).toContain(`"${mount}"`);
    }
    // Every passout mount binds the PASSOUT workspace.
    const passoutBinders = appSource.match(/bindReportWorkspace\(REPORT_WORKSPACE\.PASSOUT\)/g) || [];
    expect(passoutBinders.length).toBeGreaterThanOrEqual(4);
  });
});
