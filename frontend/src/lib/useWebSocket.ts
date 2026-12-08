import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { getAuthToken, getWsBaseUrl } from '@/lib/api';
import { useAuthStore } from '@/store/useAuthStore';
import { useFriendStore } from '@/store/useFriendStore';
import { useChatStore, isFriendCurrentlyMuted } from '@/store/useChatStore';
import { useCallStore } from '@/store/useCallStore';
import { useGroupStore } from '@/store/useGroupStore';
import {
  playFriendRequestAcceptedSound,
  playFriendRequestReceivedSound,
  playMessageReceivedSound,
} from '@/lib/sounds';

// Module-level active socket reference for ultra-fast ephemeral events (typing indicators)
let activeWsSocket: WebSocket | null = null;

export function sendWsTyping(
  recipientId: string,
  conversationId: string,
  isTyping: boolean
) {
  if (activeWsSocket && activeWsSocket.readyState === WebSocket.OPEN) {
    activeWsSocket.send(
      JSON.stringify({
        type: 'TYPING',
        recipient_id: recipientId,
        conversation_id: conversationId,
        is_typing: isTyping,
      })
    );
  }
}

export function sendWsCallSignal(
  recipientId: string,
  conversationId: string,
  signalType: string,
  callType: 'audio' | 'video',
  payload: unknown
) {
  if (activeWsSocket && activeWsSocket.readyState === WebSocket.OPEN) {
    activeWsSocket.send(
      JSON.stringify({
        type: 'CALL_SIGNAL',
        recipient_id: recipientId,
        conversation_id: conversationId,
        signal_type: signalType,
        call_type: callType,
        payload,
      })
    );
  }
}

export function useWebSocket() {
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const pingIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const token = useAuthStore((state) => state.token);

  useEffect(() => {
    let isDisposed = false;

    const connect = () => {
      const activeToken = token || getAuthToken();
      if (!activeToken) return;

      // Close previous socket if still lingering
      if (socketRef.current) {
        if (
          socketRef.current.readyState === WebSocket.OPEN ||
          socketRef.current.readyState === WebSocket.CONNECTING
        ) {
          return;
        }
      }

      const wsBase = getWsBaseUrl();
      const wsUrl = `${wsBase}/ws?token=${encodeURIComponent(activeToken)}`;

      try {
        const ws = new WebSocket(wsUrl);
        socketRef.current = ws;
        activeWsSocket = ws;

        ws.onopen = () => {
          console.log('⚡ LoopChat WebSocket connected!');
          const activeConvId = useChatStore.getState().activeConversationId;
          if (activeConvId) {
            useChatStore.getState().syncLatestMessages(activeConvId);
          }
          // Start 20s heartbeat keep-alive
          if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
          pingIntervalRef.current = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send('ping');
            }
          }, 20000);
        };

        ws.onmessage = (event) => {
          try {
            if (event.data === 'pong') return;
            const data = JSON.parse(event.data);

            // 1. Live Friend Request Received!
            if (data.type === 'FRIEND_REQUEST_RECEIVED' && data.request) {
              useFriendStore.getState().addPendingRequestFromSocket(data.request);
              playFriendRequestReceivedSound();
            }

            // 1b. Live Friend Request Cancelled!
            if (data.type === 'FRIEND_REQUEST_CANCELLED' && data.friendship_id) {
              useFriendStore
                .getState()
                .removePendingRequestFromSocket(data.friendship_id, data.sender_id);
            }

            // 2. Live Friend Request Accepted!
            if (data.type === 'FRIEND_REQUEST_ACCEPTED' && data.friend) {
              useFriendStore.getState().addAcceptedFriendFromSocket({
                friendship_id: 'live_' + Date.now(),
                friends_since: new Date().toISOString(),
                friend: data.friend,
              });
              playFriendRequestAcceptedSound();
            }

            // 3. Live New Message Received!
            if (data.type === 'NEW_MESSAGE' && data.message) {
              const chatState = useChatStore.getState();
              const existingMsgs = chatState.messages[data.message.conversation_id] || [];
              const alreadyExists = existingMsgs.some((m) => m.id === data.message.id);
              const myUserId = useAuthStore.getState().user?.id;

              chatState.addIncomingMessage(data.message);
              const isMutedSender = isFriendCurrentlyMuted(
                chatState.mutedFriendMap[data.message.sender_id]
              );
              if (!alreadyExists && data.message.sender_id !== myUserId && !isMutedSender) {
                playMessageReceivedSound();
              }
            }

            // 4. Live Message Reaction Received!
            if (data.type === 'MESSAGE_REACTION' && data.message_id) {
              useChatStore.getState().updateMessageReaction(
                data.conversation_id,
                data.message_id,
                data.emoji,
                data.user_id,
                data.action
              );
            }

            // 4b. Live Message Deleted for Everyone!
            if (data.type === 'MESSAGE_DELETED' && data.message_id && data.conversation_id) {
              useChatStore.getState().applyMessageDeleted(
                data.conversation_id,
                data.message_id,
                data.scope || 'everyone'
              );
            }

            // 4c. Live Message Edited!
            if (data.type === 'MESSAGE_EDITED' && data.message_id && data.conversation_id) {
              useChatStore.setState((s) => ({
                messages: {
                  ...s.messages,
                  [data.conversation_id]: (s.messages[data.conversation_id] || []).map((m) =>
                    m.id === data.message_id
                      ? { ...m, content: data.content, edited_at: data.edited_at }
                      : m
                  ),
                },
              }));
            }

            // 5. Initial Presence Snapshot Received!
            if (data.type === 'INITIAL_PRESENCE' && Array.isArray(data.online_user_ids)) {
              useFriendStore.getState().setInitialPresence(data.online_user_ids);
            }

            // 6. Real-time User Presence Changed (online / offline)!
            if (data.type === 'USER_PRESENCE' && data.user_id && data.status) {
              useFriendStore.getState().setUserPresence(data.user_id, data.status);
              if (data.status === 'offline' && data.last_seen_at) {
                useFriendStore.setState((s) => ({
                  acceptedFriends: s.acceptedFriends.map((f) =>
                    f.friend.id === data.user_id
                      ? { ...f, friend: { ...f.friend, last_seen_at: data.last_seen_at } }
                      : f
                  ),
                  selectedFriend:
                    s.selectedFriend && s.selectedFriend.friend.id === data.user_id
                      ? {
                          ...s.selectedFriend,
                          friend: { ...s.selectedFriend.friend, last_seen_at: data.last_seen_at },
                        }
                      : s.selectedFriend,
                }));
              }
            }

            // 6b. Real-time User Privacy Updated!
            if (data.type === 'USER_PRIVACY_UPDATED' && data.user_id) {
              useFriendStore.getState().applyUserPrivacyUpdate(data);
              useChatStore.setState((s) => {
                const nextMessages: typeof s.messages = {};
                for (const [cid, list] of Object.entries(s.messages)) {
                  nextMessages[cid] = list.map((m) =>
                    m.sender_id === data.user_id
                      ? {
                          ...m,
                          sender_avatar:
                            data.avatar_visibility === 'nobody' ? null : data.avatar_url ?? m.sender_avatar,
                        }
                      : m
                  );
                }
                return { messages: nextMessages };
              });
            }

            // 7. Real-time Messages Delivered (recipient came online)!
            if (data.type === 'MESSAGES_DELIVERED' && data.recipient_id) {
              useChatStore.getState().onMessagesDelivered(data.recipient_id);
            }

            // 8. Real-time Messages Read (recipient viewed chat)!
            if (data.type === 'MESSAGES_READ' && data.conversation_id) {
              useChatStore.getState().onMessagesRead(data.conversation_id);
            }

            // 9. Real-time Friend Profile Updated (avatar, profile name, bio changed live)!
            if (data.type === 'USER_PROFILE_UPDATED' && data.user_id) {
              useFriendStore.getState().updateFriendProfile(data.user_id, {
                avatar_url: data.avatar_url,
                profile_name: data.profile_name,
                bio: data.bio,
              });
            }

            // 10. Real-time Friend Nickname Given To Me!
            if (data.type === 'FRIEND_NICKNAME_UPDATED' && data.user_id) {
              useFriendStore.getState().setFriendNicknameForMe(data.user_id, data.nickname ?? null);
              if (data.nickname) {
                toast.info(`${data.by_name || 'Your friend'} set your nickname to "${data.nickname}"`);
              } else {
                toast.info(`${data.by_name || 'Your friend'} removed your nickname`);
              }
            }

            // 11. Real-time Friend Removed!
            if (data.type === 'FRIEND_REMOVED' && data.user_id) {
              useFriendStore.getState().removeFriendLocally(data.user_id);
              if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('loopchat:friend-removed', { detail: data.user_id }));
              }
            }

            // 12. Real-time Typing Indicator (Ephemeral via Redis Pub/Sub)!
            if (data.type === 'TYPING_STATUS' && data.sender_id) {
              useChatStore.getState().setTypingStatus(
                data.sender_id,
                Boolean(data.is_typing)
              );
            }

            // 13. Real-time WebRTC Call Signaling!
            if (data.type === 'CALL_SIGNAL' && data.signal_type) {
              useCallStore.getState().handleIncomingSignal(data);
            }

            // 14. Real-time Group Invites & Updates!
            if (data.type === 'GROUP_INVITE_RECEIVED' && data.invite) {
              useGroupStore.getState().addIncomingGroupInvite(data.invite);
              playFriendRequestReceivedSound();
            }

            if (data.type === 'GROUP_UPDATED') {
              useGroupStore.getState().fetchGroups();
              if (typeof window !== 'undefined' && data.group_id) {
                window.dispatchEvent(
                  new CustomEvent('loopchat:group-updated', { detail: data.group_id })
                );
              }
            }
          } catch (err) {
            console.error('Failed to parse WebSocket message:', err);
          }
        };

        ws.onclose = () => {
          if (activeWsSocket === ws) activeWsSocket = null;
          if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
          if (isDisposed) return;
          console.log('🔌 WebSocket disconnected. Reconnecting in 2s...');
          reconnectTimeoutRef.current = setTimeout(() => {
            if (!isDisposed) connect();
          }, 2000);
        };

        ws.onerror = (err) => {
          console.error('WebSocket error:', err);
          ws.close();
        };
      } catch (err) {
        console.error('Failed to initiate WebSocket connection:', err);
      }
    };

    connect();

    // Fallback sync when WebSocket cannot connect (e.g. ngrok without backend WS tunnel)
    const fallbackInterval = setInterval(() => {
      if (isDisposed) return;
      if (activeWsSocket && activeWsSocket.readyState === WebSocket.OPEN) return;
      const activeToken = token || getAuthToken();
      if (!activeToken) return;

      useFriendStore.getState().fetchInitialFriendData(true);
      const activeConvId = useChatStore.getState().activeConversationId;
      if (activeConvId) {
        useChatStore.getState().syncLatestMessages(activeConvId);
      }
    }, 5000);

    return () => {
      isDisposed = true;
      clearInterval(fallbackInterval);
      if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
    };
  }, [token]);
}
