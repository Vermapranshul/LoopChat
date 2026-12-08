import { create } from 'zustand';
import { apiGet, apiSend } from '@/lib/api';
import { useAuthStore } from '@/store/useAuthStore';
import { useFriendStore } from '@/store/useFriendStore';
import { useGroupStore } from '@/store/useGroupStore';
import { playMessageSentSound, playMessageReceivedSound } from '@/lib/sounds';

export interface MessageReaction {
  emoji: string;
  user_id: string;
}

export interface ReplyPreview {
  id: string;
  sender_id: string;
  sender_name: string;
  content: string;
  media_url?: string | null;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_name?: string;
  sender_username?: string;
  sender_avatar?: string | null;
  content: string;
  media_url?: string | null;
  status: 'sent' | 'delivered' | 'read';
  created_at: string;
  edited_at?: string | null;
  reactions?: MessageReaction[];
  deleted_for_everyone?: boolean;
  is_forwarded?: boolean;
  mentioned_user_ids?: string[];
  reply_to?: ReplyPreview | null;
}

interface Conversation {
  id: string;
  is_group: boolean;
  name: string | null;
  participant_ids: string[];
  last_message_text: string | null;
  last_message_at: string;
  created_at: string;
}

export type MuteDuration = '8h' | '1w' | 'forever';

export interface MuteStateEntry {
  isMuted: boolean;
  mutedUntil: string | null;
}

export function isFriendCurrentlyMuted(entry?: MuteStateEntry | null): boolean {
  if (!entry || !entry.isMuted) return false;
  if (!entry.mutedUntil) return true;
  return new Date(entry.mutedUntil).getTime() > Date.now();
}

interface ChatState {
  activeConversationId: string | null;
  activeRecipientId: string | null;
  friendToConvMap: Record<string, string>;
  unreadCounts: Record<string, number>;
  messages: Record<string, ChatMessage[]>;
  cursors: Record<string, string | null>;
  hasMoreMap: Record<string, boolean>;
  hasLoadedInitial: Record<string, boolean>;
  isLoadingMessages: boolean;
  isLoadingOlder: boolean;
  typingUsers: Record<string, boolean>;
  mutedFriendMap: Record<string, MuteStateEntry>;
  deletedFriendChatIds: string[];
  pinnedMessages: Record<string, { id: string; content: string; sender_name?: string } | null>;

  // Actions
  setTypingStatus: (senderId: string, isTyping: boolean) => void;
  resolveConversationId: (friendId: string) => Promise<string | null>;
  setMuteFriend: (friendId: string, isMuted: boolean, duration?: MuteDuration) => Promise<boolean>;
  markFriendChatAsRead: (friendId: string) => Promise<void>;
  clearChatForFriend: (friendId: string) => Promise<boolean>;
  deleteChatForFriend: (friendId: string) => Promise<boolean>;
  openConversationForRecipient: (recipientId: string) => Promise<string | null>;
  fetchInitialMessages: (conversationId: string) => Promise<void>;
  syncLatestMessages: (conversationId: string) => Promise<void>;
  fetchOlderMessages: (conversationId: string) => Promise<void>;
  sendMessage: (
    conversationId: string,
    content: string,
    currentUserId: string,
    mediaUrl?: string | null,
    replyTo?: ReplyPreview | null,
    isForwarded?: boolean,
    mentionedUserIds?: string[]
  ) => Promise<void>;
  markConversationAsRead: (conversationId: string, friendId?: string) => Promise<void>;
  clearUnreadForFriend: (friendId: string) => void;
  onMessagesDelivered: (recipientId: string) => void;
  onMessagesRead: (conversationId: string) => void;
  reactToMessage: (conversationId: string, messageId: string, emoji: string, currentUserId: string) => Promise<void>;
  updateMessageReaction: (
    conversationId: string,
    messageId: string,
    emoji: string,
    userId: string,
    action: 'add' | 'remove' | 'toggle'
  ) => void;
  addIncomingMessage: (msg: ChatMessage) => void;
  deleteMessage: (conversationId: string, messageId: string, scope: 'me' | 'everyone') => Promise<void>;
  applyMessageDeleted: (conversationId: string, messageId: string, scope: 'me' | 'everyone') => void;
  resetChatStore: () => void;
}

// Client-side safety timeout so "typing..." never sticks if a sender drops offline mid-sentence
const typingSafetyTimers: Record<string, ReturnType<typeof setTimeout>> = {};

export const useChatStore = create<ChatState>((set, get) => ({
  activeConversationId: null,
  activeRecipientId: null,
  friendToConvMap: {},
  unreadCounts: {},
  messages: {},
  cursors: {},
  hasMoreMap: {},
  hasLoadedInitial: {},
  isLoadingMessages: false,
  isLoadingOlder: false,
  typingUsers: {},
  mutedFriendMap: {},
  deletedFriendChatIds: [],
  pinnedMessages: {},

  setTypingStatus: (senderId: string, isTyping: boolean) => {
    if (typingSafetyTimers[senderId]) {
      clearTimeout(typingSafetyTimers[senderId]);
      delete typingSafetyTimers[senderId];
    }

    if (isTyping) {
      typingSafetyTimers[senderId] = setTimeout(() => {
        set((state) => ({
          typingUsers: { ...state.typingUsers, [senderId]: false },
        }));
        delete typingSafetyTimers[senderId];
      }, 4000);
    }

    set((state) => ({
      typingUsers: { ...state.typingUsers, [senderId]: isTyping },
    }));
  },

  resolveConversationId: async (friendId: string) => {
    const existing = get().friendToConvMap[friendId];
    if (existing) return existing;
    try {
      const res = await apiSend<{ conversation: Conversation }>(
        'POST',
        '/api/conversations/open',
        { recipient_id: friendId }
      );
      if (res?.conversation?.id) {
        const convId = res.conversation.id;
        set((state) => ({
          friendToConvMap: { ...state.friendToConvMap, [friendId]: convId },
        }));
        return convId;
      }
      return null;
    } catch (err) {
      console.error('Failed to resolve conversation:', err);
      return null;
    }
  },

  setMuteFriend: async (friendId: string, isMuted: boolean, duration: MuteDuration = 'forever') => {
    const convId = await get().resolveConversationId(friendId);
    if (!convId) return false;
    try {
      const res = await apiSend<{
        is_muted: boolean;
        muted_until: string | null;
      }>('PATCH', `/api/conversations/${convId}/mute`, {
        is_muted: isMuted,
        duration: isMuted ? duration : undefined,
      });

      const mutedUntil = res?.muted_until || null;
      const nextMuted = res?.is_muted ?? isMuted;

      set((state) => ({
        mutedFriendMap: {
          ...state.mutedFriendMap,
          [friendId]: { isMuted: nextMuted, mutedUntil },
        },
      }));
      useFriendStore.getState().setFriendMuteState(friendId, nextMuted, mutedUntil);
      return true;
    } catch (err) {
      console.error('Failed to update mute preference:', err);
      return false;
    }
  },

  markFriendChatAsRead: async (friendId: string) => {
    const convId = await get().resolveConversationId(friendId);
    if (convId) {
      await get().markConversationAsRead(convId, friendId);
    } else {
      get().clearUnreadForFriend(friendId);
    }
  },

  clearChatForFriend: async (friendId: string) => {
    const convId = await get().resolveConversationId(friendId);
    if (!convId) return false;
    try {
      await apiSend('POST', `/api/conversations/${convId}/clear`);
      get().clearUnreadForFriend(friendId);
      useFriendStore.getState().clearFriendLastMessageAt(friendId);

      set((state) => ({
        messages: { ...state.messages, [convId]: [] },
        cursors: { ...state.cursors, [convId]: null },
        hasMoreMap: { ...state.hasMoreMap, [convId]: false },
      }));
      return true;
    } catch (err) {
      console.error('Failed to clear chat:', err);
      return false;
    }
  },

  deleteChatForFriend: async (friendId: string) => {
    const convId = await get().resolveConversationId(friendId);
    if (!convId) return false;
    try {
      await apiSend('DELETE', `/api/conversations/${convId}`);
      get().clearUnreadForFriend(friendId);
      useFriendStore.getState().clearFriendLastMessageAt(friendId);

      set((state) => ({
        deletedFriendChatIds: state.deletedFriendChatIds.includes(friendId)
          ? state.deletedFriendChatIds
          : [...state.deletedFriendChatIds, friendId],
        messages: { ...state.messages, [convId]: [] },
        cursors: { ...state.cursors, [convId]: null },
        hasMoreMap: { ...state.hasMoreMap, [convId]: false },
        activeConversationId:
          state.activeRecipientId === friendId ? null : state.activeConversationId,
        activeRecipientId:
          state.activeRecipientId === friendId ? null : state.activeRecipientId,
      }));

      if (useFriendStore.getState().selectedFriend?.friend.id === friendId) {
        useFriendStore.getState().setSelectedFriend(null);
      }
      return true;
    } catch (err) {
      console.error('Failed to delete chat:', err);
      return false;
    }
  },

  resetChatStore: () => {
    Object.values(typingSafetyTimers).forEach(clearTimeout);
    set({
      activeConversationId: null,
      activeRecipientId: null,
      friendToConvMap: {},
      unreadCounts: {},
      messages: {},
      cursors: {},
      hasMoreMap: {},
      hasLoadedInitial: {},
      isLoadingMessages: false,
      isLoadingOlder: false,
      typingUsers: {},
      mutedFriendMap: {},
      deletedFriendChatIds: [],
    });
  },

  // 1. Open or find 1-on-1 direct conversation with recipient
  openConversationForRecipient: async (recipientId: string) => {
    // Unhide chat in-memory if user explicitly re-opens it
    if (get().deletedFriendChatIds.includes(recipientId)) {
      set((state) => ({
        deletedFriendChatIds: state.deletedFriendChatIds.filter((id) => id !== recipientId),
      }));
    }

    // If already currently open with this exact recipient, skip duplicate open & read requests!
    if (get().activeRecipientId === recipientId && get().activeConversationId) {
      return get().activeConversationId;
    }

    try {
      set({ isLoadingMessages: true, activeRecipientId: recipientId });
      const res = await apiSend<{ conversation: Conversation }>(
        'POST',
        '/api/conversations/open',
        { recipient_id: recipientId }
      );

      if (res?.conversation) {
        const convId = res.conversation.id;
        set((state) => ({
          activeConversationId: convId,
          friendToConvMap: {
            ...state.friendToConvMap,
            [recipientId]: convId,
          },
        }));

        // If initial history not loaded from server yet, fetch it; otherwise silently sync latest messages!
        if (!get().hasLoadedInitial[convId]) {
          await get().fetchInitialMessages(convId);
        } else {
          set({ isLoadingMessages: false });
          get().syncLatestMessages(convId);
        }

        // Clear unread badge for this recipient & mark messages read on backend
        get().clearUnreadForFriend(recipientId);
        get().markConversationAsRead(convId, recipientId);
        return convId;
      }
      set({ isLoadingMessages: false });
      return null;
    } catch (err) {
      console.error('Failed to open conversation:', err);
      set({ isLoadingMessages: false });
      return null;
    }
  },

  // 2. Fetch latest 30 messages (initial page)
  fetchInitialMessages: async (conversationId: string) => {
    try {
      set({ isLoadingMessages: true });
      const res = await apiGet<{
        messages: ChatMessage[];
        next_cursor: string | null;
        has_more: boolean;
        pinned_message?: { id: string; content: string; sender_name?: string } | null;
      }>(`/api/conversations/${conversationId}/messages?limit=30`);

      // Messages arrive in DESC order (newest first).
      // We reverse so the bottom of the chat shows the newest message!
      const dbMessages = (res?.messages || []).slice().reverse();
      const existing = get().messages[conversationId] || [];

      // Merge: keep all DB past messages, plus any live messages that arrived recently, sorted chronologically
      const dbIds = new Set(dbMessages.map((m) => m.id));
      const newlyArrived = existing.filter((m) => !dbIds.has(m.id));
      const combined = [...dbMessages, ...newlyArrived].sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );

      set((state) => ({
        messages: { ...state.messages, [conversationId]: combined },
        hasLoadedInitial: { ...state.hasLoadedInitial, [conversationId]: true },
        cursors: { ...state.cursors, [conversationId]: res?.next_cursor || null },
        hasMoreMap: {
          ...state.hasMoreMap,
          [conversationId]: Boolean(res?.has_more),
        },
        pinnedMessages: {
          ...state.pinnedMessages,
          [conversationId]: res?.pinned_message || null,
        },
        isLoadingMessages: false,
      }));
    } catch (err) {
      console.error('Failed to fetch initial messages:', err);
      set({ isLoadingMessages: false });
    }
  },

  // 2b. Silent background sync when WebSocket is disconnected (never duplicates or jumps scroll)
  syncLatestMessages: async (conversationId: string) => {
    try {
      const res = await apiGet<{
        messages: ChatMessage[];
      }>(`/api/conversations/${conversationId}/messages?limit=30`);

      const dbMessages = res?.messages || [];
      if (dbMessages.length === 0) return;

      const existing = get().messages[conversationId] || [];
      const existingMap = new Map(existing.map((m) => [m.id, m]));
      const myUserId = useAuthStore.getState().user?.id;

      let hasChanges = false;
      let hasNewIncoming = false;
      let newIncomingSenderId: string | null = null;

      for (const dbMsg of dbMessages) {
        const prev = existingMap.get(dbMsg.id);
        if (!prev) {
          existingMap.set(dbMsg.id, dbMsg);
          hasChanges = true;
          if (dbMsg.sender_id !== myUserId) {
            hasNewIncoming = true;
            newIncomingSenderId = dbMsg.sender_id;
          }
        } else if (
          prev.status !== dbMsg.status ||
          prev.deleted_for_everyone !== dbMsg.deleted_for_everyone ||
          prev.content !== dbMsg.content ||
          (prev.reactions?.length || 0) !== (dbMsg.reactions?.length || 0)
        ) {
          existingMap.set(dbMsg.id, dbMsg);
          hasChanges = true;
        }
      }

      if (!hasChanges) return;

      const merged = Array.from(existingMap.values()).sort(
        (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
      );

      set((state) => ({
        messages: { ...state.messages, [conversationId]: merged },
      }));

      if (hasNewIncoming && newIncomingSenderId) {
        const isMuted = isFriendCurrentlyMuted(get().mutedFriendMap[newIncomingSenderId]);
        if (!isMuted) {
          playMessageReceivedSound();
        }
      }
    } catch (err) {
      console.error('Failed to sync latest messages:', err);
    }
  },

  // 3. Infinite scroll UP: Load older messages
  fetchOlderMessages: async (conversationId: string) => {
    const { cursors, hasMoreMap, isLoadingOlder, messages } = get();
    const cursor = cursors[conversationId];
    const hasMore = hasMoreMap[conversationId];

    if (!hasMore || !cursor || isLoadingOlder) return;

    try {
      set({ isLoadingOlder: true });
      const res = await apiGet<{
        messages: ChatMessage[];
        next_cursor: string | null;
        has_more: boolean;
      }>(`/api/conversations/${conversationId}/messages?before=${encodeURIComponent(cursor)}&limit=30`);

      if (res?.messages && res.messages.length > 0) {
        // Prepend older messages to the top of the array
        const olderReversed = res.messages.slice().reverse();
        const currentMsgs = messages[conversationId] || [];

        set((state) => ({
          messages: {
            ...state.messages,
            [conversationId]: [...olderReversed, ...currentMsgs],
          },
          cursors: { ...state.cursors, [conversationId]: res.next_cursor },
          hasMoreMap: {
            ...state.hasMoreMap,
            [conversationId]: res.has_more,
          },
          isLoadingOlder: false,
        }));
      } else {
        set((state) => ({
          hasMoreMap: { ...state.hasMoreMap, [conversationId]: false },
          isLoadingOlder: false,
        }));
      }
    } catch (err) {
      console.error('Failed to load older messages:', err);
      set({ isLoadingOlder: false });
    }
  },

  // 4. Send Message (Optimistic UI update + REST write + Live WebSocket broadcast)
  sendMessage: async (
    conversationId: string,
    content: string,
    currentUserId: string,
    mediaUrl?: string | null,
    replyTo?: ReplyPreview | null,
    isForwarded?: boolean,
    mentionedUserIds?: string[]
  ) => {
    const tempId = 'temp_' + Date.now();
    const optimisticMsg: ChatMessage = {
      id: tempId,
      conversation_id: conversationId,
      sender_id: currentUserId,
      content,
      media_url: mediaUrl || null,
      status: 'sent',
      created_at: new Date().toISOString(),
      reply_to: replyTo || null,
      is_forwarded: Boolean(isForwarded),
      mentioned_user_ids: mentionedUserIds || [],
    };

    // Optimistically add to UI immediately (0ms delay!)
    set((state) => ({
      messages: {
        ...state.messages,
        [conversationId]: [...(state.messages[conversationId] || []), optimisticMsg],
      },
    }));
    playMessageSentSound();

    try {
      const res = await apiSend<{ message: ChatMessage }>('POST', '/api/messages', {
        conversation_id: conversationId,
        content,
        media_url: mediaUrl || null,
        reply_to_id: replyTo?.id || null,
        is_forwarded: Boolean(isForwarded),
        mentioned_user_ids: mentionedUserIds || [],
      });

      // Replace temp optimistic message with real DB message
      if (res?.message) {
        set((state) => ({
          messages: {
            ...state.messages,
            [conversationId]: (state.messages[conversationId] || []).map((m) => {
              if (m.id === tempId) {
                // If message was already marked 'read' by live WebSocket event while HTTP was in flight, keep 'read'!
                return {
                  ...res.message,
                  status: m.status === 'read' ? 'read' : res.message.status,
                };
              }
              return m;
            }),
          },
        }));

        if (get().activeRecipientId) {
          useFriendStore.getState().bumpFriendToTop(get().activeRecipientId!, res.message.created_at);
        }
      }
    } catch (err) {
      console.error('Failed to send message:', err);
    }
  },

  // 5. React to a message (Optimistic update + backend sync)
  reactToMessage: async (conversationId: string, messageId: string, emoji: string, currentUserId: string) => {
    // Optimistic toggle
    get().updateMessageReaction(conversationId, messageId, emoji, currentUserId, 'toggle');
    try {
      await apiSend('POST', '/api/messages/react', {
        message_id: messageId,
        emoji,
      });
    } catch (err) {
      console.error('Failed to react:', err);
    }
  },

  // 6. Update reaction on message
  updateMessageReaction: (
    conversationId: string,
    messageId: string,
    emoji: string,
    userId: string,
    action: 'add' | 'remove' | 'toggle'
  ) => {
    set((state) => {
      const list = state.messages[conversationId] || [];
      const updated = list.map((msg) => {
        if (msg.id !== messageId) return msg;
        const currentReactions = msg.reactions || [];
        const exists = currentReactions.some((r) => r.emoji === emoji && r.user_id === userId);

        let newReactions = [...currentReactions];
        if (action === 'toggle') {
          if (exists) {
            newReactions = newReactions.filter((r) => !(r.emoji === emoji && r.user_id === userId));
          } else {
            newReactions.push({ emoji, user_id: userId });
          }
        } else if (action === 'remove') {
          newReactions = newReactions.filter((r) => !(r.emoji === emoji && r.user_id === userId));
        } else if (action === 'add') {
          if (!exists) {
            newReactions.push({ emoji, user_id: userId });
          }
        }
        return { ...msg, reactions: newReactions };
      });

      return {
        messages: {
          ...state.messages,
          [conversationId]: updated,
        },
      };
    });
  },

  deleteMessage: async (conversationId: string, messageId: string, scope: 'me' | 'everyone') => {
    const previous = get().messages[conversationId] || [];
    get().applyMessageDeleted(conversationId, messageId, scope);
    try {
      await apiSend('DELETE', `/api/messages/${messageId}?scope=${scope}`);
    } catch (err) {
      set((state) => ({
        messages: {
          ...state.messages,
          [conversationId]: previous,
        },
      }));
      throw err;
    }
  },

  applyMessageDeleted: (conversationId: string, messageId: string, scope: 'me' | 'everyone') => {
    set((state) => {
      const list = state.messages[conversationId] || [];
      const updated =
        scope === 'me'
          ? list.filter((msg) => msg.id !== messageId)
          : list.map((msg) =>
              msg.id === messageId
                ? {
                    ...msg,
                    deleted_for_everyone: true,
                    content: 'This message was deleted',
                    media_url: null,
                    reactions: [],
                  }
                : msg
            );

      return {
        messages: {
          ...state.messages,
          [conversationId]: updated,
        },
      };
    });
  },

  // 7. Live incoming message received from WebSocket
  addIncomingMessage: (msg: ChatMessage) => {
    let shouldMarkRead = false;
    const conversationId = msg.conversation_id;
    const senderId = msg.sender_id;

    set((state) => {
      const convMsgs = state.messages[msg.conversation_id] || [];
      // Prevent duplicate if already exists
      if (convMsgs.some((m) => m.id === msg.id)) {
        return state;
      }

      // Check if user has this sender's chat or group open AND the browser window is active/focused
      const selectedFriend = useFriendStore.getState().selectedFriend;
      const selectedGroup = useGroupStore.getState().selectedGroup;
      const isGroupMsg = useGroupStore.getState().groups.some((g) => g.id === msg.conversation_id);
      const isWindowActive =
        typeof document !== 'undefined' && document.visibilityState === 'visible';
      const isCurrentlyLooking =
        (isGroupMsg
          ? selectedGroup?.id === msg.conversation_id ||
            state.activeConversationId === msg.conversation_id
          : selectedFriend?.friend.id === msg.sender_id) && isWindowActive;

      const newUnreadCounts = { ...state.unreadCounts };
      if (!isGroupMsg) {
        const prevUnread = state.unreadCounts[msg.sender_id] ?? 0;
        newUnreadCounts[msg.sender_id] = isCurrentlyLooking ? 0 : prevUnread + 1;
      }

      if (!isCurrentlyLooking) {
        if (isGroupMsg) {
          useGroupStore.setState((gs) => ({
            groups: gs.groups.map((g) =>
              g.id === msg.conversation_id
                ? {
                    ...g,
                    unread_count: (g.unread_count || 0) + 1,
                    last_message_text: msg.content,
                    last_message_at: msg.created_at,
                  }
                : g
            ),
          }));
        } else {
          useFriendStore.getState().incrementUnreadForFriend(msg.sender_id);
        }
      } else {
        shouldMarkRead = true;
      }

      // If user is currently looking at the chat, mark this incoming message 'read' in-memory immediately!
      const finalMsg: ChatMessage = isCurrentlyLooking ? { ...msg, status: 'read' } : msg;

      // Also remember conversation ID for this sender (1:1 only)
      const newFriendToConvMap = isGroupMsg
        ? state.friendToConvMap
        : {
            ...state.friendToConvMap,
            [msg.sender_id]: msg.conversation_id,
          };

      // Bump sender to the top of friends list (1:1 only)!
      if (!isGroupMsg) {
        useFriendStore.getState().bumpFriendToTop(msg.sender_id, msg.created_at);
      }

      // Restore deleted chat automatically when friend sends a new message
      const updatedDeleted = state.deletedFriendChatIds.includes(msg.sender_id)
        ? state.deletedFriendChatIds.filter((id) => id !== msg.sender_id)
        : state.deletedFriendChatIds;

      return {
        deletedFriendChatIds: updatedDeleted,
        activeConversationId: isCurrentlyLooking ? msg.conversation_id : state.activeConversationId,
        unreadCounts: newUnreadCounts,
        friendToConvMap: newFriendToConvMap,
        typingUsers: { ...state.typingUsers, [msg.sender_id]: false },
        messages: {
          ...state.messages,
          [msg.conversation_id]: [...convMsgs, finalMsg],
        },
      };
    });

    // Notify backend outside the Zustand state setter
    if (shouldMarkRead) {
      const isGroup = useGroupStore.getState().groups.some((g) => g.id === conversationId);
      get().markConversationAsRead(conversationId, isGroup ? undefined : senderId);
    }
  },

  clearUnreadForFriend: (friendId: string) => {
    set((state) => ({
      unreadCounts: {
        ...state.unreadCounts,
        [friendId]: 0,
      },
    }));
    useFriendStore.getState().clearUnreadForFriend(friendId);
  },

  // 8. Mark messages as read when opening a conversation
  markConversationAsRead: async (conversationId: string, friendId?: string) => {
    try {
      if (friendId) {
        get().clearUnreadForFriend(friendId);
      }
      const currentUserId = useAuthStore.getState().user?.id;
      // Update in-memory messages for this conversation to 'read' immediately
      // CRITICAL: ONLY mark incoming messages from the other participant as 'read'!
      // Never mark the current user's own outgoing messages as 'read' here (only recipient can do that).
      set((state) => {
        const msgs = state.messages[conversationId];
        if (!msgs) return state;
        return {
          messages: {
            ...state.messages,
            [conversationId]: msgs.map((m) =>
              m.sender_id !== currentUserId && m.status !== 'read'
                ? { ...m, status: 'read' }
                : m
            ),
          },
        };
      });
      await apiSend('POST', '/api/messages/read', { conversation_id: conversationId });
    } catch (err) {
      console.error('Failed to mark messages as read:', err);
    }
  },

  // 9. Handlers for live status updates from WebSocket
  onMessagesDelivered: (recipientId: string) => {
    set((state) => {
      const convId = state.friendToConvMap[recipientId];
      const updatedMessages: Record<string, ChatMessage[]> = { ...state.messages };
      if (convId && updatedMessages[convId]) {
        updatedMessages[convId] = updatedMessages[convId].map((m) =>
          m.status === 'sent' ? { ...m, status: 'delivered' } : m
        );
      } else {
        // Fallback: update across all conversations
        for (const [id, msgs] of Object.entries(state.messages)) {
          updatedMessages[id] = msgs.map((m) =>
            m.status === 'sent' ? { ...m, status: 'delivered' } : m
          );
        }
      }
      return { messages: updatedMessages };
    });
  },

  onMessagesRead: (conversationId: string) => {
    set((state) => {
      const msgs = state.messages[conversationId];
      if (!msgs) return state;
      return {
        messages: {
          ...state.messages,
          [conversationId]: msgs.map((m) => ({ ...m, status: 'read' })),
        },
      };
    });
  },
}));
