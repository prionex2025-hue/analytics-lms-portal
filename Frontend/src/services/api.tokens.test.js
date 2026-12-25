import { describe, expect, it, beforeEach } from "vitest";
import { adminTokenStorage, collegeAdminTokenStorage } from "@/services/api";

describe("admin token storage", () => {
  beforeEach(() => {
    adminTokenStorage.clear();
    collegeAdminTokenStorage.clear();
  });

  it("preserves keepLoggedIn across token refreshes and clears it on logout", () => {
    adminTokenStorage.setTokens({ accessToken: "first", keepLoggedIn: true });
    expect(adminTokenStorage.getKeepLoggedIn()).toBe(true);
    expect(localStorage.getItem("lms_admin_keep_logged_in")).toBe("true");

    adminTokenStorage.setTokens({ accessToken: "refreshed" });
    expect(adminTokenStorage.getAccess()).toBe("refreshed");
    expect(adminTokenStorage.getKeepLoggedIn()).toBe(true);

    adminTokenStorage.clear();
    expect(adminTokenStorage.getKeepLoggedIn()).toBe(false);
    expect(localStorage.getItem("lms_admin_keep_logged_in")).toBeNull();
  });

  it("tracks portal remember-me choices independently", () => {
    adminTokenStorage.setTokens({ accessToken: "a", keepLoggedIn: true });
    collegeAdminTokenStorage.setTokens({ accessToken: "c", keepLoggedIn: false });

    expect(adminTokenStorage.getKeepLoggedIn()).toBe(true);
    expect(collegeAdminTokenStorage.getKeepLoggedIn()).toBe(false);
  });
});
