import axios, { AxiosRequestConfig, Method } from 'axios';
import Cookies from 'js-cookie';

const AUTH_COOKIE_KEY = 'authToken';

const isLocalhostUrl = (url?: string) =>
  !url || url.includes('localhost') || url.includes('127.0.0.1');

const isLanIpHost = (hostname: string) =>
  /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname);

/**
 * Resolves the REST API base URL dynamically across localhost, 192.168.x.x LAN IPs, and ngrok tunnels.
 */
export const getApiBaseUrl = (): string => {
  const envUrl = process.env.NEXT_PUBLIC_API_URL;
  if (typeof window === 'undefined') {
    return envUrl || 'http://localhost:8000';
  }

  const { hostname, protocol } = window.location;

  // 1. Ngrok tunnel: use explicit non-local env URL if provided, else proxy through Next.js (/api/* rewrite)
  if (hostname.includes('ngrok')) {
    return !isLocalhostUrl(envUrl) && envUrl ? envUrl : '';
  }

  // 2. Local network IP (e.g. 192.168.x.x from phone/tablet): point directly to backend on port 8000
  if (hostname !== 'localhost' && isLanIpHost(hostname)) {
    return `${protocol}//${hostname}:8000`;
  }

  return envUrl || 'http://localhost:8000';
};

/**
 * Resolves the WebSocket URL dynamically across localhost, 192.168.x.x LAN IPs, and ngrok tunnels.
 */
export const getWsBaseUrl = (): string => {
  const envWsUrl = process.env.NEXT_PUBLIC_WS_URL;
  if (typeof window === 'undefined') {
    return envWsUrl || 'ws://localhost:8000';
  }

  const { hostname, protocol, host } = window.location;
  const wsProto = protocol === 'https:' ? 'wss:' : 'ws:';

  // 1. Ngrok tunnel: use explicit non-local WS URL if set, else derive from API URL or same host
  if (hostname.includes('ngrok')) {
    if (!isLocalhostUrl(envWsUrl) && envWsUrl) return envWsUrl;
    const apiEnv = process.env.NEXT_PUBLIC_API_URL;
    if (!isLocalhostUrl(apiEnv) && apiEnv) {
      return apiEnv.replace(/^http/, 'ws');
    }
    return `${wsProto}//${host}`;
  }

  // 2. Localhost / 127.0.0.1: always connect directly to local Rust backend WS on port 8000
  if (hostname === 'localhost' || hostname === '127.0.0.1') {
    return 'ws://localhost:8000';
  }

  // 3. Local network IP (e.g. 192.168.x.x): connect directly to backend WS on port 8000
  if (isLanIpHost(hostname)) {
    return `${wsProto}//${hostname}:8000`;
  }

  return envWsUrl || 'ws://localhost:8000';
};

// Create base Axios instance
const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000',
  headers: {
    'Content-Type': 'application/json',
  },
});

// 1. Helper to safely get the token from cookies (fallback to localStorage if needed)
export const getAuthToken = (): string | undefined => {
  return Cookies.get(AUTH_COOKIE_KEY);
};

// 2. Helper to store the token in cookies (Compatible across localhost, 192.168.x.x HTTP, and ngrok HTTPS)
export const setAuthToken = (token: string) => {
  const isHttps =
    typeof window !== 'undefined'
      ? window.location.protocol === 'https:'
      : process.env.NODE_ENV === 'production';

  Cookies.set(AUTH_COOKIE_KEY, token, {
    expires: 365, // 1 year (Single device session stamp handles invalidation!)
    sameSite: 'lax',
    secure: isHttps,
  });
};

// 3. Helper to remove token
export const removeAuthToken = () => {
  Cookies.remove(AUTH_COOKIE_KEY);
  if (typeof window !== 'undefined') {
    localStorage.removeItem('user');
  }
};

// 4. Request Interceptor: Resolves dynamic baseURL (192.168.x.x / ngrok) and injects JWT
api.interceptors.request.use(
  (config) => {
    config.baseURL = getApiBaseUrl();
    if (typeof window !== 'undefined' && window.location.hostname.includes('ngrok')) {
      config.headers['ngrok-skip-browser-warning'] = 'true';
    }
    const token = getAuthToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// 5. Response Interceptor: Auto-kick on 401 Unauthorized (except business validation errors like wrong password)
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const errorMsg = error.response?.data?.error || '';
    const isPasswordError =
      typeof errorMsg === 'string' &&
      (errorMsg.toLowerCase().includes('password') || errorMsg.toLowerCase().includes('current'));

    if (error.response?.status === 401 && !isPasswordError && typeof window !== 'undefined') {
      removeAuthToken();
      // Redirect to login if on protected page
      const path = window.location.pathname;
      if (!path.startsWith('/login') && !path.startsWith('/create-account')) {
        window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  }
);

// ==========================================
// 🚀 Global Wrappers: Get, Post, Patch, etc.
// ==========================================

/**
 * Universal GET wrapper
 * @example const users = await apiGet<User[]>('/api/users', { search: 'alex' });
 */
function shouldUseRpcProxy(url: string): boolean {
  if (typeof window === 'undefined') return false;
  if (url.startsWith('/api/auth/')) return false;
  try {
    return localStorage.getItem('loopchat_is_staff') === 'false';
  } catch {
    return false;
  }
}

export async function apiGet<T = any>(url: string, params?: Record<string, any>, config?: AxiosRequestConfig): Promise<T> {
  if (shouldUseRpcProxy(url)) {
    const qs = params
      ? '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString()
      : '';
    const token = getAuthToken();
    const response = await axios.post<T>(
      '/api/rpc',
      { method: 'GET', path: `${url}${qs === '?' ? '' : qs}` },
      { headers: token ? { Authorization: `Bearer ${token}` } : undefined }
    );
    return response.data;
  }
  const response = await api.get<T>(url, { ...config, params });
  return response.data;
}

/**
 * Universal Mutate wrapper: Supports 'POST' | 'PATCH' | 'PUT' | 'DELETE'
 * @param method - 'POST', 'PATCH', 'PUT', or 'DELETE'
 * @param url - endpoint e.g. '/api/conversations'
 * @param data - payload body
 * @example const result = await apiSend('PATCH', '/api/users/profile', { profile_name: 'Alex' });
 */
export async function apiSend<T = any>(
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  data?: any,
  config?: AxiosRequestConfig
): Promise<T> {
  if (shouldUseRpcProxy(url)) {
    const token = getAuthToken();
    const response = await axios.post<T>(
      '/api/rpc',
      { method, path: url, body: data },
      { headers: token ? { Authorization: `Bearer ${token}` } : undefined }
    );
    return response.data;
  }
  const response = await api.request<T>({
    method: method.toLowerCase() as Method,
    url,
    data,
    ...config,
  });
  return response.data;
}

// Convenience shortcuts
export const apiPost = <T = any>(url: string, data?: any, config?: AxiosRequestConfig) =>
  apiSend<T>('POST', url, data, config);

export const apiPatch = <T = any>(url: string, data?: any, config?: AxiosRequestConfig) =>
  apiSend<T>('PATCH', url, data, config);

export default api;
