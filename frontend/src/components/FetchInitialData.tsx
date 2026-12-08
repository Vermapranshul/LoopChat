import React, { useEffect } from 'react';
import { useRouter } from 'next/router';
import { getAuthToken, apiGet } from '@/lib/api';
import { useAuthStore, User } from '@/store/useAuthStore';
import { useFriendStore } from '@/store/useFriendStore';
import { useWebSocket } from '@/lib/useWebSocket';
import { initSounds } from '@/lib/sounds';

interface FetchInitialDataProps {
  children: React.ReactNode;
}

// Module-level deduplication lock so React StrictMode double-mounts never send duplicate /api/auth/me calls
let inFlightMeRequest: Promise<{ user: User }> | null = null;

export default function FetchInitialData({ children }: FetchInitialDataProps) {
  const setAuth = useAuthStore((state) => state.setAuth);
  const logout = useAuthStore((state) => state.logout);
  const router = useRouter();

  // Connect live WebSocket tunnel when authenticated
  useWebSocket();

  // Preload snd.dev UI sound kit on client startup
  useEffect(() => {
    initSounds();
  }, []);

  useEffect(() => {
    const initApp = async () => {
      const token = getAuthToken();
      const isAuthPage =
        router.pathname === '/' ||
        router.pathname === '/login' ||
        router.pathname === '/create-account';

      // 1. If not logged in (no token in cookies)
      if (!token) {
        useAuthStore.setState({ user: null, token: null, isLoading: false });
        return;
      }

      // 2. If user is already hydrated in memory, do NOT re-hit /api/auth/me on route changes!
      const currentUser = useAuthStore.getState().user;
      if (currentUser) {
        useAuthStore.setState({ isLoading: false });
        if (!isAuthPage) {
          useFriendStore.getState().fetchInitialFriendData();
        } else {
          router.replace('/chats');
        }
        return;
      }

      try {
        useAuthStore.setState({ isLoading: true });

        // 3. Deduplicate /api/auth/me on initial startup / hard refresh
        if (!inFlightMeRequest) {
          inFlightMeRequest = apiGet<{ user: User }>('/api/auth/me').finally(() => {
            inFlightMeRequest = null;
          });
        }

        const res = await inFlightMeRequest;

        if (res?.user) {
          setAuth(res.user, token);

          if (!isAuthPage) {
            useFriendStore.getState().fetchInitialFriendData();
          } else {
            router.replace('/chats');
          }
        }
      } catch (err) {
        console.error('Failed to fetch initial data:', err);
        logout();
      } finally {
        useAuthStore.setState({ isLoading: false });
      }
    };

    initApp();
  }, [router.pathname, setAuth, logout, router]);

  return <>{children}</>;
}
