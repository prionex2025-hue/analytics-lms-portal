import { createAsyncThunk, createSlice } from "@reduxjs/toolkit";
import { superAdminApi, superAdminTokenStorage } from "@/services/api";

const initialState = {
  superAdmin: null,
  loading: false,
  initialized: false,
  error: null,
  keepLoggedIn: false,
};

export const loginSuperAdmin = createAsyncThunk("superAdminAuth/login", async (payload) => {
  const data = await superAdminApi.login(payload);
  superAdminTokenStorage.setTokens({
    accessToken: data.accessToken,
    keepLoggedIn: data.keepLoggedIn,
  });
  return {
    superAdmin: data.superAdmin,
    keepLoggedIn: superAdminTokenStorage.getKeepLoggedIn(),
  };
});

export const fetchCurrentSuperAdmin = createAsyncThunk("superAdminAuth/me", async () => {
  const superAdmin = await superAdminApi.me();
  return {
    superAdmin,
    keepLoggedIn: superAdminTokenStorage.getKeepLoggedIn(),
  };
});

export const logoutSuperAdmin = createAsyncThunk("superAdminAuth/logout", async () => {
  await superAdminApi.logout();
  superAdminTokenStorage.clear();
  return null;
});

const superAdminAuthSlice = createSlice({
  name: "superAdminAuth",
  initialState,
  reducers: {
    markSuperAdminInitialized: (state) => {
      state.initialized = true;
    },
    superAdminSessionExpired: (state) => {
      state.superAdmin = null;
      state.keepLoggedIn = false;
      state.initialized = true;
      state.loading = false;
      state.error = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(loginSuperAdmin.pending, (state) => {
        state.loading = true;
        state.error = null;
      })
      .addCase(loginSuperAdmin.fulfilled, (state, action) => {
        state.loading = false;
        state.superAdmin = action.payload.superAdmin;
        state.keepLoggedIn = action.payload.keepLoggedIn;
      })
      .addCase(loginSuperAdmin.rejected, (state, action) => {
        state.loading = false;
        state.error = action.error.message;
      })
      .addCase(fetchCurrentSuperAdmin.fulfilled, (state, action) => {
        state.superAdmin = action.payload.superAdmin;
        state.keepLoggedIn = action.payload.keepLoggedIn;
        state.initialized = true;
      })
      .addCase(fetchCurrentSuperAdmin.rejected, (state) => {
        state.superAdmin = null;
        state.keepLoggedIn = false;
        state.initialized = true;
      })
      .addCase(logoutSuperAdmin.fulfilled, (state) => {
        state.superAdmin = null;
        state.keepLoggedIn = false;
      });
  },
});

export const { markSuperAdminInitialized, superAdminSessionExpired } = superAdminAuthSlice.actions;

export default superAdminAuthSlice.reducer;
