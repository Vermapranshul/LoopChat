import { create } from 'zustand';
import { apiGet, apiSend } from '@/lib/api';
import { useChatStore } from '@/store/useChatStore';
import { playFriendRequestAcceptedSound } from '@/lib/sounds';

export interface PendingRequest {
  friendship_id: string;
  created_at: string;
  sender: {
    id: string;
    username: string;
    profile_name: string;
    avatar_url: string | null;
  };
}

export interface AcceptedFriend {
  friendship_id: string;
  friends_since: string;
  conversation_id?: string | null;
  is_muted?: boolean;
  muted_until?: string | null;
  last_message_at?: string | null;
  unread_count?: number;
  is_unfriended?: boolean;
  friend: {
    id: string;
    username: string;
    profile_name: string;
    avatar_url: string | null;
    last_seen_at?: string | null;
    nickname?: string | null;
    nickname_for_me?: string | null;
  };
}

interface FriendState {
  pendingRequests: PendingRequest[];
  acceptedFriends: AcceptedFriend[];
  selectedFriend: AcceptedFriend | null;
  isLoading: boolean;
  hasInitialized: boolean;
  friendsCursor: string | null;
  hasMoreFriends: boolean;
  isLoadingMoreFriends: boolean;
  onlineUserIds: string[];

  // Actions
  fetchInitialFriendData: (force?: boolean) => Promise<void>;
  fetchMoreFriends: () => Promise<void>;
  acceptFriendRequest: (friendshipId: string, senderName: string) => Promise<boolean>;
  addPendingRequestFromSocket: (req: PendingRequest) => void;
  removePendingRequestFromSocket: (friendshipId: string, senderId?: string) => void;
  addAcceptedFriendFromSocket: (friend: AcceptedFriend) => void;
  upsertAcceptedFriend: (friend: AcceptedFriend) => void;
  setSelectedFriend: (friend: AcceptedFriend | null) => void;
  selectFriendById: (friendId: string) => void;
  setInitialPresence: (userIds: string[]) => void;
  setUserPresence: (userId: string, status: 'online' | 'offline', lastSeenAt?: string | null) => void;
  applyUserPrivacyUpdate: (payload: {
    user_id: string;
    avatar_url?: string | null;
    avatar_visibility?: string;
    show_online_status?: boolean;
    show_last_seen?: boolean;
    last_seen_at?: string | null;
  }) => void;
  bumpFriendToTop: (friendId: string, timestamp?: string) => void;
  clearUnreadForFriend: (friendId: string) => void;
  incrementUnreadForFriend: (friendId: string) => void;
  updateFriendProfile: (
    friendId: string,
    updates: { avatar_url?: string | null; profile_name?: string; bio?: string | null }
  ) => void;
  updateFriendNickname: (friendId: string, nickname: string | null) => Promise<boolean>;
  setFriendNicknameForMe: (friendId: string, nickname: string | null) => void;
  setFriendMuteState: (friendId: string, isMuted: boolean, mutedUntil: string | null) => void;
  clearFriendLastMessageAt: (friendId: string) => void;
  removeFriend: (friendId: string) => Promise<boolean>;
  removeFriendLocally: (friendId: string) => void;
  resetFriendStore: () => void;
}

// Module-level deduplication lock so concurrent mounts never double-fetch pending/friends
let inFlightFriendFetch: Promise<void> | null = null;

function syncFriendsMetaToChatStore(friends: AcceptedFriend[]) {
  const unreads: Record<string, number> = {};
  const convMap: Record<string, string> = {};
  const muteMap: Record<string, { isMuted: boolean; mutedUntil: string | null }> = {};

  for (const f of friends) {
    unreads[f.friend.id] = f.unread_count || 0;
    if (f.conversation_id) {
      convMap[f.friend.id] = f.conversation_id;
    }
    muteMap[f.friend.id] = {
      isMuted: Boolean(f.is_muted),
      mutedUntil: f.muted_until || null,
    };
  }

  useChatStore.setState((s) => ({
    unreadCounts: { ...s.unreadCounts, ...unreads },
    friendToConvMap: { ...s.friendToConvMap, ...convMap },
    mutedFriendMap: { ...s.mutedFriendMap, ...muteMap },
  }));
}

export const useFriendStore = create<FriendState>((set, get) => ({
  pendingRequests: [],
  acceptedFriends: [],
  selectedFriend: null,
  isLoading: false,
  hasInitialized: false,
  friendsCursor: null,
  hasMoreFriends: false,
  isLoadingMoreFriends: false,
  onlineUserIds: [],

  resetFriendStore: () => {
    inFlightFriendFetch = null;
    set({
      pendingRequests: [],
      acceptedFriends: [],
      selectedFriend: null,
      isLoading: false,
      hasInitialized: false,
      friendsCursor: null,
      hasMoreFriends: false,
      isLoadingMoreFriends: false,
      onlineUserIds: [],
    });
  },

  clearUnreadForFriend: (friendId) => {
    set((state) => ({
      acceptedFriends: state.acceptedFriends.map((f) =>
        f.friend.id === friendId ? { ...f, unread_count: 0 } : f
      ),
    }));
  },

  incrementUnreadForFriend: (friendId) => {
    set((state) => ({
      acceptedFriends: state.acceptedFriends.map((f) =>
        f.friend.id === friendId ? { ...f, unread_count: (f.unread_count || 0) + 1 } : f
      ),
    }));
  },

  setSelectedFriend: (friend) => {
    if (get().selectedFriend?.friend.id === friend?.friend.id) return;
    set({ selectedFriend: friend });
  },

  updateFriendProfile: (friendId, updates) => {
    set((state) => ({
      acceptedFriends: state.acceptedFriends.map((f) =>
        f.friend.id === friendId
          ? {
              ...f,
              friend: {
                ...f.friend,
                ...updates,
              },
            }
          : f
      ),
      selectedFriend:
        state.selectedFriend?.friend.id === friendId
          ? {
              ...state.selectedFriend,
              friend: {
                ...state.selectedFriend.friend,
                ...updates,
              },
            }
          : state.selectedFriend,
    }));
  },

  selectFriendById: (friendId) => {
    const friend = get().acceptedFriends.find((f) => f.friend.id === friendId);
    if (friend) {
      set({ selectedFriend: friend });
    }
  },

  // Fetches initial list ONCE on startup - deduplicates concurrent calls
  fetchInitialFriendData: async (force = false) => {
    if (get().hasInitialized && !force) return;
    if (inFlightFriendFetch && !force) return inFlightFriendFetch;

    const runFetch = async () => {
      try {
        set({ isLoading: true });
        const [pendingRes, friendsRes] = await Promise.all([
          apiGet<{ pending_requests: PendingRequest[] }>('/api/friends/pending'),
          apiGet<{ friends: AcceptedFriend[]; next_cursor: string | null; has_more: boolean }>('/api/friends?limit=20'),
        ]);

        // Seed unread counts, conversation IDs, and mute state from PostgreSQL
        if (friendsRes?.friends) {
          syncFriendsMetaToChatStore(friendsRes.friends);
        }

        set({
          pendingRequests: pendingRes?.pending_requests || [],
          acceptedFriends: friendsRes?.friends || [],
          friendsCursor: friendsRes?.next_cursor || null,
          hasMoreFriends: friendsRes?.has_more ?? false,
          hasInitialized: true,
          isLoading: false,
        });
      } catch (err) {
        console.error('Failed to load friends state:', err);
        set({ isLoading: false });
      } finally {
        inFlightFriendFetch = null;
      }
    };

    inFlightFriendFetch = runFetch();
    return inFlightFriendFetch;
  },

  // Infinite scroll: Loads next batch of friends
  fetchMoreFriends: async () => {
    const { friendsCursor, hasMoreFriends, isLoadingMoreFriends, acceptedFriends } = get();
    if (!hasMoreFriends || !friendsCursor || isLoadingMoreFriends) return;

    try {
      set({ isLoadingMoreFriends: true });
      const res = await apiGet<{
        friends: AcceptedFriend[];
        next_cursor: string | null;
        has_more: boolean;
      }>(`/api/friends?cursor=${encodeURIComponent(friendsCursor)}&limit=20`);

      if (res?.friends) {
        syncFriendsMetaToChatStore(res.friends);
        set({
          acceptedFriends: [...acceptedFriends, ...res.friends],
          friendsCursor: res.next_cursor || null,
          hasMoreFriends: res.has_more ?? false,
          isLoadingMoreFriends: false,
        });
      } else {
        set({ isLoadingMoreFriends: false });
      }
    } catch (err) {
      console.error('Failed to load more friends:', err);
      set({ isLoadingMoreFriends: false });
    }
  },

  // Accept request: updates RAM state instantly (optimistic update)
  acceptFriendRequest: async (friendshipId: string) => {
    try {
      await apiSend('POST', '/api/friends/accept', { friendship_id: friendshipId });

      // Move from pending to accepted in memory without hitting API again!
      set((state) => {
        const acceptedReq = state.pendingRequests.find(
          (r) => r.friendship_id === friendshipId
        );
        const remainingPending = state.pendingRequests.filter(
          (r) => r.friendship_id !== friendshipId
        );

        const newAccepted: AcceptedFriend[] = acceptedReq
          ? [
              {
                ...(state.acceptedFriends.find((f) => f.friend.id === acceptedReq.sender.id) || {}),
                friendship_id: acceptedReq.friendship_id,
                friends_since: new Date().toISOString(),
                is_unfriended: false,
                friend: acceptedReq.sender,
              },
              ...state.acceptedFriends.filter((f) => f.friend.id !== acceptedReq.sender.id),
            ]
          : state.acceptedFriends;

        return {
          pendingRequests: remainingPending,
          acceptedFriends: newAccepted,
        };
      });

      playFriendRequestAcceptedSound();
      return true;
    } catch (err) {
      console.error('Failed to accept friend request:', err);
      return false;
    }
  },

  // WebSocket Live Push Handlers: Called when real-time socket events arrive!
  addPendingRequestFromSocket: (req) => {
    set((state) => ({
      pendingRequests: [req, ...state.pendingRequests],
    }));
  },

  removePendingRequestFromSocket: (friendshipId, senderId) => {
    set((state) => ({
      pendingRequests: state.pendingRequests.filter(
        (r) => r.friendship_id !== friendshipId && (!senderId || r.sender.id !== senderId)
      ),
    }));
  },

  addAcceptedFriendFromSocket: (friend) => {
    set((state) => {
      const existing = state.acceptedFriends.find((f) => f.friend.id === friend.friend.id);
      const merged: AcceptedFriend = existing
        ? {
            ...existing,
            ...friend,
            is_unfriended: false,
            conversation_id: friend.conversation_id ?? existing.conversation_id,
          }
        : { ...friend, is_unfriended: false };
      return {
        acceptedFriends: [
          merged,
          ...state.acceptedFriends.filter((f) => f.friend.id !== friend.friend.id),
        ],
        selectedFriend:
          state.selectedFriend?.friend.id === friend.friend.id ? merged : state.selectedFriend,
      };
    });
  },

  upsertAcceptedFriend: (friend) => {
    syncFriendsMetaToChatStore([friend]);
    set((state) => {
      const exists = state.acceptedFriends.some((f) => f.friend.id === friend.friend.id);
      if (exists) {
        return {
          acceptedFriends: state.acceptedFriends.map((f) =>
            f.friend.id === friend.friend.id ? { ...f, ...friend } : f
          ),
        };
      }
      return {
        acceptedFriends: [friend, ...state.acceptedFriends],
      };
    });
  },

  setInitialPresence: (userIds) => {
    set({ onlineUserIds: userIds });
  },

  setUserPresence: (userId, status) => {
    set((state) => {
      if (status === 'online') {
        if (state.onlineUserIds.includes(userId)) return state;
        return { onlineUserIds: [...state.onlineUserIds, userId] };
      } else {
        return { onlineUserIds: state.onlineUserIds.filter((id) => id !== userId) };
      }
    });
  },

  bumpFriendToTop: (friendId: string, timestamp?: string) => {
    set((state) => {
      const idx = state.acceptedFriends.findIndex((f) => f.friend.id === friendId);
      if (idx === -1) return state;

      const target = { ...state.acceptedFriends[idx] };
      if (timestamp) {
        target.last_message_at = timestamp;
      }
      const others = state.acceptedFriends.filter((f) => f.friend.id !== friendId);
      return {
        acceptedFriends: [target, ...others],
      };
    });
  },

  updateFriendNickname: async (friendId: string, nickname: string | null) => {
    try {
      const trimmed = nickname?.trim() || null;
      await apiSend('PATCH', '/api/friends/nickname', {
        friend_id: friendId,
        nickname: trimmed,
      });

      set((state) => ({
        acceptedFriends: state.acceptedFriends.map((f) =>
          f.friend.id === friendId
            ? { ...f, friend: { ...f.friend, nickname: trimmed } }
            : f
        ),
        selectedFriend:
          state.selectedFriend?.friend.id === friendId
            ? {
                ...state.selectedFriend,
                friend: { ...state.selectedFriend.friend, nickname: trimmed },
              }
            : state.selectedFriend,
      }));
      return true;
    } catch (err) {
      console.error('Failed to update friend nickname:', err);
      return false;
    }
  },

  setFriendNicknameForMe: (friendId: string, nickname: string | null) => {
    set((state) => ({
      acceptedFriends: state.acceptedFriends.map((f) =>
        f.friend.id === friendId
          ? { ...f, friend: { ...f.friend, nickname_for_me: nickname } }
          : f
      ),
      selectedFriend:
        state.selectedFriend?.friend.id === friendId
          ? {
              ...state.selectedFriend,
              friend: { ...state.selectedFriend.friend, nickname_for_me: nickname },
            }
          : state.selectedFriend,
    }));
  },

  setFriendMuteState: (friendId: string, isMuted: boolean, mutedUntil: string | null) => {
    set((state) => ({
      acceptedFriends: state.acceptedFriends.map((f) =>
        f.friend.id === friendId
          ? { ...f, is_muted: isMuted, muted_until: mutedUntil }
          : f
      ),
      selectedFriend:
        state.selectedFriend?.friend.id === friendId
          ? { ...state.selectedFriend, is_muted: isMuted, muted_until: mutedUntil }
          : state.selectedFriend,
    }));
  },

  clearFriendLastMessageAt: (friendId: string) => {
    set((state) => ({
      acceptedFriends: state.acceptedFriends.map((f) =>
        f.friend.id === friendId
          ? { ...f, last_message_at: null, unread_count: 0 }
          : f
      ),
    }));
  },

  applyUserPrivacyUpdate: (payload) => {
    set((state) => {
      const nextOnline = payload.show_online_status === false
        ? state.onlineUserIds.filter((id) => id !== payload.user_id)
        : payload.show_online_status === true
        ? state.onlineUserIds.includes(payload.user_id)
          ? state.onlineUserIds
          : [...state.onlineUserIds, payload.user_id]
        : state.onlineUserIds;

      const updateFriendObj = (f: AcceptedFriend): AcceptedFriend => {
        if (f.friend.id !== payload.user_id) return f;
        const nextAvatar =
          payload.avatar_visibility === 'nobody' ||
          (payload.avatar_visibility === 'friends' && f.is_unfriended)
            ? null
            : payload.avatar_url !== undefined
            ? payload.avatar_url
            : f.friend.avatar_url;
        const nextLastSeen =
          payload.show_last_seen === false
            ? null
            : payload.last_seen_at !== undefined
            ? payload.last_seen_at
            : f.friend.last_seen_at;
        return {
          ...f,
          friend: {
            ...f.friend,
            avatar_url: nextAvatar,
            last_seen_at: nextLastSeen,
          },
        };
      };

      return {
        onlineUserIds: nextOnline,
        acceptedFriends: state.acceptedFriends.map(updateFriendObj),
        selectedFriend: state.selectedFriend ? updateFriendObj(state.selectedFriend) : null,
      };
    });
  },

  removeFriendLocally: (friendId: string) => {
    set((state) => ({
      acceptedFriends: state.acceptedFriends.map((f) =>
        f.friend.id === friendId ? { ...f, is_unfriended: true } : f
      ),
      selectedFriend:
        state.selectedFriend?.friend.id === friendId
          ? { ...state.selectedFriend, is_unfriended: true }
          : state.selectedFriend,
    }));
  },

  removeFriend: async (friendId: string) => {
    try {
      await apiSend('DELETE', `/api/friends/${friendId}`);
      get().removeFriendLocally(friendId);
      return true;
    } catch (err) {
      console.error('Failed to remove friend:', err);
      return false;
    }
  },
}));
