import { create } from 'zustand';
import api, { getAuthToken, setAuthToken, removeAuthToken } from '../lib/api';
import { useFriendStore } from './useFriendStore';
import { useChatStore } from './useChatStore';

export interface User {
  id: string;
  email: string | null;
  phone_number: string | null;
  username: string;
  profile_name: string;
  bio?: string | null;
  avatar_url: string | null;
  is_staff?: boolean;
  show_last_seen?: boolean;
  show_online_status?: boolean;
  send_read_receipts?: boolean;
  avatar_visibility?: 'everyone' | 'friends' | 'nobody';
}

export interface UpdateProfilePayload {
  profile_name?: string;
  bio?: string;
  phone_number?: string;
  avatar_url?: string;
  current_password?: string;
  new_password?: string;
}

interface AuthState {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  setAuth: (user: User, token: string) => void;
  updateUser: (user: User) => void;
  logout: () => void;
  checkAuth: () => Promise<void>;
  updateProfile: (data: UpdateProfilePayload) => Promise<{ success: boolean; error?: string }>;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  token: typeof window !== 'undefined' ? (getAuthToken() ?? null) : null,
  isLoading: true,

  setAuth: (user, token) => {
    setAuthToken(token);
    if (typeof window !== 'undefined') {
      localStorage.setItem('user', JSON.stringify(user));
    }
    set({ user, token, isLoading: false });
  },

  updateUser: (user) => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('user', JSON.stringify(user));
    }
    set({ user });
  },

  updateProfile: async (data) => {
    try {
      const res = await api.patch<{ message: string; user: User }>('/api/auth/profile', data);
      if (res.data?.user) {
        if (typeof window !== 'undefined') {
          localStorage.setItem('user', JSON.stringify(res.data.user));
        }
        set({ user: res.data.user });
        return { success: true };
      }
      return { success: false, error: 'Failed to update profile' };
    } catch (err: any) {
      const errorMsg = err.response?.data?.error || err.message || 'Failed to update profile';
      return { success: false, error: errorMsg };
    }
  },

  logout: () => {
    removeAuthToken();
    try {
      useFriendStore.getState().resetFriendStore();
      useChatStore.getState().resetChatStore();
    } catch {}
    set({ user: null, token: null, isLoading: false });
  },

  checkAuth: async () => {
    try {
      const token = getAuthToken();
      if (!token) {
        set({ user: null, token: null, isLoading: false });
        return;
      }

      const res = await api.get('/api/auth/me');
      if (typeof window !== 'undefined') {
        localStorage.setItem('loopchat_is_staff', String(Boolean(res.data.user?.is_staff)));
      }
      set({ user: res.data.user, token, isLoading: false });
    } catch {
      removeAuthToken();
      set({ user: null, token: null, isLoading: false });
    }
  },
}));
