import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { adminApi, getActiveAdminTokenStorage } from "@/services/api";
import { normalizeAdminPrincipal } from "@/features/Admin/adminRole";

const initialState = {
  admin: null,
  permissions: [],
  loading: false,
  initialized: false,
  error: null,
  keepLoggedIn: false,
};

export const loginAdmin = createAsyncThunk("adminAuth/login", async (payload) => {
  const data = await adminApi.login(payload);
  const keepLoggedIn = Boolean(data.keepLoggedIn ?? payload?.keepLoggedIn);
  const storage = getActiveAdminTokenStorage();
  storage.setTokens({
    accessToken: data.accessToken,
    keepLoggedIn,
  });
  return {
    admin: normalizeAdminPrincipal(data.admin),
    keepLoggedIn: storage.getKeepLoggedIn(),
  };
});

export const fetchCurrentAdmin = createAsyncThunk("adminAuth/me", async () => {
  const admin = await adminApi.me();
  return {
    admin: normalizeAdminPrincipal(admin),
    keepLoggedIn: getActiveAdminTokenStorage().getKeepLoggedIn(),
  };
});

export const logoutAdmin = createAsyncThunk("adminAuth/logout", async () => {
  try {
    await adminApi.logout();
  } finally {
    getActiveAdminTokenStorage().clear();
  }
  return null;
});

const adminAuthSlice = createSlice({
  name: "adminAuth",
  initialState,
  reducers: {
    markAdminInitialized: (state) => {
      state.initialized = true;
    },
    adminSessionExpired: (state) => {
      state.admin = null;
      state.permissions = [];
      state.keepLoggedIn = false;
      state.initialized = true;
      state.loading = false;
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(loginAdmin.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loginAdmin.fulfilled, (state, action) => {
        state.loading = false;
        state.admin = action.payload.admin;
        state.permissions = action.payload.admin?.permissions || [];
        state.keepLoggedIn = action.payload.keepLoggedIn;
      })
      .addCase(loginAdmin.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message;
      })
      .addCase(fetchCurrentAdmin.fulfilled, (state, action) => {
        state.admin = action.payload.admin;
        state.permissions = action.payload.admin?.permissions || [];
        state.keepLoggedIn = action.payload.keepLoggedIn;
        state.initialized = true;
      })
      .addCase(fetchCurrentAdmin.rejected, (state) => {
        state.admin = null;
        state.permissions = [];
        state.keepLoggedIn = false;
        state.initialized = true;
      })
      .addCase(logoutAdmin.fulfilled, (state) => {
        state.admin = null;
        state.permissions = [];
        state.keepLoggedIn = false;
      })
      .addCase(logoutAdmin.rejected, (state) => {
        state.admin = null;
        state.permissions = [];
        state.keepLoggedIn = false;
      });
  },
});

export const { markAdminInitialized, adminSessionExpired } = adminAuthSlice.actions;

export default adminAuthSlice.reducer;
