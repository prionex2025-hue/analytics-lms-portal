import axios from "axios";
import { API_BASE_URL } from "@/services/runtimeConfig";

const API_BASE = API_BASE_URL;
const STUDENT_ACCESS_TOKEN_KEY = "student_access_token";
const STUDENT_REFRESH_TOKEN_KEY = "student_refresh_token";

const removeStoredStudentAccessToken = () => {
  try {
    localStorage.removeItem(STUDENT_ACCESS_TOKEN_KEY);
    localStorage.removeItem(STUDENT_REFRESH_TOKEN_KEY);
    sessionStorage.removeItem(STUDENT_REFRESH_TOKEN_KEY);
  } catch {
    // Ignore storage cleanup failures.
  }
};

removeStoredStudentAccessToken();

let accessToken = null;
let isRefreshing = false;
let refreshWaitQueue = [];

let authHandlers = {
  onRefreshSuccess: null,
  onRefreshFailure: null,
  onAccountInactive: null,
};

const statusMessageMap = {
  400: "Invalid request",
  403: "No permission",
  404: "Not found",
  429: "Too many requests",
  500: "Server error",
};

export const mapHttpStatusMessage = (status) => statusMessageMap[Number(status)] || "Request failed";

const flushQueue = (error, token) => {
  refreshWaitQueue.forEach(({ resolve, reject }) => {
    if (error) {
      reject(error);
      return;
    }

    resolve(token);
  });

  refreshWaitQueue = [];
};

export const setAccessToken = (token) => {
  accessToken = token || null;
  removeStoredStudentAccessToken();
};

export const getAccessToken = () => accessToken;

// Single-flight refresh shared by the axios interceptor AND the fetch layer in
// api.js. Both layers used to POST /auth/refresh independently, so a 401 burst
// could fire two concurrent refreshes — with refresh-token rotation + reuse
// detection on the backend, the loser of that race looks like a stolen-token
// replay and can force-logout the user. One in-flight request, one rotation.
let sharedRefreshPromise = null;

export const performStudentTokenRefresh = () => {
  if (!sharedRefreshPromise) {
    const rotate = () => axios.post(`${API_BASE}/auth/refresh`, {}, { withCredentials: true, timeout: 15000 });
    sharedRefreshPromise = rotate().catch(async (error) => {
      if (error?.response?.data?.code !== "REFRESH_IN_PROGRESS") throw error;
      await new Promise((resolve) => setTimeout(resolve, 350));
      return rotate();
    }).finally(() => {
        sharedRefreshPromise = null;
      });
  }

  return sharedRefreshPromise;
};

const shouldForceLogoutAfterRefresh = (error) => {
  const status = error?.response?.status;
  const code = error?.response?.data?.code;

  return status === 400 || status === 401 || status === 403 || code === "INVALID_REFRESH_TOKEN";
};

export const registerAuthInterceptorHandlers = (handlers) => {
  authHandlers = {
    ...authHandlers,
    ...handlers,
  };
};

export const httpClient = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
});

httpClient.interceptors.request.use((config) => {
  const nextConfig = { ...config };
  nextConfig.headers = nextConfig.headers || {};

  if (accessToken) {
    nextConfig.headers.Authorization = `Bearer ${accessToken}`;
  }

  return nextConfig;
});

httpClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error?.response?.status;
    const code = error?.response?.data?.code;
    const originalRequest = error?.config;
    const requestUrl = String(originalRequest?.url || "");
    const isRefreshEndpoint = requestUrl.includes("/auth/refresh");
    const isLoginEndpoint = requestUrl.includes("/auth/login");

    if (status === 403 && code === "ACCOUNT_INACTIVE") {
      authHandlers.onAccountInactive?.(error?.response?.data);
      return Promise.reject(error);
    }

    if (!originalRequest || status !== 401 || originalRequest._retry || isRefreshEndpoint || isLoginEndpoint) {
      return Promise.reject(error);
    }

    if (isRefreshing) {
      return new Promise((resolve, reject) => {
        refreshWaitQueue.push({ resolve, reject });
      }).then((token) => {
        originalRequest.headers = originalRequest.headers || {};
        originalRequest.headers.Authorization = `Bearer ${token}`;
        return httpClient(originalRequest);
      });
    }

    originalRequest._retry = true;
    isRefreshing = true;

    try {
      const refreshResponse = await performStudentTokenRefresh();

      const token = refreshResponse?.data?.accessToken || null;
      setAccessToken(token);
      authHandlers.onRefreshSuccess?.(refreshResponse?.data || null);
      flushQueue(null, token);

      originalRequest.headers = originalRequest.headers || {};
      if (token) {
        originalRequest.headers.Authorization = `Bearer ${token}`;
      }

      return httpClient(originalRequest);
    } catch (refreshError) {
      const forceLogout = shouldForceLogoutAfterRefresh(refreshError);
      if (forceLogout) {
        setAccessToken(null);
      }
      authHandlers.onRefreshFailure?.(refreshError, { forceLogout });
      flushQueue(refreshError, null);
      return Promise.reject(refreshError);
    } finally {
      isRefreshing = false;
    }
  }
);

export const toApiError = (error) => {
  const payload = error?.response?.data || {};
  const status = error?.response?.status || null;
  const mappedStatusMessage = mapHttpStatusMessage(status);
  const retryAfterHeader = error?.response?.headers?.["retry-after"];
  const retryAfterSeconds = Number.parseInt(String(retryAfterHeader || "0"), 10);

  const apiError = new Error(payload?.message || mappedStatusMessage || error?.message || "Request failed");
  apiError.code = payload?.code || "REQUEST_FAILED";
  apiError.status = status;
  apiError.details = payload?.details || null;
  apiError.retryable = status >= 500 || status === 429 || !status;
  apiError.retryAfterSeconds = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
    ? retryAfterSeconds
    : Number(payload?.details?.retryAfterSeconds || 0) || null;
  return apiError;
};
