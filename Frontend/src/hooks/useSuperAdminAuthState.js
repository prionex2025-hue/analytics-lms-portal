import { useSelector } from "react-redux";

// Super-admin sessions live in their own Redux slice (state.superAdminAuth),
// independent of the admin/college-admin portals (state.adminAuth /
// state.collegeAdminAuth). This mirrors useAdminAuthState for the super-admin
// shell so pages can read the signed-in platform identity via one hook.
//
// Returns the `superAdminAuth` slice: { superAdmin, loading, initialized, error, keepLoggedIn }.
export const useSuperAdminAuthState = () => useSelector((state) => state.superAdminAuth);
