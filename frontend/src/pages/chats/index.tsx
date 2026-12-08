import React, { useState, useEffect, useRef, useCallback } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import {
  MessageSquare,
  Check,
  CheckCheck,
  Phone,
  Video,
  MoreVertical,
  Info,
  Pin,
  ArrowLeft,
  ArrowDown,
  Users,
  X,
  Loader2,
  BellOff,
  Bell,
  Pencil,
  Eraser,
  Trash2,
  UserMinus,
  UserPlus,
  FileText,
  MapPin,
  Music,
  ExternalLink,
  Download,
  ChevronLeft,
  ChevronRight,
  Play,
  ChevronDown,
  Forward,
  Copy,
  Reply,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiGet, apiSend } from '@/lib/api';
import { useCallStore } from '@/store/useCallStore';
import Header from '@/components/Header';
import ChatComposer from '@/components/ChatComposer';
import MobileBottomNav from '@/components/MobileBottomNav';
import FriendSearchBar from '@/components/FriendSearchBar';
import { ChatsPageSkeleton, ChatMessagesSkeleton } from '@/components/Skeletons';
import { useAuthStore } from '@/store/useAuthStore';
import { useFriendStore, AcceptedFriend } from '@/store/useFriendStore';
import { useGroupStore, GroupChat, GroupParticipant } from '@/store/useGroupStore';
import {
  useChatStore,
  ChatMessage,
  ReplyPreview,
  MuteDuration,
  isFriendCurrentlyMuted,
} from '@/store/useChatStore';
import { sendWsTyping } from '@/lib/useWebSocket';
import { wakeSounds } from '@/lib/sounds';
import { detectMessageMediaKind, downloadMediaFile } from '@/lib/uploadMedia';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

function getLocalDateKey(isoDate: string): string {
  const d = new Date(isoDate);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatChatDateDivider(isoDate: string): string {
  const d = new Date(isoDate);
  const now = new Date();

  const targetMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diffDays = Math.round((todayMidnight - targetMidnight) / (1000 * 60 * 60 * 24));

  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';

  return d.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

type ClubCategory = 'media-grid' | 'audio-group' | 'doc-group' | 'single';

interface ClubbedChatItem {
  kind: ClubCategory;
  messages: ChatMessage[];
}

function getClubCategory(msg: ChatMessage): ClubCategory {
  if (!msg.media_url) return 'single';
  const kind = detectMessageMediaKind(msg.media_url, msg.content);
  if ((kind === 'image' || kind === 'video') && (msg.content === '📷 Photo' || msg.content === '🎥 Video')) {
    return 'media-grid';
  }
  if (kind === 'audio' && msg.content.startsWith('🎵 ')) {
    return 'audio-group';
  }
  if (kind === 'document' && msg.content.startsWith('📄 ')) {
    return 'doc-group';
  }
  return 'single';
}

function clubMessages(messages: ChatMessage[]): ClubbedChatItem[] {
  const result: ClubbedChatItem[] = [];
  for (const msg of messages) {
    const cat = getClubCategory(msg);
    const prev = result[result.length - 1];
    if (
      prev &&
      cat !== 'single' &&
      prev.kind === cat &&
      prev.messages[0].sender_id === msg.sender_id
    ) {
      prev.messages.push(msg);
    } else {
      result.push({ kind: cat, messages: [msg] });
    }
  }
  return result.map((item) =>
    item.messages.length === 1 ? { ...item, kind: 'single' } : item
  );
}

export default function ChatsPage() {
  const router = useRouter();
  const { user, isLoading: isAuthLoading } = useAuthStore();
  const {
    acceptedFriends,
    selectedFriend,
    setSelectedFriend,
    hasMoreFriends,
    isLoadingMoreFriends,
    fetchMoreFriends,
    onlineUserIds,
    updateFriendNickname,
    removeFriend,
  } = useFriendStore();

  const {
    activeConversationId,
    messages: chatMessagesMap,
    friendToConvMap,
    unreadCounts,
    hasMoreMap,
    isLoadingMessages,
    isLoadingOlder,
    openConversationForRecipient,
    clearUnreadForFriend,
    markConversationAsRead,
    fetchOlderMessages,
    sendMessage,
    reactToMessage,
    deleteMessage,
    typingUsers,
    mutedFriendMap,
    deletedFriendChatIds,
    pinnedMessages,
    setMuteFriend,
    markFriendChatAsRead,
    clearChatForFriend,
    deleteChatForFriend,
  } = useChatStore();

  const hasMissedCallBadge = useCallStore((s) => s.hasMissedCallBadge);

  const {
    groups,
    selectedGroup,
    setSelectedGroup,
    fetchGroups,
    createGroup,
  } = useGroupStore();

  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupMemberIds, setNewGroupMemberIds] = useState<string[]>([]);
  const [newGroupUserSearch, setNewGroupUserSearch] = useState('');
  const [newGroupSearchResults, setNewGroupSearchResults] = useState<
    Array<{ id: string; username: string; profile_name: string }>
  >([]);
  const [isCreatingGroup, setIsCreatingGroup] = useState(false);
  const [activeGroupParticipants, setActiveGroupParticipants] = useState<GroupParticipant[]>([]);
  const [groupMenuState, setGroupMenuState] = useState<{
    groupItem: GroupChat;
    top: number;
    left: number;
  } | null>(null);
  const [groupNicknameTarget, setGroupNicknameTarget] = useState<GroupChat | null>(null);
  const [editingMessage, setEditingMessage] = useState<{ id: string; content: string } | null>(null);
  const [messageInfoModal, setMessageInfoModal] = useState<{
    content: string;
    read_by: Array<{ id: string; username: string; profile_name: string; avatar_url?: string | null; read_at?: string | null }>;
    not_read_by: Array<{ id: string; username: string; profile_name: string; avatar_url?: string | null }>;
  } | null>(null);

  const openGroupActionMenu = useCallback((groupItem: GroupChat, rect: DOMRect) => {
    const menuWidth = 212;
    const menuHeight = 290;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    const left = Math.max(8, Math.min(rect.right - menuWidth, vw - menuWidth - 8));
    const top = Math.max(8, Math.min(rect.bottom + 6, vh - menuHeight - 8));
    setGroupMenuState({ groupItem, top, left });
  }, []);
  const [mobileViewportHeight, setMobileViewportHeight] = useState<number | null>(null);

  const [mobileReactionMsgId, setMobileReactionMsgId] = useState<string | null>(null);
  const [desktopMsgMenuId, setDesktopMsgMenuId] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ReplyPreview | null>(null);
  const [swipingMsgId, setSwipingMsgId] = useState<string | null>(null);
  const [swipeOffsetX, setSwipeOffsetX] = useState<number>(0);
  const swipeTouchStartRef = useRef<{ x: number; y: number; msg: ChatMessage } | null>(null);
  const [selectionMode, setSelectionMode] = useState<{
    type: 'forward' | 'delete';
    selectedIds: string[];
  } | null>(null);
  const [forwardMessagesList, setForwardMessagesList] = useState<ChatMessage[]>([]);
  const [selectedForwardFriendIds, setSelectedForwardFriendIds] = useState<string[]>([]);
  const [forwardSearch, setForwardSearch] = useState('');
  const [isCallHistoryOpen, setIsCallHistoryOpen] = useState(false);
  const [callHistory, setCallHistory] = useState<
    Array<{
      id: string;
      conversation_id: string;
      is_outgoing: boolean;
      call_type: 'audio' | 'video';
      status: string;
      duration_seconds: number;
      started_at: string;
      peer?: {
        id: string;
        username: string;
        profile_name: string;
        avatar_url?: string | null;
      } | null;
    }>
  >([]);
  const [isLoadingCallHistory, setIsLoadingCallHistory] = useState(false);
  const [isForwarding, setIsForwarding] = useState(false);
  const [hasNewMessageBelow, setHasNewMessageBelow] = useState(false);
  const [isScrolledUp, setIsScrolledUp] = useState(false);
  const [mediaCarousel, setMediaCarousel] = useState<{
    items: Array<{ url: string; kind: 'image' | 'video'; name?: string }>;
    index: number;
  } | null>(null);

  const [chatMenuState, setChatMenuState] = useState<{
    friendItem: AcceptedFriend;
    top: number;
    left: number;
    viaLongPress: boolean;
  } | null>(null);
  const [muteModalFriend, setMuteModalFriend] = useState<AcceptedFriend | null>(null);
  const [muteDuration, setMuteDuration] = useState<MuteDuration>('8h');
  const [isSavingMute, setIsSavingMute] = useState(false);
  const [nicknameModalFriend, setNicknameModalFriend] = useState<AcceptedFriend | null>(null);
  const [nicknameInput, setNicknameInput] = useState('');
  const [isSavingNickname, setIsSavingNickname] = useState(false);
  const [confirmChatAction, setConfirmChatAction] = useState<{
    type: 'clear' | 'delete' | 'remove';
    friendItem: AcceptedFriend;
  } | null>(null);
  const [isProcessingChatAction, setIsProcessingChatAction] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const lastMessageIdRef = useRef<string | null>(null);
  const prevConvIdRef = useRef<string | null>(null);
  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const chatRowLongPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const chatRowLongPressTriggeredRef = useRef<boolean>(false);
  const chatTouchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const chatSwipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const hasRestoredUrlChatRef = useRef<boolean>(false);

  // Redirect if not authenticated
  useEffect(() => {
    if (!isAuthLoading && !user) {
      router.push('/login');
    }
  }, [isAuthLoading, user, router]);

  // Ensure friends & unread counts are hydrated once (no redundant re-fetch on route back to /chats)
  useEffect(() => {
    const q = newGroupUserSearch.trim();
    if (q.length < 2) {
      setNewGroupSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiGet<{
          users: Array<{ id: string; username: string; profile_name: string }>;
        }>(`/api/users/search?q=${encodeURIComponent(q)}`);
        setNewGroupSearchResults(res?.users || []);
      } catch {
        setNewGroupSearchResults([]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [newGroupUserSearch]);

  useEffect(() => {
    if (user?.id) {
      useFriendStore.getState().fetchInitialFriendData();
      fetchGroups();
    }
  }, [user?.id, fetchGroups]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const handleViewportResize = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      if (window.innerWidth < 768) {
        setMobileViewportHeight(vv.height);
        window.scrollTo(0, 0);
      } else {
        setMobileViewportHeight(null);
      }
      if (isNearBottomRef.current) {
        setTimeout(() => {
          messagesContainerRef.current?.scrollTo({
            top: messagesContainerRef.current.scrollHeight,
            behavior: 'auto',
          });
        }, 50);
      }
    };
    handleViewportResize();
    window.visualViewport.addEventListener('resize', handleViewportResize);
    window.visualViewport.addEventListener('scroll', handleViewportResize);
    return () => {
      window.visualViewport?.removeEventListener('resize', handleViewportResize);
      window.visualViewport?.removeEventListener('scroll', handleViewportResize);
    };
  }, []);

  const blurActiveInput = useCallback(() => {
    if (
      typeof document !== 'undefined' &&
      (document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement)
    ) {
      document.activeElement.blur();
    }
  }, []);

  const triggerReplyForMessage = useCallback(
    (msg: ChatMessage) => {
      if (msg.deleted_for_everyone) return;
      const senderLabel =
        msg.sender_id === user?.id
          ? user?.profile_name || user?.username || 'You'
          : selectedFriend?.friend.nickname ||
            selectedFriend?.friend.profile_name ||
            msg.sender_name ||
            'Friend';
      setDesktopMsgMenuId(null);
      setMobileReactionMsgId(null);
      setReplyingTo({
        id: msg.id,
        sender_id: msg.sender_id,
        sender_name: senderLabel,
        content: msg.content,
        media_url: msg.media_url,
      });
    },
    [user, selectedFriend]
  );

  const handleSelectGroup = useCallback(
    async (group: GroupChat) => {
      wakeSounds(true);
      if (
        useGroupStore.getState().selectedGroup?.id === group.id &&
        useChatStore.getState().activeConversationId === group.id
      ) {
        return;
      }
      blurActiveInput();
      setSelectedFriend(null);
      setSelectedGroup(group);
      useChatStore.setState({ activeConversationId: group.id, activeRecipientId: null });
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', `/chats?group=${encodeURIComponent(group.id)}`);
      }
      if (!useChatStore.getState().hasLoadedInitial[group.id]) {
        await useChatStore.getState().fetchInitialMessages(group.id);
      } else {
        useChatStore.getState().syncLatestMessages(group.id);
      }
      useChatStore.getState().markConversationAsRead(group.id);
      useGroupStore.setState((s) => ({
        groups: s.groups.map((g) => (g.id === group.id ? { ...g, unread_count: 0 } : g)),
      }));
      try {
        const res = await apiGet<{ group: { participants: GroupParticipant[] } }>(
          `/api/groups/${group.id}`
        );
        setActiveGroupParticipants(res?.group?.participants || []);
      } catch {
        setActiveGroupParticipants([]);
      }
    },
    [blurActiveInput, setSelectedFriend, setSelectedGroup]
  );

  useEffect(() => {
    if (!router.isReady) return;
    if (router.query.createGroup === '1') {
      setIsCreateGroupOpen(true);
      router.replace('/chats', undefined, { shallow: true });
    } else if (typeof router.query.group === 'string' && groups.length > 0) {
      const targetGroup = groups.find((g) => g.id === router.query.group);
      if (targetGroup && useGroupStore.getState().selectedGroup?.id !== targetGroup.id) {
        handleSelectGroup(targetGroup);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady, router.query.createGroup, router.query.group, groups, handleSelectGroup]);

  // Open a friend's chat and push browser history entry so mobile back-swipe returns to contacts instead of closing tab
  const handleSelectFriend = useCallback(
    (friendItem: typeof acceptedFriends[number]) => {
      wakeSounds(true);
      if (selectedFriend?.friend.id === friendItem.friend.id) return;
      blurActiveInput();
      setSelectedGroup(null);
      setActiveGroupParticipants([]);
      setSelectedFriend(friendItem);
      clearUnreadForFriend(friendItem.friend.id);
      if (typeof window !== 'undefined') {
        const nextUrl = `/chats?chat=${encodeURIComponent(friendItem.friend.username)}`;
        if (window.location.pathname + window.location.search !== nextUrl) {
          window.history.pushState({ chatOpen: friendItem.friend.username }, '', nextUrl);
        }
      }
    },
    [selectedFriend, setSelectedFriend, clearUnreadForFriend, blurActiveInput]
  );

  // Close active chat (returns to contacts list)
  const handleBackToContacts = useCallback(() => {
    blurActiveInput();
    if (selectedFriend && activeConversationId) {
      sendWsTyping(selectedFriend.friend.id, activeConversationId, false);
    }

    setSelectedFriend(null);
    setSelectedGroup(null);
    setActiveGroupParticipants([]);
    useChatStore.setState({ activeConversationId: null, activeRecipientId: null });

    if (typeof window !== 'undefined' && window.location.search.includes('chat=')) {
      window.history.back();
    }
  }, [selectedFriend, activeConversationId, setSelectedFriend, blurActiveInput]);

  // Listen for browser back button / mobile edge-swipe Back (popstate)
  useEffect(() => {
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      const chatUser = params.get('chat');
      if (!chatUser) {
        setSelectedFriend(null);
        useChatStore.setState({ activeConversationId: null, activeRecipientId: null });
      } else {
        const match = useFriendStore
          .getState()
          .acceptedFriends.find((f) => f.friend.username.toLowerCase() === chatUser.toLowerCase());
        if (match) {
          setSelectedFriend(match);
        }
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [setSelectedFriend]);

  // Sync missed messages & mark active conversation as read whenever window gains focus or becomes visible
  useEffect(() => {
    const handleFocusOrVisible = async () => {
      if (document.visibilityState === 'visible' && activeConversationId) {
        await useChatStore.getState().syncLatestMessages(activeConversationId);
        markConversationAsRead(activeConversationId);
      }
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [activeConversationId, markConversationAsRead]);

  // Restore ?chat=<username> ONCE on initial hydration (never re-open after Back/Delete/Remove)
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      hasRestoredUrlChatRef.current ||
      acceptedFriends.length === 0
    ) {
      return;
    }
    hasRestoredUrlChatRef.current = true;
    if (selectedFriend) return;

    const chatUser = new URLSearchParams(window.location.search).get('chat');
    if (chatUser) {
      const match = acceptedFriends.find(
        (f) =>
          f.friend.username.toLowerCase() === chatUser.toLowerCase() &&
          !deletedFriendChatIds.includes(f.friend.id)
      );
      if (match) {
        setSelectedGroup(null);
        setSelectedFriend(match);
      }
    }
  }, [acceptedFriends, selectedFriend, deletedFriendChatIds, setSelectedFriend]);

  // When a friend is selected, open their conversation & fetch past history!
  useEffect(() => {
    setReplyingTo(null);
    setSelectionMode(null);
    setDesktopMsgMenuId(null);
    setMobileReactionMsgId(null);
    if (selectedFriend) {
      openConversationForRecipient(selectedFriend.friend.id);
      clearUnreadForFriend(selectedFriend.friend.id);
    }
  }, [selectedFriend, openConversationForRecipient, clearUnreadForFriend]);

  const activeMessages = activeConversationId
    ? chatMessagesMap[activeConversationId] || []
    : [];
  const hasMoreMessages = activeConversationId
    ? !!hasMoreMap[activeConversationId]
    : false;

  // Scroll helper: snaps immediately on open, smooth scrolls on new messages
  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    if (messagesContainerRef.current) {
      messagesContainerRef.current.scrollTo({
        top: messagesContainerRef.current.scrollHeight,
        behavior,
      });
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior });
    }
  }, []);

  // Instant snap to bottom whenever a conversation is opened or finishes loading
  useEffect(() => {
    if (!isLoadingMessages && activeConversationId) {
      isNearBottomRef.current = true;
      setIsScrolledUp(false);
      setHasNewMessageBelow(false);
      scrollToBottom('auto');
      const raf = requestAnimationFrame(() => scrollToBottom('auto'));
      const timer = setTimeout(() => {
        scrollToBottom('auto');
      }, 120);
      return () => {
        cancelAnimationFrame(raf);
        clearTimeout(timer);
      };
    }
  }, [activeConversationId, isLoadingMessages, scrollToBottom]);

  // Smooth scroll ONLY when user is near the bottom (or sends a message).
  // If scrolled up reading older history, keep scroll position and surface a "New message" toast + pill.
  const isSelectedFriendTyping = selectedFriend
    ? Boolean(typingUsers[selectedFriend.friend.id])
    : false;

  useEffect(() => {
    if (isLoadingMessages || !activeConversationId) {
      lastMessageIdRef.current = null;
      return;
    }

    const lastMsg = activeMessages[activeMessages.length - 1];
    const currentLastId = lastMsg?.id ?? null;

    if (prevConvIdRef.current !== activeConversationId) {
      prevConvIdRef.current = activeConversationId;
      lastMessageIdRef.current = currentLastId;
      isNearBottomRef.current = true;
      setIsScrolledUp(false);
      setHasNewMessageBelow(false);
      return;
    }

    const isNewBottomMessage =
      currentLastId !== null && currentLastId !== lastMessageIdRef.current;
    lastMessageIdRef.current = currentLastId;

    if (isLoadingOlder) return;

    if (isNewBottomMessage) {
      const isMyOwnMessage = Boolean(lastMsg && user && lastMsg.sender_id === user.id);
      if (isMyOwnMessage || isNearBottomRef.current) {
        isNearBottomRef.current = true;
        setIsScrolledUp(false);
        setHasNewMessageBelow(false);
        scrollToBottom('smooth');
      } else {
        setHasNewMessageBelow(true);
      }
      return;
    }

    if (isSelectedFriendTyping && isNearBottomRef.current) {
      scrollToBottom('smooth');
      const t1 = setTimeout(() => scrollToBottom('smooth'), 180);
      const t2 = setTimeout(() => scrollToBottom('smooth'), 520);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
  }, [
    activeConversationId,
    activeMessages,
    isLoadingOlder,
    isLoadingMessages,
    isSelectedFriendTyping,
    scrollToBottom,
    user,
  ]);

  // Helper to mark active chat messages as read ONLY when user is actively viewing and focused
  const syncReadIfActive = useCallback(() => {
    if (
      selectedFriend &&
      activeConversationId &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      Boolean(document.hasFocus && document.hasFocus())
    ) {
      const msgs = chatMessagesMap[activeConversationId] || [];
      const hasUnreadIncoming = msgs.some(
        (m) => m.sender_id === selectedFriend.friend.id && m.status !== 'read'
      );
      if (hasUnreadIncoming) {
        markConversationAsRead(activeConversationId, selectedFriend.friend.id);
      }
    }
  }, [selectedFriend, activeConversationId, chatMessagesMap, markConversationAsRead]);

  // Sync on new incoming messages only if user is actively looking
  useEffect(() => {
    syncReadIfActive();
  }, [activeMessages.length, syncReadIfActive]);

  // Sync read status when user focuses the browser window, clicks into the chat, or returns to tab
  useEffect(() => {
    const handleActivity = () => {
      syncReadIfActive();
    };
    window.addEventListener('focus', handleActivity);
    window.addEventListener('click', handleActivity);
    document.addEventListener('visibilitychange', handleActivity);
    return () => {
      window.removeEventListener('focus', handleActivity);
      window.removeEventListener('click', handleActivity);
      document.removeEventListener('visibilitychange', handleActivity);
    };
  }, [syncReadIfActive]);

  // Track bottom proximity for smart scroll lock & Infinite Scroll UP for older messages
  const handleScrollMessages = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const distanceFromBottom = target.scrollHeight - target.scrollTop - target.clientHeight;
    const isNearBottom = distanceFromBottom < 120;
    isNearBottomRef.current = isNearBottom;
    setIsScrolledUp(!isNearBottom);
    if (isNearBottom && hasNewMessageBelow) {
      setHasNewMessageBelow(false);
    }

    if (
      target.scrollTop < 60 &&
      activeConversationId &&
      hasMoreMessages &&
      !isLoadingOlder
    ) {
      const prevScrollHeight = target.scrollHeight;
      fetchOlderMessages(activeConversationId).then(() => {
        requestAnimationFrame(() => {
          target.scrollTop = target.scrollHeight - prevScrollHeight;
        });
      });
    }
  };

  // Infinite Scroll DOWN: Load more friends in sidebar
  const handleScrollFriends = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const isAtBottom =
      target.scrollHeight - target.scrollTop <= target.clientHeight + 60;
    if (isAtBottom && hasMoreFriends && !isLoadingMoreFriends) {
      fetchMoreFriends();
    }
  };

  // Filter out deleted chats and sort newest activity first
  const filteredFriends = [...acceptedFriends]
    .filter((f) => !deletedFriendChatIds.includes(f.friend.id))
    .sort((a, b) => {
      // 1. Contacts with messages always rank above contacts with no messages
      if (a.last_message_at && b.last_message_at) {
        return new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime();
      }
      if (a.last_message_at && !b.last_message_at) return -1;
      if (!a.last_message_at && b.last_message_at) return 1;

      // 2. Neither has messages yet: order by when they were added
      const timeA = new Date(a.friends_since).getTime();
      const timeB = new Date(b.friends_since).getTime();
      return timeB - timeA;
    });

  // Open 3-dots / tap-hold chat actions dropdown anchored cleanly inside viewport
  const openChatActionMenu = useCallback(
    (friendItem: AcceptedFriend, anchorRect: DOMRect, viaLongPress = false) => {
      if (typeof window === 'undefined') return;
      const menuWidth = 212;
      const menuHeight = 264;
      const openUpwards = anchorRect.bottom + menuHeight > window.innerHeight - 16;
      const top = openUpwards
        ? Math.max(12, anchorRect.top - menuHeight - 6)
        : anchorRect.bottom + 6;
      const left = Math.min(
        Math.max(12, anchorRect.right - menuWidth),
        window.innerWidth - menuWidth - 12
      );
      setChatMenuState({ friendItem, top, left, viaLongPress });
    },
    []
  );

  // Close chat actions dropdown on Escape key
  useEffect(() => {
    if (!chatMenuState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setChatMenuState(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chatMenuState]);

  const handleChatRowTouchStart = (
    e: React.TouchEvent<HTMLDivElement>,
    friendItem: AcceptedFriend
  ) => {
    if (e.touches.length !== 1) return;
    const targetEl = e.currentTarget;
    chatRowLongPressTriggeredRef.current = false;
    chatTouchStartPosRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
    if (chatRowLongPressTimerRef.current) clearTimeout(chatRowLongPressTimerRef.current);

    chatRowLongPressTimerRef.current = setTimeout(() => {
      chatRowLongPressTriggeredRef.current = true;
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(15);
      }
      openChatActionMenu(friendItem, targetEl.getBoundingClientRect(), true);
    }, 380);
  };

  const handleChatRowTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!chatTouchStartPosRef.current || e.touches.length !== 1) return;
    const dx = Math.abs(e.touches[0].clientX - chatTouchStartPosRef.current.x);
    const dy = Math.abs(e.touches[0].clientY - chatTouchStartPosRef.current.y);
    if (dx > 10 || dy > 10) {
      if (chatRowLongPressTimerRef.current) clearTimeout(chatRowLongPressTimerRef.current);
    }
  };

  const handleChatRowTouchEnd = () => {
    if (chatRowLongPressTimerRef.current) {
      clearTimeout(chatRowLongPressTimerRef.current);
      chatRowLongPressTimerRef.current = null;
    }
    chatTouchStartPosRef.current = null;
  };

  const handleSaveChatNickname = async (e: React.FormEvent, clear = false) => {
    e.preventDefault();
    if (!nicknameModalFriend) return;
    setIsSavingNickname(true);
    try {
      const targetName = clear ? null : nicknameInput.trim() || null;
      const ok = await updateFriendNickname(nicknameModalFriend.friend.id, targetName);
      if (ok) {
        toast.success(targetName ? `Nickname updated to "${targetName}"` : 'Nickname removed');
        setNicknameModalFriend(null);
      } else {
        toast.error('Failed to update nickname');
      }
    } finally {
      setIsSavingNickname(false);
    }
  };

  const handleConfirmMute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!muteModalFriend) return;
    const displayName = muteModalFriend.friend.nickname || muteModalFriend.friend.profile_name;
    setIsSavingMute(true);
    try {
      const ok = await setMuteFriend(muteModalFriend.friend.id, true, muteDuration);
      if (ok) {
        const label =
          muteDuration === '8h' ? 'for 8 hours' : muteDuration === '1w' ? 'for 1 week' : 'forever';
        toast.success(`Muted ${displayName} ${label}`);
        setMuteModalFriend(null);
      } else {
        toast.error('Failed to mute chat');
      }
    } finally {
      setIsSavingMute(false);
    }
  };

  const handleConfirmChatAction = async () => {
    if (!confirmChatAction) return;
    const { type, friendItem } = confirmChatAction;
    const friendId = friendItem.friend.id;
    const displayName = friendItem.friend.nickname || friendItem.friend.profile_name;

    setIsProcessingChatAction(true);
    try {
      if (type === 'clear') {
        const ok = await clearChatForFriend(friendId);
        if (ok) {
          toast.success(`Cleared chat with ${displayName}`);
          setConfirmChatAction(null);
        } else {
          toast.error('Failed to clear chat');
        }
      } else if (type === 'delete') {
        const wasSelected = selectedFriend?.friend.id === friendId;
        if (wasSelected && typeof window !== 'undefined' && window.location.search.includes('chat=')) {
          window.history.replaceState({}, '', '/chats');
        }
        const ok = await deleteChatForFriend(friendId);
        if (ok) {
          toast.success(`Deleted chat with ${displayName}`);
          setConfirmChatAction(null);
        } else {
          toast.error('Failed to delete chat');
        }
      } else if (type === 'remove') {
        const wasSelected = selectedFriend?.friend.id === friendId;
        if (wasSelected && typeof window !== 'undefined' && window.location.search.includes('chat=')) {
          window.history.replaceState({}, '', '/chats');
        }
        const ok = await removeFriend(friendId);
        if (ok) {
          toast.success(`Removed ${displayName} from friends`);
          setConfirmChatAction(null);
        } else {
          toast.error('Failed to remove friend');
        }
      }
    } finally {
      setIsProcessingChatAction(false);
    }
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    setDesktopMsgMenuId(null);
    setMobileReactionMsgId(null);
    const textToCopy =
      msg.media_url &&
      (msg.content === '📷 Photo' || msg.content === '🎥 Video')
        ? msg.media_url
        : msg.content;
    try {
      await navigator.clipboard.writeText(textToCopy);
      toast.success('Copied to clipboard');
    } catch {
      toast.error('Failed to copy message');
    }
  };

  const toggleMessageSelection = useCallback((msgId: string) => {
    setSelectionMode((prev) => {
      if (!prev) return null;
      const exists = prev.selectedIds.includes(msgId);
      const nextIds = exists
        ? prev.selectedIds.filter((id) => id !== msgId)
        : [...prev.selectedIds, msgId];
      return { ...prev, selectedIds: nextIds };
    });
  }, []);

  const handleBulkDeleteMessages = async (scope: 'me' | 'everyone') => {
    if (!activeConversationId || !selectionMode || selectionMode.selectedIds.length === 0) return;
    const idsToDelete = [...selectionMode.selectedIds];
    setSelectionMode(null);
    try {
      await Promise.all(
        idsToDelete.map((id) => deleteMessage(activeConversationId, id, scope))
      );
      toast.success(
        scope === 'everyone'
          ? `Deleted ${idsToDelete.length} message${idsToDelete.length > 1 ? 's' : ''} for everyone`
          : `Deleted ${idsToDelete.length} message${idsToDelete.length > 1 ? 's' : ''} for me`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete messages');
    }
  };

  const toggleForwardFriendId = (friendId: string) => {
    setSelectedForwardFriendIds((prev) =>
      prev.includes(friendId) ? prev.filter((id) => id !== friendId) : [...prev, friendId]
    );
  };

  const openCallHistory = async () => {
    setIsCallHistoryOpen(true);
    setIsLoadingCallHistory(true);
    try {
      const res = await apiGet<{ calls: typeof callHistory }>('/api/calls/history');
      setCallHistory(res?.calls || []);
    } catch {
      toast.error('Failed to load call history');
    } finally {
      setIsLoadingCallHistory(false);
    }
  };

  const handleConfirmForward = async () => {
    if (forwardMessagesList.length === 0 || selectedForwardFriendIds.length === 0 || !user) return;
    const targetFriends = acceptedFriends.filter((f) =>
      selectedForwardFriendIds.includes(f.friend.id)
    );
    if (targetFriends.length === 0) return;

    setIsForwarding(true);
    try {
      for (const friendItem of targetFriends) {
        const res = await apiSend<{ conversation: { id: string } }>(
          'POST',
          '/api/conversations/open',
          {
            recipient_id: friendItem.friend.id,
          }
        );
        const targetConvId = res.conversation.id;
        for (const msg of forwardMessagesList) {
          const isForwardedMsg = msg.sender_id !== user.id || Boolean(msg.is_forwarded);
          await sendMessage(
            targetConvId,
            msg.content,
            user.id,
            msg.media_url || null,
            null,
            isForwardedMsg
          );
        }
      }

      if (targetFriends.length === 1) {
        const singleFriend = targetFriends[0];
        const displayName = singleFriend.friend.nickname || singleFriend.friend.profile_name;
        toast.success(`Forwarded to ${displayName}`);
        handleSelectFriend(singleFriend);
      } else {
        toast.success(`Forwarded to ${targetFriends.length} friends`);
      }

      setForwardMessagesList([]);
      setSelectedForwardFriendIds([]);
      setSelectionMode(null);
      setForwardSearch('');
    } catch {
      toast.error('Failed to forward message');
    } finally {
      setIsForwarding(false);
    }
  };

  const handleBeforeSend = useCallback(() => {
    isNearBottomRef.current = true;
    setIsScrolledUp(false);
    setHasNewMessageBelow(false);
  }, []);

  // Mobile Long-Press for Reactions (with tactile haptic & visual selection)
  const handleTouchStart = (msgId: string) => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(15);
      }
      setMobileReactionMsgId((prev) => (prev === msgId ? null : msgId));
    }, 380);
  };

  const handleTouchEnd = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
    }
  };

  const handleReactionClick = (msgId: string, emoji: string) => {
    if (!activeConversationId || !user) return;
    reactToMessage(activeConversationId, msgId, emoji, user.id);
    setMobileReactionMsgId(null);
  };

  if (isAuthLoading || !user) {
    return <ChatsPageSkeleton />;
  }

  return (
    <>
      <Head>
        <title>LoopChat — Messages</title>
      </Head>

      {/* Main Layout: h-dvh locks to dynamic mobile viewport so bottom input bar never clips */}
      <div
        onClick={() => {
          setMobileReactionMsgId(null);
          setDesktopMsgMenuId(null);
          setGroupMenuState(null);
        }}
        style={mobileViewportHeight ? { height: `${mobileViewportHeight}px` } : undefined}
        className="h-dvh w-full bg-[#090c0f] text-[#f4f7fa] flex overflow-hidden font-sans"
      >
        {/* ======================================================== */}
        {/* LEFT COLUMN: FRIENDS & CONVERSATIONS SIDEBAR            */}
        {/* ======================================================== */}
        <aside
          className={`w-full md:w-[384px] lg:w-[524px] 2xl:w-[524px] flex flex-col border-r border-[#27303a] bg-[#17191C] shrink-0 transition-all ${
            selectedFriend || selectedGroup ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Header sits right at the top of the left column */}
          <Header />

          {/* API-Powered Search Within Friends + New Group + Call History */}
          <div className="flex items-center gap-1.5 pr-3">
            <div className="flex-1 min-w-0">
              <FriendSearchBar onSelectFriend={handleSelectFriend} />
            </div>
            <button
              type="button"
              onClick={() => setIsCreateGroupOpen(true)}
              className="p-2.5 rounded-xl bg-[#151a20] border border-[#27303a] text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer shrink-0"
              title="Create Group"
            >
              <Users className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => router.push('/history')}
              className="relative p-2.5 rounded-xl bg-[#151a20] border border-[#27303a] text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer shrink-0"
              title="Call History"
            >
              <Phone className="w-4 h-4" />
              {hasMissedCallBadge && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-500" />
              )}
            </button>
          </div>

          {/* Friends / Conversations List with Infinite Scroll (No divide-y to eliminate bottom borders on items) */}
          <div
            onScroll={handleScrollFriends}
            className="flex-1 overflow-y-auto pb-20 md:pb-0"
          >
            {/* Group Chats */}
            {groups.map((g) => {
              const isSelected = selectedGroup?.id === g.id;
              return (
                <div
                  key={`group-${g.id}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleSelectGroup(g)}
                  className={`flex items-center justify-between gap-3.5 px-4 py-3.5 cursor-pointer transition select-none ${
                    isSelected ? 'bg-[#202731]' : 'hover:bg-[#151a20]'
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0 flex-1">
                    <div className="w-12 h-12 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-[#087cff] shrink-0 overflow-hidden">
                      {g.avatar_url ? (
                        <img src={g.avatar_url} alt={g.name} className="w-full h-full object-cover" />
                      ) : (
                        <Users className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-base font-medium text-[#f4f7fa] truncate">{g.name}</p>
                        {g.last_message_at && (
                          <span className="text-[11px] text-[#747881] shrink-0">
                            {new Date(g.last_message_at).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p className="text-xs text-[#99a5b2] truncate">
                          {g.has_left
                            ? 'You left this group'
                            : g.last_message_text || `${g.participant_ids.length} members`}
                        </p>
                        {!isSelected && (g.unread_count || 0) > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[#087cff] text-white text-[10px] font-semibold shrink-0">
                            {g.unread_count}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openGroupActionMenu(g, e.currentTarget.getBoundingClientRect());
                      }}
                      onTouchStart={(e) => e.stopPropagation()}
                      onTouchEnd={(e) => e.stopPropagation()}
                      className={`p-1.5 rounded-lg text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition shrink-0 cursor-pointer ${
                        groupMenuState?.groupItem.id === g.id ? 'bg-[#202731] text-[#f4f7fa]' : ''
                      }`}
                      title="Group options"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredFriends.length === 0 && groups.length === 0 ? (
              <div className="p-8 text-center text-[#99a5b2] flex flex-col items-center justify-center h-full">
                <div className="w-12 h-12 rounded-full bg-[#151a20] flex items-center justify-center mb-3 text-[#64748b]">
                  <Users className="w-6 h-6" />
                </div>
                <p className="text-base font-medium text-[#f4f7fa]">No friends yet</p>
                <p className="text-sm text-[#64748b] mt-1.5 max-w-xs">
                  Use the search bar above to find and add people on LoopChat!
                </p>
              </div>
            ) : (
              filteredFriends.map((f) => {
                const isSelected = selectedFriend?.friend.id === f.friend.id;
                const isMuted = isFriendCurrentlyMuted(mutedFriendMap[f.friend.id]);
                const isMenuOpenForRow = chatMenuState?.friendItem.friend.id === f.friend.id;
                const isLongPressSelected = isMenuOpenForRow && chatMenuState?.viaLongPress;

                // Calculate unread count: 0 if currently selected/viewing, otherwise from unreadCounts or f.unread_count
                const unreadCount = isSelected
                  ? 0
                  : (unreadCounts[f.friend.id] !== undefined ? unreadCounts[f.friend.id] : (f.unread_count || 0));

                return (
                  <div
                    key={f.friendship_id}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (chatRowLongPressTriggeredRef.current) {
                        chatRowLongPressTriggeredRef.current = false;
                        return;
                      }
                      handleSelectFriend(f);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectFriend(f);
                      }
                    }}
                    onTouchStart={(e) => handleChatRowTouchStart(e, f)}
                    onTouchMove={handleChatRowTouchMove}
                    onTouchEnd={handleChatRowTouchEnd}
                    onContextMenu={(e) => {
                      if (typeof window !== 'undefined' && window.innerWidth < 768) {
                        e.preventDefault();
                      }
                    }}
                    style={{ WebkitTouchCallout: 'none' }}
                    className={`group w-full text-left p-3.5 flex items-center gap-3.5 transition cursor-pointer select-none border-b-0 ${
                      isLongPressSelected
                        ? 'relative z-40 bg-[#1c242f] ring-2 ring-[#087cff] rounded-xl shadow-2xl'
                        : isSelected
                        ? 'bg-[#1c242f] border-l-2 border-[#087cff]'
                        : 'hover:bg-[#151a21]'
                    }`}
                  >
                    {/* Avatar with Online Indicator */}
                    <div className="relative shrink-0">
                      {f.friend.avatar_url ? (
                        <img
                          src={f.friend.avatar_url}
                          alt={f.friend.nickname || f.friend.profile_name}
                          className="w-12 h-12 rounded-full object-cover border border-[#27303a]"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-full bg-gradient-to-br from-[#1c2734] to-[#273545] border border-[#27303a] flex items-center justify-center font-semibold text-base text-[#087cff]">
                          {(f.friend.nickname || f.friend.profile_name).slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      {/* Live Online Dot (Only if user is online) */}
                      {onlineUserIds.includes(f.friend.id) && (
                        <span className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-500 rounded-full border-2 border-[#0d1116]" />
                      )}
                    </div>

                    {/* Contact Details */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-1 gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <h4 className="text-base font-semibold text-[#f4f7fa] truncate">
                            {f.friend.nickname || f.friend.profile_name}
                          </h4>
                          {isMuted && (
                            <BellOff
                              className="w-3.5 h-3.5 text-[#64748b] shrink-0"
                              aria-label="Muted chat"
                            />
                          )}
                        </div>
                        <span className="text-xs text-[#64748b] shrink-0">
                          {new Date(f.last_message_at || f.friends_since).toLocaleDateString([], {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        {typingUsers[f.friend.id] ? (
                          <p className="text-sm text-emerald-400 font-medium truncate animate-pulse">
                            typing...
                          </p>
                        ) : (
                          <p className="text-sm text-[#99a5b2] truncate">
                            @{f.friend.username}
                          </p>
                        )}
                        {/* Unread Message Badge: Red circle with centered text */}
                        {unreadCount > 0 && (
                          <span className="shrink-0 min-w-5 h-5 px-1.5 flex items-center justify-center text-center leading-none rounded-full bg-[#C71C1C] text-white text-[11px] font-bold shadow-sm">
                            {unreadCount > 4 ? '4+' : unreadCount}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Right-hand 3-Dots Chat Menu Trigger */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openChatActionMenu(f, e.currentTarget.getBoundingClientRect(), false);
                      }}
                      onTouchStart={(e) => e.stopPropagation()}
                      onTouchEnd={(e) => e.stopPropagation()}
                      className={`p-1.5 rounded-lg text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition shrink-0 cursor-pointer ${
                        isMenuOpenForRow
                          ? 'opacity-100 bg-[#202731] text-[#f4f7fa]'
                          : 'opacity-100'
                      }`}
                      title="Chat options"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                  </div>
                );
              })
            )}

            {/* Sidebar Loading More Spinner */}
            {isLoadingMoreFriends && (
              <div className="p-4 flex items-center justify-center gap-2 text-xs text-[#99a5b2]">
                <Loader2 className="w-4 h-4 animate-spin text-[#087cff]" />
                <span>Loading more contacts...</span>
              </div>
            )}
          </div>
        </aside>

        {/* ======================================================== */}
        {/* RIGHT COLUMN: ACTIVE 1-ON-1 CHAT WINDOW                  */}
        {/* ======================================================== */}
        <main
          onTouchStart={(e) => {
            if (e.touches.length === 1) {
              chatSwipeStartRef.current = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY,
              };
            }
          }}
          onTouchEnd={(e) => {
            if (!chatSwipeStartRef.current || e.changedTouches.length !== 1) return;
            const dx = e.changedTouches[0].clientX - chatSwipeStartRef.current.x;
            const dy = e.changedTouches[0].clientY - chatSwipeStartRef.current.y;
            chatSwipeStartRef.current = null;
            // Swipe right to return to contacts on mobile
            if ((selectedFriend || selectedGroup) && dx > 75 && Math.abs(dy) < 45 && window.innerWidth < 768) {
              handleBackToContacts();
            }
          }}
          className={`flex-1 flex flex-col bg-black overflow-hidden scrollbar-none relative ${
            !selectedFriend && !selectedGroup ? 'hidden md:flex' : 'flex'
          }`}
        >
          {selectedFriend || selectedGroup ? (
            <>
              {/* Mobile Reaction Selection Dim Backdrop */}
              {mobileReactionMsgId && (
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    setMobileReactionMsgId(null);
                  }}
                  className="fixed inset-0 bg-black/55 backdrop-blur-[1px] z-30 md:hidden animate-in fade-in duration-150"
                />
              )}

              {/* Active Chat Top Header */}
              <header className="h-[73px] px-4 md:px-6 border-b border-[#27303a] bg-[#17191C] flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3.5">
                  {/* Back Button (Mobile only) */}
                  <button
                    type="button"
                    onClick={handleBackToContacts}
                    className="p-1.5 -ml-1 text-[#99a5b2] hover:text-[#f4f7fa] rounded-lg md:hidden"
                    title="Back to contacts"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>

                  {selectedGroup ? (
                    <button
                      type="button"
                      onClick={() => router.push(`/groups/${selectedGroup.id}`)}
                      className="flex items-center gap-3.5 text-left cursor-pointer hover:opacity-85 transition group"
                      title="View group info"
                    >
                      <div className="w-11 h-11 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-[#087cff] shrink-0 overflow-hidden">
                        {selectedGroup.avatar_url ? (
                          <img
                            src={selectedGroup.avatar_url}
                            alt={selectedGroup.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Users className="w-5 h-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-lg font-medium text-[#f4f7fa] truncate group-hover:text-[#087cff] transition">
                          {selectedGroup.name}
                        </h2>
                        <p className="text-xs text-[#747881]">
                          {selectedGroup.has_left
                            ? 'You left this group'
                            : `${selectedGroup.participant_ids.length} participants`}
                        </p>
                      </div>
                    </button>
                  ) : selectedFriend ? (
                  /* Friend Avatar & Name — Click to open /profile/[username] */
                  <button
                    type="button"
                    onClick={() => router.push(`/profile/${selectedFriend.friend.username}`)}
                    className="flex items-center gap-3.5 text-left cursor-pointer hover:opacity-85 transition group"
                    title="View profile"
                  >
                    {/* Friend Avatar */}
                    <div className="relative shrink-0">
                      {selectedFriend.friend.avatar_url ? (
                        <img
                          src={selectedFriend.friend.avatar_url}
                          alt={selectedFriend.friend.nickname || selectedFriend.friend.profile_name}
                          className="w-11 h-11 rounded-full object-cover border border-[#27303a]"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center font-semibold text-base text-[#087cff]">
                          {(selectedFriend.friend.nickname || selectedFriend.friend.profile_name).slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      {/* Live Online Dot */}
                      {onlineUserIds.includes(selectedFriend.friend.id) && (
                        <span className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-500 rounded-full border-2 border-[#0d1116]" />
                      )}
                    </div>

                    {/* Friend Name & Username */}
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base md:text-lg font-semibold text-[#f4f7fa] group-hover:text-[#087cff] transition leading-tight">
                          {selectedFriend.friend.nickname || selectedFriend.friend.profile_name}
                        </h3>
                      </div>
                      <p className="text-xs md:text-sm text-[#99a5b2] mt-0.5">
                        {typingUsers[selectedFriend.friend.id] ? (
                          <span className="text-emerald-400">typing...</span>
                        ) : onlineUserIds.includes(selectedFriend.friend.id) ? (
                          <span className="text-emerald-400">online</span>
                        ) : selectedFriend.friend.last_seen_at ? (
                          <span>
                            last seen{' '}
                            {new Date(selectedFriend.friend.last_seen_at).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        ) : (
                          <span>@{selectedFriend.friend.username}</span>
                        )}
                      </p>
                    </div>
                  </button>
                  ) : null}
                </div>

                {/* Top Right Action Icons */}
                <div className="flex items-center gap-1.5">
                  {selectedFriend && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          if (!activeConversationId) return;
                          useCallStore.getState().startCall(
                            {
                              id: selectedFriend.friend.id,
                              username: selectedFriend.friend.username,
                              profile_name:
                                selectedFriend.friend.nickname || selectedFriend.friend.profile_name,
                              avatar_url: selectedFriend.friend.avatar_url,
                            },
                            activeConversationId,
                            'audio'
                          );
                        }}
                        className="p-2.5 text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#151a20] rounded-lg transition cursor-pointer"
                        title="Voice Call"
                      >
                        <Phone className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!activeConversationId) return;
                          useCallStore.getState().startCall(
                            {
                              id: selectedFriend.friend.id,
                              username: selectedFriend.friend.username,
                              profile_name:
                                selectedFriend.friend.nickname || selectedFriend.friend.profile_name,
                              avatar_url: selectedFriend.friend.avatar_url,
                            },
                            activeConversationId,
                            'video'
                          );
                        }}
                        className="p-2.5 text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#151a20] rounded-lg transition cursor-pointer"
                        title="Video Call"
                      >
                        <Video className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openChatActionMenu(selectedFriend, e.currentTarget.getBoundingClientRect(), false);
                        }}
                        className="p-2.5 text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#151a20] rounded-lg transition cursor-pointer"
                        title="More Options"
                      >
                        <MoreVertical className="w-5 h-5" />
                      </button>
                    </>
                  )}

                  {selectedGroup && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          useCallStore.getState().startCall(
                            {
                              id: selectedGroup.id,
                              username: selectedGroup.name,
                              profile_name: selectedGroup.name,
                              avatar_url: selectedGroup.avatar_url || null,
                            },
                            selectedGroup.id,
                            'audio'
                          );
                        }}
                        className="p-2.5 text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#151a20] rounded-lg transition cursor-pointer"
                        title="Group Audio Call"
                      >
                        <Phone className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          useCallStore.getState().startCall(
                            {
                              id: selectedGroup.id,
                              username: selectedGroup.name,
                              profile_name: selectedGroup.name,
                              avatar_url: selectedGroup.avatar_url || null,
                            },
                            selectedGroup.id,
                            'video'
                          );
                        }}
                        className="p-2.5 text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#151a20] rounded-lg transition cursor-pointer"
                        title="Group Video Call"
                      >
                        <Video className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openGroupActionMenu(selectedGroup, e.currentTarget.getBoundingClientRect());
                        }}
                        className="p-2.5 text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#151a20] rounded-lg transition cursor-pointer"
                        title="Group Options"
                      >
                        <MoreVertical className="w-5 h-5" />
                      </button>
                    </>
                  )}
                </div>
              </header>

              {/* WhatsApp-style Pinned Message Banner */}
              {activeConversationId && pinnedMessages[activeConversationId] && (
                <div className="px-4 py-2 bg-[#151a20] border-b border-[#27303a] flex items-center justify-between gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const pid = pinnedMessages[activeConversationId]?.id;
                      if (pid) {
                        document.getElementById(`msg-${pid}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      }
                    }}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer hover:opacity-85 transition"
                  >
                    <Pin className="w-4 h-4 text-[#087cff] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[11px] font-semibold text-[#087cff]">Pinned message</p>
                      <p className="text-xs text-[#dce2e8] truncate">
                        {pinnedMessages[activeConversationId]?.content}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await apiSend('PATCH', `/api/conversations/${activeConversationId}/pin`, {
                          message_id: null,
                        });
                        useChatStore.setState((s) => ({
                          pinnedMessages: { ...s.pinnedMessages, [activeConversationId]: null },
                        }));
                        toast.success('Message unpinned');
                      } catch (err: any) {
                        toast.error(err?.response?.data?.error || 'Cannot unpin message');
                      }
                    }}
                    className="p-1.5 rounded-lg text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer shrink-0"
                    title="Unpin message"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Messages Container with Tight Vertical Spacing (space-y-2) */}
              <div
                ref={messagesContainerRef}
                onScroll={handleScrollMessages}
                onTouchMove={() => blurActiveInput()}
                className="flex-1 overflow-y-auto p-4 md:p-6 space-y-2 bg-black"
              >
                {/* Older Messages Loading Indicator */}
                {isLoadingOlder && (
                  <div className="py-2 flex items-center justify-center gap-2 text-xs text-[#99a5b2]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#087cff]" />
                    <span>Loading older messages...</span>
                  </div>
                )}

                {/* Encryption Notice: ONLY shown when 0 messages exist! */}
                {activeMessages.length === 0 && !isLoadingMessages && (
                  <div className="flex flex-col items-center justify-center text-center my-6">
                    <div className="px-3.5 py-1.5 rounded-full bg-[#151a20] border border-[#27303a] text-xs text-[#99a5b2] mb-3">
                      🔒 End-to-end encrypted direct connection
                    </div>
                    <p className="text-sm text-[#64748b]">
                      This is the beginning of your direct chat history with{' '}
                      <span className="text-[#f4f7fa] font-medium">
                        {selectedGroup?.name ||
                          selectedFriend?.friend.nickname ||
                          selectedFriend?.friend.profile_name ||
                          'this chat'}
                      </span>
                      .
                    </p>
                  </div>
                )}

                {/* Initial Loading Skeleton */}
                {isLoadingMessages && activeMessages.length === 0 ? (
                  <ChatMessagesSkeleton />
                ) : (
                  /* Render Messages Grouped by Day with Centered Floating Date Pill (Today / Yesterday / Date) */
                  activeMessages
                    .reduce<{ dateKey: string; label: string; messages: typeof activeMessages }[]>(
                      (groups, msg) => {
                        const dateKey = getLocalDateKey(msg.created_at);
                        const lastGroup = groups[groups.length - 1];
                        if (lastGroup && lastGroup.dateKey === dateKey) {
                          lastGroup.messages.push(msg);
                        } else {
                          groups.push({
                            dateKey,
                            label: formatChatDateDivider(msg.created_at),
                            messages: [msg],
                          });
                        }
                        return groups;
                      },
                      []
                    )
                    .map((group, groupIndex, allGroups) => {
                      const isLastDateGroup = groupIndex === allGroups.length - 1;
                      return (
                      <div key={group.dateKey} className="space-y-2">
                        {/* Centered Top Date Header (Today / Yesterday / Formatted Date) */}
                        <div className="sticky top-1 z-10 flex items-center justify-center py-1 pointer-events-none">
                          <span className="px-3.5 py-1 rounded-full bg-[#151a20]/90 backdrop-blur-md border border-[#27303a] text-[11px] font-medium text-[#99a5b2] shadow-sm">
                            {group.label}
                          </span>
                        </div>

                        {clubMessages(group.messages).map((clubItem, index, clubbedList) => {
                    const m = clubItem.messages[clubItem.messages.length - 1];
                    const isOutgoing = m.sender_id === user.id;
                    const isMobilePickerOpen = mobileReactionMsgId === m.id;
                    const isNearBottomMsg = isLastDateGroup && index >= clubbedList.length - 2;

                    // Group reactions by emoji
                    const reactionCounts = (m.reactions || []).reduce<
                      Record<string, { count: number; userReacted: boolean }>
                    >((acc, r) => {
                      if (!acc[r.emoji]) acc[r.emoji] = { count: 0, userReacted: false };
                      acc[r.emoji].count += 1;
                      if (r.user_id === user.id) acc[r.emoji].userReacted = true;
                      return acc;
                    }, {});

                    // Check next clubbed item in same day to determine if we should show the timestamp & ticks
                    const nextClub = clubbedList[index + 1];
                    const nextMsg = nextClub ? nextClub.messages[0] : undefined;
                    let isLastInBurst = false;

                    if (!nextMsg) {
                      // It's the latest message in the chat
                      isLastInBurst = true;
                    } else if (nextMsg.sender_id !== m.sender_id) {
                      // The speaker changed (e.g. user received a message from friend)
                      isLastInBurst = true;
                    } else if (isOutgoing && m.status !== nextMsg.status) {
                      // Outgoing message status changed! (e.g. delivered vs sent, or read vs delivered)
                      // Keeps distinct tick status on this message so it never inherits subsequent status
                      isLastInBurst = true;
                    } else {
                      // Compare formatted time string (e.g. "11:58 AM" vs "11:59 AM")
                      // If the minute has changed on the clock, show the time on this last message of that minute!
                      const currentFormattedTime = new Date(m.created_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      });
                      const nextFormattedTime = new Date(nextMsg.created_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      });

                      if (currentFormattedTime !== nextFormattedTime) {
                        isLastInBurst = true;
                      }
                    }

                    // Avatar logic: only show avatar on the last message of an incoming burst
                    const showAvatar = !isOutgoing && isLastInBurst;

                    if (
                      selectedGroup &&
                      !m.media_url &&
                      m.content &&
                      (m.content.endsWith(' joined the group') || m.content.endsWith(' left the group'))
                    ) {
                      return (
                        <div key={m.id} id={`msg-${m.id}`} className="flex justify-center my-2">
                          <span className="px-3 py-1 rounded-full bg-[#151a20] border border-[#27303a] text-[11px] font-medium text-[#99a5b2]">
                            {m.content}
                          </span>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={m.id}
                        id={`msg-${m.id}`}
                        onTouchStart={(e) => {
                          handleTouchStart(m.id);
                          const touch = e.touches[0];
                          if (touch && !m.deleted_for_everyone) {
                            swipeTouchStartRef.current = { x: touch.clientX, y: touch.clientY, msg: m };
                          }
                        }}
                        onTouchMove={(e) => {
                          handleTouchEnd();
                          const start = swipeTouchStartRef.current;
                          const touch = e.touches[0];
                          if (!start || !touch) return;
                          const dx = touch.clientX - start.x;
                          const dy = Math.abs(touch.clientY - start.y);
                          if (dy > 35) {
                            swipeTouchStartRef.current = null;
                            setSwipingMsgId(null);
                            setSwipeOffsetX(0);
                            return;
                          }
                          if (dx > 8) {
                            setSwipingMsgId(start.msg.id);
                            setSwipeOffsetX(Math.min(dx, 68));
                          }
                        }}
                        onTouchEnd={() => {
                          handleTouchEnd();
                          if (swipingMsgId === m.id && swipeOffsetX >= 50) {
                            triggerReplyForMessage(m);
                          }
                          swipeTouchStartRef.current = null;
                          setSwipingMsgId(null);
                          setSwipeOffsetX(0);
                        }}
                        onContextMenu={(e) => {
                          if (typeof window !== 'undefined' && window.innerWidth < 768) {
                            e.preventDefault();
                          }
                        }}
                        style={{
                          WebkitTouchCallout: 'none',
                          transform: swipingMsgId === m.id ? `translateX(${swipeOffsetX}px)` : undefined,
                        }}
                        onClick={() => {
                          if (selectionMode && !m.deleted_for_everyone) {
                            toggleMessageSelection(m.id);
                          }
                        }}
                        className={`relative flex items-end gap-2.5 transition-all duration-150 select-none md:select-text ${
                          isOutgoing ? 'justify-end' : 'justify-start'
                        } ${isMobilePickerOpen ? 'z-40' : ''} ${
                          selectionMode && !m.deleted_for_everyone ? 'cursor-pointer' : ''
                        }`}
                      >
                        {/* Multi-select Checkbox */}
                        {selectionMode && (
                          <div className="shrink-0 self-center mr-1">
                            {m.deleted_for_everyone ? (
                              <div className="w-5 h-5" />
                            ) : (
                              <div
                                className={`w-5 h-5 rounded-md border flex items-center justify-center transition ${
                                  selectionMode.selectedIds.includes(m.id)
                                    ? 'bg-[#087cff] border-[#087cff] text-white'
                                    : 'border-[#4c5664] bg-[#151a20]'
                                }`}
                              >
                                {selectionMode.selectedIds.includes(m.id) && (
                                  <Check className="w-3.5 h-3.5" />
                                )}
                              </div>
                            )}
                          </div>
                        )}
                        {/* Avatar on Left for Incoming Messages — Click to open friend's profile */}
                        {!isOutgoing && (
                          showAvatar ? (
                            <button
                              type="button"
                              onClick={() => {
                                const uname = selectedFriend?.friend.username || m.sender_username;
                                if (uname) router.push(`/profile/${uname}`);
                              }}
                              className="shrink-0 cursor-pointer hover:opacity-85 transition"
                              title={`View @${selectedFriend?.friend.username || m.sender_username || 'user'}'s profile`}
                            >
                              {(selectedFriend?.friend.avatar_url || m.sender_avatar) ? (
                                <img
                                  src={(selectedFriend?.friend.avatar_url || m.sender_avatar)!}
                                  alt={
                                    selectedFriend?.friend.nickname ||
                                    selectedFriend?.friend.profile_name ||
                                    m.sender_name ||
                                    'User'
                                  }
                                  className="w-10 h-10 rounded-full object-cover border border-[#27303a]"
                                />
                              ) : (
                                <div className="w-10 h-10 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-sm font-semibold text-[#087cff] shrink-0 mb-5">
                                  {(
                                    selectedFriend?.friend.nickname ||
                                    selectedFriend?.friend.profile_name ||
                                    m.sender_name ||
                                    'U'
                                  )
                                    .slice(0, 1)
                                    .toUpperCase()}
                                </div>
                              )}
                            </button>
                          ) : (
                            <div className="w-10 shrink-0" />
                          )
                        )}

                        {/* Message Bubble + Reactions Container */}
                        <div
                          className={`relative max-w-[75%] flex flex-col ${
                            isOutgoing ? 'items-end' : 'items-start'
                          }`}
                        >
                          {/* Message Bubble Wrapper with group class so reaction bar triggers ONLY on message div hover */}
                          {(() => {
                            const mediaKind = detectMessageMediaKind(m.media_url, m.content);
                            const downloadFilename =
                              m.content &&
                              !m.content.startsWith('📷') &&
                              !m.content.startsWith('🎥')
                                ? m.content.replace(/^[🎵📄]\s*/, '').replace(/\s*\([^)]*\)$/, '')
                                : undefined;

                            return (
                          <div className="group relative inline-block max-w-full min-w-0">
                            {/* Desktop Hover / Mobile Hold Reaction Bar */}
                            {!m.deleted_for_everyone && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className={`absolute ${
                                index === 0 && isMobilePickerOpen ? 'top-full mt-2' : '-top-11 md:-top-8.5'
                              } z-50 flex items-center gap-1 bg-[#151a20] border border-[#27303a] px-2.5 py-1.5 md:px-2 md:py-1 rounded-full shadow-2xl before:absolute before:inset-x-0 before:-bottom-3 before:h-4 before:content-[''] ${
                                isOutgoing ? 'right-0' : 'left-0'
                              } ${
                                isMobilePickerOpen
                                  ? 'flex opacity-100 scale-100 animate-in fade-in zoom-in-95 duration-150'
                                  : 'hidden md:flex opacity-0 group-hover:opacity-100 hover:opacity-100 transition-opacity duration-200 pointer-events-none group-hover:pointer-events-auto hover:pointer-events-auto'
                              }`}
                            >
                              {QUICK_REACTIONS.map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => handleReactionClick(m.id, emoji)}
                                  className="hover:scale-125 active:scale-95 transition-transform text-lg md:text-sm px-1.5 md:px-1 cursor-pointer"
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                            )}

                            {/* Message Action Dropdown (Desktop Chevron Click OR Mobile Tap-Hold) */}
                            {!m.deleted_for_everyone && (desktopMsgMenuId === m.id || isMobilePickerOpen) && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className={`absolute z-50 w-44 bg-[#151a20] border border-[#27303a] rounded-xl shadow-2xl py-1 ${
                                  desktopMsgMenuId === m.id ? 'block' : 'md:hidden block'
                                } ${
                                  isNearBottomMsg
                                    ? 'bottom-full mb-1.5'
                                    : index === 0 && isMobilePickerOpen
                                      ? 'top-full mt-14'
                                      : 'top-7 md:top-7'
                                } ${isOutgoing ? 'right-0' : 'left-0'}`}
                              >
                                <button
                                  type="button"
                                  onClick={() => triggerReplyForMessage(m)}
                                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                                >
                                  <Reply className="w-3.5 h-3.5 text-[#99a5b2] shrink-0" />
                                  <span>Reply</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDesktopMsgMenuId(null);
                                    setMobileReactionMsgId(null);
                                    setSelectionMode({ type: 'forward', selectedIds: [m.id] });
                                  }}
                                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                                >
                                  <Forward className="w-3.5 h-3.5 text-[#99a5b2] shrink-0" />
                                  <span>Forward message</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCopyMessage(m)}
                                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                                >
                                  <Copy className="w-3.5 h-3.5 text-[#99a5b2] shrink-0" />
                                  <span>Copy message</span>
                                </button>
                                {!isOutgoing &&
                                  !acceptedFriends.some(
                                    (f) => !f.is_unfriended && f.friend.id === m.sender_id
                                  ) && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        setDesktopMsgMenuId(null);
                                        setMobileReactionMsgId(null);
                                        try {
                                          await apiSend('POST', '/api/friends/request', {
                                            receiver_id: m.sender_id,
                                          });
                                          toast.success(
                                            `Friend request sent to ${m.sender_name || m.sender_username || 'user'}`
                                          );
                                        } catch (err: any) {
                                          toast.error(
                                            err?.response?.data?.error || 'Failed to send friend request'
                                          );
                                        }
                                      }}
                                      className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-[#087cff] hover:bg-[#202731] transition cursor-pointer"
                                    >
                                      <UserPlus className="w-3.5 h-3.5 shrink-0" />
                                      <span>Add friend</span>
                                    </button>
                                  )}
                                {selectedGroup && isOutgoing && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      setDesktopMsgMenuId(null);
                                      setMobileReactionMsgId(null);
                                      try {
                                        const res = await apiGet<{
                                          read_by: Array<{
                                            id: string;
                                            username: string;
                                            profile_name: string;
                                            avatar_url?: string | null;
                                            read_at?: string | null;
                                          }>;
                                          not_read_by: Array<{
                                            id: string;
                                            username: string;
                                            profile_name: string;
                                            avatar_url?: string | null;
                                          }>;
                                        }>(`/api/messages/${m.id}/info`);
                                        setMessageInfoModal({
                                          content: m.content || 'Attachment',
                                          read_by: res?.read_by || [],
                                          not_read_by: res?.not_read_by || [],
                                        });
                                      } catch {
                                        toast.error('Failed to load message info');
                                      }
                                    }}
                                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                                  >
                                    <Info className="w-3.5 h-3.5 text-[#99a5b2] shrink-0" />
                                    <span>Info</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setDesktopMsgMenuId(null);
                                    setMobileReactionMsgId(null);
                                    if (!activeConversationId) return;
                                    const isCurrentlyPinned = pinnedMessages[activeConversationId]?.id === m.id;
                                    const nextPin = isCurrentlyPinned ? null : m.id;
                                    try {
                                      await apiSend('PATCH', `/api/conversations/${activeConversationId}/pin`, {
                                        message_id: nextPin,
                                      });
                                      useChatStore.setState((s) => ({
                                        pinnedMessages: {
                                          ...s.pinnedMessages,
                                          [activeConversationId]: nextPin
                                            ? {
                                                id: m.id,
                                                content: m.content || 'Attachment',
                                                sender_name: m.sender_name || 'User',
                                              }
                                            : null,
                                        },
                                      }));
                                      toast.success(nextPin ? 'Message pinned' : 'Message unpinned');
                                    } catch (err: any) {
                                      toast.error(err?.response?.data?.error || 'Cannot update pin');
                                    }
                                  }}
                                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                                >
                                  <Pin className="w-3.5 h-3.5 text-[#99a5b2] shrink-0" />
                                  <span>
                                    {activeConversationId && pinnedMessages[activeConversationId]?.id === m.id
                                      ? 'Unpin message'
                                      : 'Pin message'}
                                  </span>
                                </button>
                                {isOutgoing &&
                                  !m.media_url &&
                                  m.content &&
                                  Date.now() - new Date(m.created_at).getTime() <= 15 * 60 * 1000 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setDesktopMsgMenuId(null);
                                        setMobileReactionMsgId(null);
                                        setEditingMessage({ id: m.id, content: m.content });
                                      }}
                                      className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                                    >
                                      <Pencil className="w-3.5 h-3.5 text-[#99a5b2] shrink-0" />
                                      <span>Edit message</span>
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDesktopMsgMenuId(null);
                                    setMobileReactionMsgId(null);
                                    setSelectionMode({ type: 'delete', selectedIds: [m.id] });
                                  }}
                                  className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5 text-[#99a5b2] shrink-0" />
                                  <span>Delete for me</span>
                                </button>
                                {isOutgoing && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDesktopMsgMenuId(null);
                                      setMobileReactionMsgId(null);
                                      setSelectionMode({ type: 'delete', selectedIds: [m.id] });
                                    }}
                                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left text-xs text-red-400 hover:bg-[#202731] transition cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5 text-red-400 shrink-0" />
                                    <span>Delete for everyone</span>
                                  </button>
                                )}
                              </div>
                            )}

                            {/* Message Bubble: Visual selection highlight when tap-held on mobile */}
                            <div
                              className={`relative rounded-2xl px-3.5 py-1.5 text-base shadow-sm transition-all duration-150 ${
                                isOutgoing
                                  ? 'bg-[#001A3D] border border-[#234b73]/60 text-[#f4f7fa] rounded-br-xs'
                                  : 'bg-[#1C1E22] border border-[#27303a]/60 text-[#f4f7fa] rounded-bl-xs'
                              } ${
                                isMobilePickerOpen
                                  ? 'scale-[1.03] ring-2 ring-[#087cff] shadow-lg shadow-[#087cff]/25'
                                  : ''
                              }`}
                            >
                              {/* Desktop Top-Right Chevron Button (Appears on Hover) */}
                              {!m.deleted_for_everyone && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const nextId = desktopMsgMenuId === m.id ? null : m.id;
                                    setDesktopMsgMenuId(nextId);
                                    if (nextId && isNearBottomMsg && messagesContainerRef.current) {
                                      setTimeout(() => {
                                        messagesContainerRef.current?.scrollBy({
                                          top: 120,
                                          behavior: 'smooth',
                                        });
                                      }, 0);
                                    }
                                  }}
                                  className={`hidden md:flex absolute top-1 right-1 z-20 p-0.5 rounded-full bg-[#151a20]/80 text-[#c5ccd3] hover:text-white transition-opacity cursor-pointer ${
                                    desktopMsgMenuId === m.id
                                      ? 'opacity-100'
                                      : 'opacity-0 group-hover:opacity-100'
                                  }`}
                                  title="Message options"
                                >
                                  <ChevronDown className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {!m.deleted_for_everyone && selectedGroup && !isOutgoing && (
                                <p className="text-[11px] font-semibold text-[#66b0ff] mb-0.5 truncate">
                                  {m.sender_name || m.sender_username || 'Member'}
                                </p>
                              )}

                              {!m.deleted_for_everyone && m.is_forwarded && (
                                <div className="flex items-center gap-1 text-[11px] italic text-[#99a5b2] mb-0.5 select-none">
                                  <Forward className="w-3 h-3 shrink-0" />
                                  <span>Forwarded</span>
                                </div>
                              )}

                              {!m.deleted_for_everyone && m.reply_to && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const targetEl = document.getElementById(`msg-${m.reply_to!.id}`);
                                    targetEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                  }}
                                  className="w-full text-left mb-1.5 px-2.5 py-1.5 rounded-xl bg-black/25 border-l-2 border-[#087cff] hover:bg-black/35 transition cursor-pointer"
                                >
                                  <p className="text-[11px] font-semibold text-[#66b0ff] truncate">
                                    {m.reply_to.sender_id === user.id ? 'You' : m.reply_to.sender_name}
                                  </p>
                                  <p className="text-xs text-[#c5ccd3] truncate">
                                    {m.reply_to.content}
                                  </p>
                                </button>
                              )}

                              {(() => {
                                if (m.deleted_for_everyone) {
                                  return (
                                    <p className="italic text-sm text-[#8a94a0] select-none py-0.5">
                                      This message was deleted
                                    </p>
                                  );
                                }
                                if (clubItem.kind === 'media-grid') {
                                  const carouselItems = clubItem.messages.map((item) => ({
                                    url: item.media_url!,
                                    kind: (detectMessageMediaKind(item.media_url, item.content) === 'video'
                                      ? 'video'
                                      : 'image') as 'image' | 'video',
                                  }));
                                  const visibleItems = carouselItems.slice(0, 4);
                                  const extraCount = carouselItems.length - 4;

                                  return (
                                    <div className="grid grid-cols-2 gap-1 py-0.5 w-[250px] sm:w-[290px]">
                                      {visibleItems.map((item, idx) => {
                                        const isLastTileWithExtra = idx === 3 && extraCount > 0;
                                        return (
                                          <button
                                            key={`${item.url}-${idx}`}
                                            type="button"
                                            onClick={() => {
                                              blurActiveInput();
                                              setMediaCarousel({ items: carouselItems, index: idx });
                                            }}
                                            className="relative aspect-square rounded-xl overflow-hidden bg-black/40 cursor-pointer focus:outline-none group/tile"
                                          >
                                            {item.kind === 'video' ? (
                                              <>
                                                <video
                                                  src={item.url}
                                                  muted
                                                  playsInline
                                                  className="w-full h-full object-cover"
                                                />
                                                <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                                                  <span className="w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center">
                                                    <Play className="w-4 h-4 fill-current ml-0.5" />
                                                  </span>
                                                </span>
                                              </>
                                            ) : (
                                              <img
                                                src={item.url}
                                                alt={`Media ${idx + 1}`}
                                                className="w-full h-full object-cover group-hover/tile:scale-105 transition-transform duration-150"
                                              />
                                            )}

                                            {isLastTileWithExtra && (
                                              <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                                                <span className="text-xl font-semibold text-white">
                                                  +{extraCount}
                                                </span>
                                              </div>
                                            )}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  );
                                }

                                if (clubItem.kind === 'audio-group') {
                                  return (
                                    <div className="divide-y divide-white/10 py-0.5 min-w-[230px]">
                                      {clubItem.messages.map((item) => (
                                        <div key={item.id} className="space-y-1.5 py-1.5 first:pt-0.5 last:pb-0.5">
                                          <div className="flex items-center gap-2 text-xs text-[#c5ccd3]">
                                            <Music className="w-3.5 h-3.5 text-[#087cff] shrink-0" />
                                            <span className="truncate">{item.content}</span>
                                          </div>
                                          <audio
                                            controls
                                            src={item.media_url!}
                                            className="w-full max-w-[260px] h-9"
                                          />
                                        </div>
                                      ))}
                                    </div>
                                  );
                                }

                                if (clubItem.kind === 'doc-group') {
                                  return (
                                    <div className="divide-y divide-white/10 py-0.5">
                                      {clubItem.messages.map((item) => {
                                        const docName = item.content
                                          .replace(/^📄\s*/, '')
                                          .replace(/\s*\([^)]*\)$/, '');
                                        return (
                                          <button
                                            key={item.id}
                                            type="button"
                                            onClick={() => downloadMediaFile(item.media_url!, docName)}
                                            className="w-full flex items-center gap-2.5 py-1.5 first:pt-0.5 last:pb-0.5 group text-left cursor-pointer"
                                          >
                                            <span className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                                              <FileText className="w-4 h-4" />
                                            </span>
                                            <div className="min-w-0">
                                              <p className="text-sm font-medium leading-snug break-words">
                                                {item.content}
                                              </p>
                                              <p className="text-xs text-[#66b0ff] group-hover:underline inline-flex items-center gap-1 mt-0.5">
                                                <span>Download</span>
                                                <Download className="w-3 h-3" />
                                              </p>
                                            </div>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  );
                                }

                                if (!m.media_url || !mediaKind) {
                                  const isCallLog =
                                    /^(Voice call|Video call|Missed (voice|video) call|Declined (voice|video) call|Cancelled (voice|video) call|📞 |📹 )/.test(
                                      m.content
                                    );
                                  const displayContent = isCallLog
                                    ? m.content.replace(/^(📞|📹)\s*/, '')
                                    : m.content;
                                  return (
                                    <p
                                      className={`leading-snug whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
                                        isCallLog ? 'italic text-sm text-[#99a5b2]' : ''
                                      }`}
                                    >
                                      {displayContent}
                                    </p>
                                  );
                                }

                                if (mediaKind === 'image') {
                                  return (
                                    <div className="space-y-1.5 py-0.5">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          blurActiveInput();
                                          setMediaCarousel({
                                            items: [{ url: m.media_url!, kind: 'image', name: downloadFilename }],
                                            index: 0,
                                          });
                                        }}
                                        className="block rounded-xl overflow-hidden cursor-pointer focus:outline-none"
                                      >
                                        <img
                                          src={m.media_url}
                                          alt={m.content || 'Photo'}
                                          className="max-h-64 w-auto max-w-full rounded-xl object-cover"
                                        />
                                      </button>
                                      {m.content && m.content !== '📷 Photo' && (
                                        <p className="leading-snug whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm">
                                          {m.content.split(/(@[a-zA-Z0-9_.-]+)/g).map((part, idx) =>
                                            part.startsWith('@') && part.length > 1 ? (
                                              <span key={idx} className="font-bold">
                                                {part}
                                              </span>
                                            ) : (
                                              part
                                            )
                                          )}
                                        </p>
                                      )}
                                    </div>
                                  );
                                }

                                if (mediaKind === 'video') {
                                  return (
                                    <div className="space-y-1.5 py-0.5">
                                      <video
                                        controls
                                        playsInline
                                        src={m.media_url}
                                        className="rounded-xl max-h-64 w-full bg-black"
                                      />
                                      {m.content && m.content !== '🎥 Video' && (
                                        <p className="leading-snug whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm">
                                          {m.content.split(/(@[a-zA-Z0-9_.-]+)/g).map((part, idx) =>
                                            part.startsWith('@') && part.length > 1 ? (
                                              <span key={idx} className="font-bold">
                                                {part}
                                              </span>
                                            ) : (
                                              part
                                            )
                                          )}
                                        </p>
                                      )}
                                    </div>
                                  );
                                }

                                if (mediaKind === 'audio') {
                                  return (
                                    <div className="space-y-1.5 py-1 min-w-[220px]">
                                      <div className="flex items-center gap-2 text-xs text-[#c5ccd3]">
                                        <Music className="w-3.5 h-3.5 text-[#087cff] shrink-0" />
                                        <span className="truncate">{m.content}</span>
                                      </div>
                                      <audio
                                        controls
                                        src={m.media_url}
                                        className="w-full max-w-[260px] h-9"
                                      />
                                    </div>
                                  );
                                }

                                if (mediaKind === 'location') {
                                  return (
                                    <a
                                      href={m.media_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="flex items-center gap-2.5 py-1 group"
                                    >
                                      <span className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                                        <MapPin className="w-4 h-4" />
                                      </span>
                                      <div className="min-w-0">
                                        <p className="text-sm font-medium leading-snug break-words">
                                          {m.content}
                                        </p>
                                        <p className="text-xs text-[#66b0ff] group-hover:underline inline-flex items-center gap-1 mt-0.5">
                                          <span>Open in Google Maps</span>
                                          <ExternalLink className="w-3 h-3" />
                                        </p>
                                      </div>
                                    </a>
                                  );
                                }

                                return (
                                  <button
                                    type="button"
                                    onClick={() => downloadMediaFile(m.media_url!, downloadFilename)}
                                    className="flex items-center gap-2.5 py-1 group text-left cursor-pointer"
                                  >
                                    <span className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                                      <FileText className="w-4 h-4" />
                                    </span>
                                    <div className="min-w-0">
                                      <p className="text-sm font-medium leading-snug break-words">
                                        {m.content}
                                      </p>
                                      <p className="text-xs text-[#66b0ff] group-hover:underline inline-flex items-center gap-1 mt-0.5">
                                        <span>Download</span>
                                        <Download className="w-3 h-3" />
                                      </p>
                                    </div>
                                  </button>
                                );
                              })()}
                            </div>
                          </div>
                            );
                          })()}

                          {/* Time & Tick Status: Shown ONLY on the last message of a burst / pause */}
                          {isLastInBurst && (
                            <div
                              className={`flex items-center gap-1 mt-1 px-1 text-[11px] select-none ${
                                isOutgoing ? 'justify-end text-[#99b5d1]' : 'justify-start text-[#64748b]'
                              }`}
                            >
                              {activeConversationId && pinnedMessages[activeConversationId]?.id === m.id && (
                                <span className="inline-flex items-center gap-0.5 text-[#66b0ff] font-medium">
                                  <Pin className="w-3 h-3" />
                                  Pinned ·
                                </span>
                              )}
                              {m.edited_at && (
                                <span className="italic opacity-80">Edited ·</span>
                              )}
                              <span>
                                {new Date(m.created_at).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              {isOutgoing && (
                                <span className="inline-flex items-center">
                                  {m.status === 'sent' && (
                                    <Check className="w-3.5 h-3.5 text-[#99a5b2]" />
                                  )}
                                  {m.status === 'delivered' && (
                                    <CheckCheck className="w-3.5 h-3.5 text-[#99a5b2]" />
                                  )}
                                  {m.status === 'read' && (
                                    <CheckCheck
                                      className={`w-3.5 h-3.5 ${
                                        !selectedGroup && user?.send_read_receipts === false
                                          ? 'text-[#99a5b2]'
                                          : 'text-[#53bdeb]'
                                      }`}
                                    />
                                  )}
                                </span>
                              )}
                            </div>
                          )}

                          {/* Emoji Reactions Pills */}
                          {Object.keys(reactionCounts).length > 0 && (
                            <div
                              className={`flex flex-wrap items-center gap-1 mt-1 ${
                                isOutgoing ? 'justify-end' : 'justify-start'
                              }`}
                            >
                              {Object.entries(reactionCounts).map(([emoji, data]) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleReactionClick(m.id, emoji);
                                  }}
                                  className={`px-2 py-0.5 rounded-full text-xs flex items-center gap-1 border transition cursor-pointer ${
                                    data.userReacted
                                      ? 'bg-[#087cff]/20 border-[#087cff]/50 text-[#f4f7fa]'
                                      : 'bg-[#151a20] border-[#27303a] text-[#99a5b2] hover:text-[#f4f7fa]'
                                  }`}
                                  title={`Toggle ${emoji}`}
                                >
                                  <span>{emoji}</span>
                                  <span className="font-medium text-[11px]">{data.count}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                        })}
                      </div>
                      );
                    })
                )}

                {/* Live Typing Bubble at the bottom with smooth duration-500 appear & disappear */}
                <div
                  className={`grid transition-all duration-500 ease-in-out ${
                    isSelectedFriendTyping
                      ? 'grid-rows-[1fr] opacity-100 translate-y-0 mt-2'
                      : 'grid-rows-[0fr] opacity-0 translate-y-2 !mt-0 pointer-events-none'
                  }`}
                >
                  <div className="overflow-hidden min-h-0">
                    <div className="relative flex items-end gap-2.5 justify-start py-0.5">
                      {selectedFriend && (
                        <button
                          type="button"
                          onClick={() => router.push(`/profile/${selectedFriend.friend.username}`)}
                          className="shrink-0 cursor-pointer hover:opacity-85 transition"
                          title={`View @${selectedFriend.friend.username}'s profile`}
                        >
                          {selectedFriend.friend.avatar_url ? (
                            <img
                              src={selectedFriend.friend.avatar_url}
                              alt={selectedFriend.friend.nickname || selectedFriend.friend.profile_name}
                              className="w-10 h-10 rounded-full object-cover border border-[#27303a]"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-sm font-semibold text-[#087cff] shrink-0">
                              {(selectedFriend.friend.nickname || selectedFriend.friend.profile_name).slice(0, 1).toUpperCase()}
                            </div>
                          )}
                        </button>
                      )}

                      <div className="rounded-2xl px-4 py-3 bg-[#1C1E22] border border-[#27303a]/60 text-[#f4f7fa] rounded-bl-xs shadow-sm flex items-center gap-1.5">
                        <span
                          className="inline-block w-2 h-2 rounded-full bg-[#7d8794]"
                          style={{ animation: 'typing-dot-wave 1s infinite ease-in-out 0s' }}
                        />
                        <span
                          className="inline-block w-2 h-2 rounded-full bg-[#7d8794]"
                          style={{ animation: 'typing-dot-wave 1s infinite ease-in-out 0.1s' }}
                        />
                        <span
                          className="inline-block w-2 h-2 rounded-full bg-[#7d8794]"
                          style={{ animation: 'typing-dot-wave 1s infinite ease-in-out 0.2s' }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div ref={messagesEndRef} className="!mt-0 h-px shrink-0" />
              </div>

              {/* Floating Typing Bubble & "New message" pill when scrolled up */}
              {(hasNewMessageBelow || (isScrolledUp && isSelectedFriendTyping)) && (
                <div className="absolute bottom-[88px] md:bottom-[98px] inset-x-4 md:inset-x-6 flex flex-col items-center gap-2 pointer-events-none z-20">
                  {isScrolledUp && isSelectedFriendTyping && selectedFriend && (
                    <button
                      type="button"
                      onClick={() => {
                        isNearBottomRef.current = true;
                        setIsScrolledUp(false);
                        setHasNewMessageBelow(false);
                        scrollToBottom('smooth');
                      }}
                      className="pointer-events-auto self-start flex items-center gap-2.5 pl-2 pr-3.5 py-2 rounded-2xl rounded-bl-xs bg-[#1C1E22]/95 backdrop-blur-md border border-[#27303a] shadow-lg shadow-black/50 cursor-pointer hover:border-[#374352] transition animate-in fade-in slide-in-from-bottom-2 duration-300"
                      title="Jump to latest messages"
                    >
                      {selectedFriend.friend.avatar_url ? (
                        <img
                          src={selectedFriend.friend.avatar_url}
                          alt={selectedFriend.friend.nickname || selectedFriend.friend.profile_name}
                          className="w-6 h-6 rounded-full object-cover border border-[#27303a]"
                        />
                      ) : (
                        <div className="w-6 h-6 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-[11px] font-semibold text-[#087cff] shrink-0">
                          {(selectedFriend.friend.nickname || selectedFriend.friend.profile_name).slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div className="flex items-center gap-1.5">
                        <span
                          className="inline-block w-2 h-2 rounded-full bg-[#7d8794]"
                          style={{ animation: 'typing-dot-wave 1s infinite ease-in-out 0s' }}
                        />
                        <span
                          className="inline-block w-2 h-2 rounded-full bg-[#7d8794]"
                          style={{ animation: 'typing-dot-wave 1s infinite ease-in-out 0.1s' }}
                        />
                        <span
                          className="inline-block w-2 h-2 rounded-full bg-[#7d8794]"
                          style={{ animation: 'typing-dot-wave 1s infinite ease-in-out 0.2s' }}
                        />
                      </div>
                    </button>
                  )}

                  {hasNewMessageBelow && (
                    <button
                      type="button"
                      onClick={() => {
                        isNearBottomRef.current = true;
                        setIsScrolledUp(false);
                        setHasNewMessageBelow(false);
                        scrollToBottom('smooth');
                      }}
                      className="pointer-events-auto flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#087cff] hover:bg-[#056be2] text-white text-xs font-semibold shadow-lg shadow-black/50 border border-white/15 cursor-pointer transition active:scale-95 animate-in fade-in slide-in-from-bottom-2 duration-200"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                      <span>New message</span>
                    </button>
                  )}
                </div>
              )}

              {/* Multi-Select Action Bar OR Isolated Bottom Composer */}
              {selectionMode ? (
                <footer className="p-3 md:p-4 bg-[#17191C] border-t border-[#27303a] shrink-0 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSelectionMode(null)}
                      className="p-2 rounded-full text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                      title="Cancel selection"
                    >
                      <X className="w-4 h-4" />
                    </button>
                    <span className="text-sm font-medium text-[#f4f7fa]">
                      {selectionMode.selectedIds.length} selected
                    </span>
                  </div>

                  {selectionMode.type === 'forward' ? (
                    <button
                      type="button"
                      disabled={selectionMode.selectedIds.length === 0}
                      onClick={() => {
                        const chosen = activeMessages.filter((msg) =>
                          selectionMode.selectedIds.includes(msg.id)
                        );
                        setForwardMessagesList(chosen);
                      }}
                      className="px-4 py-2 rounded-xl bg-[#087cff] hover:bg-[#076fe6] text-white text-sm font-medium flex items-center gap-2 transition cursor-pointer disabled:opacity-40"
                    >
                      <Forward className="w-4 h-4" />
                      <span>Forward</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={selectionMode.selectedIds.length === 0}
                        onClick={() => handleBulkDeleteMessages('me')}
                        className="px-3.5 py-2 rounded-xl bg-[#202731] hover:bg-[#2a3340] border border-[#27303a] text-[#f4f7fa] text-xs md:text-sm font-medium transition cursor-pointer disabled:opacity-40"
                      >
                        Delete for me
                      </button>
                      {selectionMode.selectedIds.length > 0 &&
                        selectionMode.selectedIds.every((id) => {
                          const found = activeMessages.find((msg) => msg.id === id);
                          return found && found.sender_id === user?.id;
                        }) && (
                          <button
                            type="button"
                            onClick={() => handleBulkDeleteMessages('everyone')}
                            className="px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-400 text-xs md:text-sm font-medium transition cursor-pointer"
                          >
                            Delete for everyone
                          </button>
                        )}
                    </div>
                  )}
                </footer>
              ) : (
                user && (
                  <ChatComposer
                    recipientId={selectedFriend?.friend.id || ''}
                    conversationId={activeConversationId || ''}
                    currentUserId={user.id}
                    onBeforeSend={handleBeforeSend}
                    replyingTo={replyingTo}
                    onCancelReply={() => setReplyingTo(null)}
                    editingMessage={editingMessage}
                    onCancelEdit={() => setEditingMessage(null)}
                    onSaveEdit={async (msgId, newContent) => {
                      const res = await apiSend('PATCH', `/api/messages/${msgId}`, {
                        content: newContent,
                      });
                      useChatStore.setState((s) => ({
                        messages: {
                          ...s.messages,
                          [res.conversation_id]: (s.messages[res.conversation_id] || []).map((item) =>
                            item.id === msgId
                              ? { ...item, content: res.content, edited_at: res.edited_at }
                              : item
                          ),
                        },
                      }));
                      setEditingMessage(null);
                      toast.success('Message edited');
                    }}
                    groupParticipants={selectedGroup ? activeGroupParticipants : undefined}
                    disabledReason={
                      selectedGroup?.has_left
                        ? 'You left this group. You can still read past messages.'
                        : null
                    }
                    sendMessage={sendMessage}
                  />
                )
              )}
            </>
          ) : (
            /* Empty State: Starts from top next to header */
            <div className="flex-1 flex flex-col gap-4 items-center justify-center p-8 text-center bg-[#090c0f]">
              <MessageSquare className="w-9 h-9 lg:w-[120px] lg:h-[120px] text-[#4C525C]" />
              <h3 className="text-[20px] font-medium text-[#747881]">No chats here yet...</h3>
            </div>
          )}
        </main>
      </div>

      {/* Chat Actions Dropdown Overlay (Sidebar 3-dots, Mobile Tap-Hold, & Header 3-dots) */}
      {chatMenuState && (() => {
        const targetFriend = chatMenuState.friendItem;
        const targetFriendId = targetFriend.friend.id;
        const targetDisplayName = targetFriend.friend.nickname || targetFriend.friend.profile_name;
        const isMuted = isFriendCurrentlyMuted(mutedFriendMap[targetFriendId]);
        const unread =
          unreadCounts[targetFriendId] !== undefined
            ? unreadCounts[targetFriendId]
            : targetFriend.unread_count || 0;

        return (
          <>
            <div
              onClick={() => setChatMenuState(null)}
              className={`fixed inset-0 z-30 ${
                chatMenuState.viaLongPress
                  ? 'bg-black/55 backdrop-blur-[1px] animate-in fade-in duration-150'
                  : ''
              }`}
            />

            <div
              onClick={(e) => e.stopPropagation()}
              style={{ top: chatMenuState.top, left: chatMenuState.left }}
              className="fixed z-50 w-[212px] bg-[#151a20] border border-[#27303a] rounded-xl shadow-2xl py-1.5 text-sm text-[#f4f7fa] animate-in fade-in zoom-in-95 duration-100"
            >
              <button
                type="button"
                onClick={async () => {
                  setChatMenuState(null);
                  if (isMuted) {
                    const ok = await setMuteFriend(targetFriendId, false);
                    if (ok) {
                      toast.success(`Unmuted ${targetDisplayName}`);
                    } else {
                      toast.error('Failed to unmute chat');
                    }
                  } else {
                    setMuteDuration('8h');
                    setMuteModalFriend(targetFriend);
                  }
                }}
                className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-[#202731] transition cursor-pointer"
              >
                {isMuted ? (
                  <Bell className="w-4 h-4 text-[#99a5b2]" />
                ) : (
                  <BellOff className="w-4 h-4 text-[#99a5b2]" />
                )}
                <span>{isMuted ? 'Unmute chat' : 'Mute chat'}</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  setChatMenuState(null);
                  if (unread > 0) {
                    await markFriendChatAsRead(targetFriendId);
                    toast.success(`Marked ${targetDisplayName} as read`);
                  } else {
                    toast.info('Already caught up');
                  }
                }}
                className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-[#202731] transition cursor-pointer"
              >
                <CheckCheck className={`w-4 h-4 ${unread > 0 ? 'text-[#087cff]' : 'text-[#99a5b2]'}`} />
                <span>Mark as read</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setChatMenuState(null);
                  setNicknameInput(targetFriend.friend.nickname || '');
                  setNicknameModalFriend(targetFriend);
                }}
                className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-[#202731] transition cursor-pointer"
              >
                <Pencil className="w-4 h-4 text-[#99a5b2]" />
                <span>Edit nickname</span>
              </button>

              <div className="my-1 border-t border-[#27303a]" />

              <button
                type="button"
                onClick={() => {
                  setChatMenuState(null);
                  setConfirmChatAction({ type: 'clear', friendItem: targetFriend });
                }}
                className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-[#202731] transition cursor-pointer"
              >
                <Eraser className="w-4 h-4 text-[#99a5b2]" />
                <span>Clear chat</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setChatMenuState(null);
                  setConfirmChatAction({ type: 'delete', friendItem: targetFriend });
                }}
                className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-[#202731] transition cursor-pointer"
              >
                <Trash2 className="w-4 h-4 text-[#99a5b2]" />
                <span className="">Delete chat</span>
              </button>

              {!targetFriend.is_unfriended && (
                <button
                  type="button"
                  onClick={() => {
                    setChatMenuState(null);
                    setConfirmChatAction({ type: 'remove', friendItem: targetFriend });
                  }}
                  className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                >
                  <UserMinus className="w-4 h-4" />
                  <span>Remove friend</span>
                </button>
              )}
            </div>
          </>
        );
      })()}

      {groupMenuState && (() => {
        const g = groupMenuState.groupItem;
        const isMuted = !!g.is_muted;
        const unread = g.unread_count || 0;

        return (
          <>
            <div
              onClick={() => setGroupMenuState(null)}
              className="fixed inset-0 z-30"
            />
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ top: groupMenuState.top, left: groupMenuState.left }}
              className="fixed z-50 w-[212px] bg-[#151a20] border border-[#27303a] rounded-xl shadow-2xl py-1.5 text-sm text-[#f4f7fa] animate-in fade-in zoom-in-95 duration-100"
            >
              <button
                type="button"
                onClick={async () => {
                  setGroupMenuState(null);
                  const nextMuted = !isMuted;
                  try {
                    await apiSend('PATCH', `/api/conversations/${g.id}/mute`, {
                      is_muted: nextMuted,
                      duration: nextMuted ? 'forever' : null,
                    });
                    useGroupStore.setState((s) => ({
                      groups: s.groups.map((item) =>
                        item.id === g.id ? { ...item, is_muted: nextMuted } : item
                      ),
                      selectedGroup:
                        s.selectedGroup && s.selectedGroup.id === g.id
                          ? { ...s.selectedGroup, is_muted: nextMuted }
                          : s.selectedGroup,
                    }));
                    toast.success(nextMuted ? `Muted ${g.name}` : `Unmuted ${g.name}`);
                  } catch {
                    toast.error('Failed to update mute');
                  }
                }}
                className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-[#202731] transition cursor-pointer"
              >
                {isMuted ? (
                  <Bell className="w-4 h-4 text-[#99a5b2]" />
                ) : (
                  <BellOff className="w-4 h-4 text-[#99a5b2]" />
                )}
                <span>{isMuted ? 'Unmute chat' : 'Mute chat'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setGroupMenuState(null);
                  if (unread > 0) {
                    useGroupStore.setState((s) => ({
                      groups: s.groups.map((item) =>
                        item.id === g.id ? { ...item, unread_count: 0 } : item
                      ),
                      selectedGroup:
                        s.selectedGroup && s.selectedGroup.id === g.id
                          ? { ...s.selectedGroup, unread_count: 0 }
                          : s.selectedGroup,
                    }));
                    toast.success(`Marked ${g.name} as read`);
                  } else {
                    toast.info('Already caught up');
                  }
                }}
                className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-[#202731] transition cursor-pointer"
              >
                <CheckCheck className={`w-4 h-4 ${unread > 0 ? 'text-[#087cff]' : 'text-[#99a5b2]'}`} />
                <span>Mark as read</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setGroupMenuState(null);
                  setGroupNicknameTarget(g);
                }}
                className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-[#202731] transition cursor-pointer"
              >
                <Pencil className="w-4 h-4 text-[#99a5b2]" />
                <span>Edit nickname</span>
              </button>

              <div className="my-1 border-t border-[#27303a]" />

              <button
                type="button"
                onClick={async () => {
                  setGroupMenuState(null);
                  try {
                    await apiSend('POST', `/api/conversations/${g.id}/clear`);
                    useChatStore.setState((s) => ({
                      messages: { ...s.messages, [g.id]: [] },
                    }));
                    toast.success('Group chat cleared');
                  } catch {
                    toast.error('Failed to clear group chat');
                  }
                }}
                className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-[#202731] transition cursor-pointer"
              >
                <Eraser className="w-4 h-4 text-[#99a5b2]" />
                <span>Clear chat</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  setGroupMenuState(null);
                  try {
                    await apiSend('DELETE', `/api/conversations/${g.id}`);
                    useGroupStore.setState((s) => ({
                      groups: s.groups.filter((item) => item.id !== g.id),
                      selectedGroup: s.selectedGroup?.id === g.id ? null : s.selectedGroup,
                    }));
                    if (activeConversationId === g.id) {
                      useChatStore.setState({ activeConversationId: null });
                    }
                    toast.success('Group chat deleted');
                  } catch {
                    toast.error('Failed to delete group chat');
                  }
                }}
                className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 hover:bg-[#202731] transition cursor-pointer"
              >
                <Trash2 className="w-4 h-4 text-[#99a5b2]" />
                <span>Delete chat</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  setGroupMenuState(null);
                  try {
                    await apiSend('PATCH', `/api/groups/${g.id}`, { leave_group: true });
                    useGroupStore.setState((s) => ({
                      groups: s.groups.filter((item) => item.id !== g.id),
                      selectedGroup: s.selectedGroup?.id === g.id ? null : s.selectedGroup,
                    }));
                    if (activeConversationId === g.id) {
                      useChatStore.setState({ activeConversationId: null });
                    }
                    toast.success(`Left ${g.name}`);
                  } catch {
                    toast.error('Failed to leave group');
                  }
                }}
                className="w-full px-3.5 py-2.5 text-left flex items-center gap-3 text-red-400 hover:bg-red-500/10 transition cursor-pointer"
              >
                <UserMinus className="w-4 h-4 text-red-400" />
                <span>Leave group</span>
              </button>
            </div>
          </>
        );
      })()}

      {/* Pick a Friend for Nickname Modal (from Group 3-Dots) */}
      {groupNicknameTarget && (() => {
        const groupFriends = acceptedFriends.filter((f) =>
          groupNicknameTarget.participant_ids.includes(f.friend.id)
        );
        return (
        <div
          onClick={() => setGroupNicknameTarget(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#151a20] border border-[#27303a] rounded-2xl shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#f4f7fa]">Select Friend for Nickname</h3>
              <button
                type="button"
                onClick={() => setGroupNicknameTarget(null)}
                className="p-1.5 rounded-lg text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {groupFriends.length === 0 ? (
                <p className="text-sm text-[#99a5b2] text-center py-6">No friends in this group.</p>
              ) : (
                groupFriends.map((f) => (
                  <button
                    key={f.friend.id}
                    type="button"
                    onClick={() => {
                      setGroupNicknameTarget(null);
                      setNicknameInput(f.friend.nickname || '');
                      setNicknameModalFriend(f);
                    }}
                    className="w-full flex items-center gap-3 p-2.5 rounded-xl bg-[#0e1116] hover:bg-[#202731] border border-[#27303a] transition text-left cursor-pointer"
                  >
                    {f.friend.avatar_url ? (
                      <img
                        src={f.friend.avatar_url}
                        alt={f.friend.profile_name}
                        className="w-9 h-9 rounded-full object-cover border border-[#27303a]"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-xs font-semibold text-[#087cff]">
                        {(f.friend.nickname || f.friend.profile_name).slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-[#f4f7fa] truncate">
                        {f.friend.nickname || f.friend.profile_name}
                      </p>
                      <p className="text-xs text-[#64748b] truncate">@{f.friend.username}</p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
        );
      })()}

      {messageInfoModal && (
        <div
          onClick={() => setMessageInfoModal(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#151a20] border border-[#27303a] rounded-2xl shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#f4f7fa]">Message Info</h3>
              <button
                type="button"
                onClick={() => setMessageInfoModal(null)}
                className="p-1.5 rounded-lg text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[#c5ccd3] bg-[#0e1116] border border-[#27303a] rounded-xl px-3 py-2 truncate">
              {messageInfoModal.content}
            </p>

            <div className="max-h-72 overflow-y-auto space-y-4 pr-1">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#53bdeb]">
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>Read by ({messageInfoModal.read_by.length})</span>
                </div>
                {messageInfoModal.read_by.length === 0 ? (
                  <p className="text-xs text-[#64748b] pl-5">No one yet</p>
                ) : (
                  messageInfoModal.read_by.map((u) => (
                    <div key={u.id} className="flex items-center justify-between gap-2 pl-1">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#f4f7fa] truncate">{u.profile_name}</p>
                        <p className="text-[11px] text-[#64748b] truncate">@{u.username}</p>
                      </div>
                      {u.read_at && (
                        <span className="text-[11px] text-[#99a5b2] shrink-0">
                          {new Date(u.read_at).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2 pt-2 border-t border-[#27303a]">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#99a5b2]">
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>Not read yet ({messageInfoModal.not_read_by.length})</span>
                </div>
                {messageInfoModal.not_read_by.length === 0 ? (
                  <p className="text-xs text-[#64748b] pl-5">Everyone has read this</p>
                ) : (
                  messageInfoModal.not_read_by.map((u) => (
                    <div key={u.id} className="pl-1">
                      <p className="text-xs font-medium text-[#f4f7fa] truncate">{u.profile_name}</p>
                      <p className="text-[11px] text-[#64748b] truncate">@{u.username}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Nickname Modal */}
      {nicknameModalFriend && (
        <div
          onClick={() => setNicknameModalFriend(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#151a20] border border-[#27303a] rounded-2xl p-6 shadow-2xl text-[#f4f7fa] animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-[#f4f7fa]">Edit Nickname</h3>
              <button
                type="button"
                onClick={() => setNicknameModalFriend(null)}
                className="p-1 rounded-lg text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[#9aa4ae] mb-4">
              Only you will see this nickname instead of{' '}
              <span className="text-[#f4f7fa] font-medium">
                {nicknameModalFriend.friend.profile_name}
              </span>
              . {nicknameModalFriend.friend.profile_name} will be notified that you gave them a nickname.
            </p>

            <form onSubmit={(e) => handleSaveChatNickname(e, false)} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#c5ccd3]">
                  Nickname
                </label>
                <input
                  type="text"
                  value={nicknameInput}
                  onChange={(e) => setNicknameInput(e.target.value)}
                  placeholder={`Enter nickname for @${nicknameModalFriend.friend.username}`}
                  maxLength={50}
                  autoFocus
                  className="w-full rounded-lg border border-[#30363d] bg-transparent px-3.5 py-2.5 text-base md:text-sm text-[#f4f7fa] focus:border-[#087cff] focus:outline-none transition"
                />
              </div>

              <div className="flex items-center justify-between pt-2">
                {nicknameModalFriend.friend.nickname ? (
                  <button
                    type="button"
                    disabled={isSavingNickname}
                    onClick={(e) => handleSaveChatNickname(e, true)}
                    className="px-3 py-2 rounded-lg text-xs text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                  >
                    Remove nickname
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setNicknameModalFriend(null)}
                    className="px-4 py-2 rounded-lg text-sm text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingNickname}
                    className="px-5 py-2 rounded-lg text-sm bg-[#087cff] hover:bg-[#076fe6] text-white font-medium shadow-sm transition cursor-pointer flex items-center gap-2 disabled:opacity-50"
                  >
                    {isSavingNickname && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Save</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Clear Chat / Delete Chat / Remove Friend */}
      {confirmChatAction && (() => {
        const name =
          confirmChatAction.friendItem.friend.nickname ||
          confirmChatAction.friendItem.friend.profile_name;
        const username = confirmChatAction.friendItem.friend.username;

        const metaMap = {
          clear: {
            title: 'Clear Chat',
            body: `Clear all messages in your conversation with ${name}? You will still remain friends.`,
            cta: 'Clear Chat',
            btnClass: 'bg-[#087cff] hover:bg-[#076fe6]',
          },
          delete: {
            title: 'Delete Chat',
            body: `Delete and hide your chat with ${name} from the chats list? It will reappear if you message them again.`,
            cta: 'Delete Chat',
            btnClass: 'bg-[#087cff] hover:bg-[#076fe6]',
          },
          remove: {
            title: 'Remove Friend',
            body: `Are you sure you want to remove ${name} (@${username}) from your friends list?`,
            cta: 'Remove Friend',
            btnClass: 'bg-rose-600 hover:bg-rose-500',
          },
        } as const;

        const meta = metaMap[confirmChatAction.type];

        return (
          <div
            onClick={() => setConfirmChatAction(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-[#151a20] border border-[#27303a] rounded-2xl p-6 shadow-2xl text-[#f4f7fa] animate-in zoom-in-95 duration-150"
            >
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-lg font-semibold text-[#f4f7fa]">{meta.title}</h3>
                <button
                  type="button"
                  onClick={() => setConfirmChatAction(null)}
                  className="p-1 rounded-lg text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <p className="text-sm text-[#9aa4ae] leading-relaxed mb-6">{meta.body}</p>

              <div className="flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setConfirmChatAction(null)}
                  className="px-4 py-2 rounded-lg text-sm text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isProcessingChatAction}
                  onClick={handleConfirmChatAction}
                  className={`px-5 py-2 rounded-lg text-sm text-white font-medium shadow-sm transition cursor-pointer flex items-center gap-2 disabled:opacity-50 ${meta.btnClass}`}
                >
                  {isProcessingChatAction && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{meta.cta}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Mute Notifications Duration Modal (8 hours, 1 week, Forever) */}
      {muteModalFriend && (
        <div
          onClick={() => setMuteModalFriend(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#151a20] border border-[#27303a] rounded-2xl p-6 shadow-2xl text-[#f4f7fa] animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-lg font-semibold text-[#f4f7fa]">Mute Notifications</h3>
              <button
                type="button"
                onClick={() => setMuteModalFriend(null)}
                className="p-1 rounded-lg text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[#9aa4ae] mb-4">
              Choose how long to mute notifications for{' '}
              <span className="text-[#f4f7fa] font-medium">
                {muteModalFriend.friend.nickname || muteModalFriend.friend.profile_name}
              </span>
              .
            </p>

            <form onSubmit={handleConfirmMute} className="space-y-4">
              <div className="space-y-2">
                {(
                  [
                    { value: '8h', label: '8 hours' },
                    { value: '1w', label: '1 week' },
                    { value: 'forever', label: 'Forever' },
                  ] as const
                ).map((option) => (
                  <label
                    key={option.value}
                    className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl border cursor-pointer transition ${
                      muteDuration === option.value
                        ? 'bg-[#1c242f] border-[#087cff] text-[#f4f7fa]'
                        : 'bg-[#0d1116]/60 border-[#27303a] text-[#c5ccd3] hover:border-[#3b4754]'
                    }`}
                  >
                    <span className="text-sm font-medium">{option.label}</span>
                    <input
                      type="radio"
                      name="muteDuration"
                      value={option.value}
                      checked={muteDuration === option.value}
                      onChange={() => setMuteDuration(option.value)}
                      className="accent-[#087cff] w-4 h-4 cursor-pointer"
                    />
                  </label>
                ))}
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setMuteModalFriend(null)}
                  className="px-4 py-2 rounded-lg text-sm text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingMute}
                  className="px-5 py-2 rounded-lg text-sm bg-[#087cff] hover:bg-[#076fe6] text-white font-medium shadow-sm transition cursor-pointer flex items-center gap-2 disabled:opacity-50"
                >
                  {isSavingMute && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Mute</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fullscreen Media Carousel Lightbox */}
      {mediaCarousel && mediaCarousel.items[mediaCarousel.index] && (
        <div
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-xs flex flex-col items-center justify-center p-4"
          onClick={() => setMediaCarousel(null)}
        >
          {/* Top Bar */}
          <div
            className="w-full max-w-4xl flex items-center justify-between mb-3"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-xs font-medium text-[#c5ccd3] bg-[#151a20] border border-[#27303a] px-3 py-1 rounded-full">
              {mediaCarousel.index + 1} / {mediaCarousel.items.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const current = mediaCarousel.items[mediaCarousel.index];
                  downloadMediaFile(current.url, current.name);
                }}
                className="p-2 rounded-full bg-[#151a20] border border-[#27303a] text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                title="Download"
              >
                <Download className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => setMediaCarousel(null)}
                className="p-2 rounded-full bg-[#151a20] border border-[#27303a] text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Main Viewer + Prev/Next Controls */}
          <div
            className="relative w-full max-w-4xl flex-1 flex items-center justify-center min-h-0"
            onClick={(e) => e.stopPropagation()}
          >
            {mediaCarousel.items.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setMediaCarousel((prev) =>
                    prev
                      ? {
                          ...prev,
                          index: (prev.index - 1 + prev.items.length) % prev.items.length,
                        }
                      : null
                  )
                }
                className="absolute left-2 z-10 p-2.5 rounded-full bg-[#151a20]/90 border border-[#27303a] text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                title="Previous"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            {mediaCarousel.items[mediaCarousel.index].kind === 'video' ? (
              <video
                key={mediaCarousel.items[mediaCarousel.index].url}
                src={mediaCarousel.items[mediaCarousel.index].url}
                controls
                autoPlay
                playsInline
                className="max-w-full max-h-[75vh] rounded-2xl bg-black shadow-2xl"
              />
            ) : (
              <img
                key={mediaCarousel.items[mediaCarousel.index].url}
                src={mediaCarousel.items[mediaCarousel.index].url}
                alt={`Preview ${mediaCarousel.index + 1}`}
                className="max-w-full max-h-[75vh] rounded-2xl object-contain shadow-2xl"
              />
            )}

            {mediaCarousel.items.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setMediaCarousel((prev) =>
                    prev
                      ? {
                          ...prev,
                          index: (prev.index + 1) % prev.items.length,
                        }
                      : null
                  )
                }
                className="absolute right-2 z-10 p-2.5 rounded-full bg-[#151a20]/90 border border-[#27303a] text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                title="Next"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* Thumbnail Strip */}
          {mediaCarousel.items.length > 1 && (
            <div
              className="mt-3 flex items-center gap-2 overflow-x-auto max-w-full px-2 py-1"
              onClick={(e) => e.stopPropagation()}
            >
              {mediaCarousel.items.map((item, idx) => (
                <button
                  key={`${item.url}-${idx}`}
                  type="button"
                  onClick={() =>
                    setMediaCarousel((prev) => (prev ? { ...prev, index: idx } : null))
                  }
                  className={`w-12 h-12 rounded-lg overflow-hidden border-2 shrink-0 transition cursor-pointer ${
                    idx === mediaCarousel.index
                      ? 'border-[#087cff] scale-105'
                      : 'border-[#27303a] opacity-60 hover:opacity-100'
                  }`}
                >
                  {item.kind === 'video' ? (
                    <video
                      src={item.url}
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <img
                      src={item.url}
                      alt={`Thumb ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {/* Forward Message Modal */}
      {forwardMessagesList.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (isForwarding) return;
            setForwardMessagesList([]);
            setSelectedForwardFriendIds([]);
          }}
        >
          <div
            className="w-full max-w-sm bg-[#151a20] border border-[#27303a] rounded-2xl shadow-2xl p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#f4f7fa]">
                Forward {forwardMessagesList.length > 1 ? `${forwardMessagesList.length} messages` : 'message'}
              </h3>
              <button
                type="button"
                disabled={isForwarding}
                onClick={() => {
                  setForwardMessagesList([]);
                  setSelectedForwardFriendIds([]);
                }}
                className="p-1.5 rounded-full text-[#747881] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              type="text"
              value={forwardSearch}
              onChange={(e) => setForwardSearch(e.target.value)}
              placeholder="Search friend..."
              className="w-full px-3.5 py-2 rounded-xl bg-[#0d1116] border border-[#27303a] text-sm text-[#f4f7fa] placeholder-[#747881] focus:outline-none focus:border-[#087cff]"
            />

            <div className="max-h-64 overflow-y-auto space-y-1">
              {acceptedFriends
                .filter((f) => {
                  if (selectedFriend && f.friend.id === selectedFriend.friend.id) return false;
                  const q = forwardSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    f.friend.profile_name.toLowerCase().includes(q) ||
                    f.friend.username.toLowerCase().includes(q) ||
                    (f.friend.nickname || '').toLowerCase().includes(q)
                  );
                })
                .map((friendItem) => {
                  const displayName = friendItem.friend.nickname || friendItem.friend.profile_name;
                  const isChecked = selectedForwardFriendIds.includes(friendItem.friend.id);
                  return (
                    <button
                      key={friendItem.friend.id}
                      type="button"
                      disabled={isForwarding}
                      onClick={() => toggleForwardFriendId(friendItem.friend.id)}
                      className="w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-[#202731] text-left transition cursor-pointer disabled:opacity-50"
                    >
                      <div
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition ${
                          isChecked
                            ? 'bg-[#087cff] border-[#087cff] text-white'
                            : 'border-[#4c5664] bg-[#0d1116]'
                        }`}
                      >
                        {isChecked && <Check className="w-3.5 h-3.5" />}
                      </div>
                      {friendItem.friend.avatar_url ? (
                        <img
                          src={friendItem.friend.avatar_url}
                          alt={displayName}
                          className="w-9 h-9 rounded-full object-cover border border-[#27303a] shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-xs font-semibold text-[#087cff] shrink-0">
                          {displayName.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-[#f4f7fa] truncate">{displayName}</p>
                        <p className="text-xs text-[#747881] truncate">@{friendItem.friend.username}</p>
                      </div>
                    </button>
                  );
                })}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#27303a]">
              <span className="text-xs text-[#99a5b2]">
                {selectedForwardFriendIds.length} friend{selectedForwardFriendIds.length === 1 ? '' : 's'} selected
              </span>
              <button
                type="button"
                disabled={isForwarding || selectedForwardFriendIds.length === 0}
                onClick={handleConfirmForward}
                className="px-4 py-2 rounded-xl bg-[#087cff] hover:bg-[#076fe6] text-white text-sm font-medium flex items-center gap-2 transition cursor-pointer disabled:opacity-40"
              >
                {isForwarding ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Forward className="w-4 h-4" />
                )}
                <span>Send</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Call History Modal */}
      {isCallHistoryOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsCallHistoryOpen(false)}
        >
          <div
            className="w-full max-w-md bg-[#151a20] border border-[#27303a] rounded-2xl shadow-2xl p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#f4f7fa]">Call History</h3>
              <button
                type="button"
                onClick={() => setIsCallHistoryOpen(false)}
                className="p-1.5 rounded-full text-[#747881] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isLoadingCallHistory ? (
              <div className="py-8 flex items-center justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-[#087cff]" />
              </div>
            ) : callHistory.length === 0 ? (
              <p className="py-8 text-center text-sm text-[#747881]">No calls yet</p>
            ) : (
              <div className="max-h-80 overflow-y-auto divide-y divide-[#27303a]/50">
                {callHistory.map((item) => {
                  const name = item.peer?.profile_name || 'Unknown';
                  const mins = Math.floor(item.duration_seconds / 60);
                  const secs = item.duration_seconds % 60;
                  const durationText =
                    item.status === 'completed' && item.duration_seconds > 0
                      ? `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
                      : item.status;

                  return (
                    <div key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="flex items-center gap-3 min-w-0">
                        {item.peer?.avatar_url ? (
                          <img
                            src={item.peer.avatar_url}
                            alt={name}
                            className="w-9 h-9 rounded-full object-cover border border-[#27303a] shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-xs font-semibold text-[#087cff] shrink-0">
                            {name.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#f4f7fa] truncate">{name}</p>
                          <div className="flex items-center gap-1.5 text-xs text-[#99a5b2]">
                            {item.status === 'missed' || item.status === 'declined' ? (
                              <PhoneMissed className="w-3.5 h-3.5 text-red-400 shrink-0" />
                            ) : item.is_outgoing ? (
                              <PhoneOutgoing className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : (
                              <PhoneIncoming className="w-3.5 h-3.5 text-[#087cff] shrink-0" />
                            )}
                            <span className="capitalize">{durationText}</span>
                            <span>•</span>
                            <span>
                              {new Date(item.started_at).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                        </div>
                      </div>

                      {item.peer && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsCallHistoryOpen(false);
                            useCallStore.getState().startCall(
                              {
                                id: item.peer!.id,
                                username: item.peer!.username,
                                profile_name: item.peer!.profile_name,
                                avatar_url: item.peer!.avatar_url,
                              },
                              item.conversation_id,
                              item.call_type
                            );
                          }}
                          className="p-2 rounded-full bg-[#202731] hover:bg-[#2a3340] text-[#f4f7fa] transition cursor-pointer shrink-0"
                          title={`Call ${name}`}
                        >
                          {item.call_type === 'video' ? (
                            <Video className="w-4 h-4" />
                          ) : (
                            <Phone className="w-4 h-4" />
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
      {/* Create Group Modal */}
      {isCreateGroupOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !isCreatingGroup && setIsCreateGroupOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-[#151a20] border border-[#27303a] rounded-2xl shadow-2xl p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#f4f7fa]">Create Group</h3>
              <button
                type="button"
                disabled={isCreatingGroup}
                onClick={() => setIsCreateGroupOpen(false)}
                className="p-1.5 rounded-full text-[#747881] hover:text-[#f4f7fa] hover:bg-[#202731] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="Group name..."
              className="w-full px-3.5 py-2 rounded-xl bg-[#0d1116] border border-[#27303a] text-sm text-[#f4f7fa] placeholder-[#747881] focus:outline-none focus:border-[#087cff]"
            />

            <input
              type="text"
              value={newGroupUserSearch}
              onChange={(e) => setNewGroupUserSearch(e.target.value)}
              placeholder="Search any user to invite..."
              className="w-full px-3.5 py-2 rounded-xl bg-[#0d1116] border border-[#27303a] text-xs text-[#f4f7fa] placeholder-[#747881] focus:outline-none focus:border-[#087cff]"
            />

            <p className="text-xs text-[#99a5b2]">Invite anyone (they will receive a join request):</p>
            <div className="max-h-56 overflow-y-auto space-y-1">
              {(newGroupUserSearch.trim().length >= 2
                ? newGroupSearchResults.map((u) => ({
                    id: u.id,
                    name: `${u.profile_name} (@${u.username})`,
                  }))
                : acceptedFriends.map((f) => ({
                    id: f.friend.id,
                    name: f.friend.nickname || f.friend.profile_name,
                  }))
              ).map((person) => {
                const checked = newGroupMemberIds.includes(person.id);
                return (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() =>
                      setNewGroupMemberIds((prev) =>
                        prev.includes(person.id)
                          ? prev.filter((id) => id !== person.id)
                          : [...prev, person.id]
                      )
                    }
                    className="w-full flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-[#202731] text-left transition cursor-pointer"
                  >
                    <div
                      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                        checked
                          ? 'bg-[#087cff] border-[#087cff] text-white'
                          : 'border-[#4c5664] bg-[#0d1116]'
                      }`}
                    >
                      {checked && <Check className="w-3.5 h-3.5" />}
                    </div>
                    <span className="text-sm text-[#f4f7fa] truncate">{person.name}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex justify-end pt-2 border-t border-[#27303a]">
              <button
                type="button"
                disabled={isCreatingGroup || !newGroupName.trim()}
                onClick={async () => {
                  setIsCreatingGroup(true);
                  const created = await createGroup(newGroupName.trim(), newGroupMemberIds);
                  setIsCreatingGroup(false);
                  if (created) {
                    toast.success(`Group "${created.name}" created!`);
                    setIsCreateGroupOpen(false);
                    setNewGroupName('');
                    setNewGroupMemberIds([]);
                    handleSelectGroup(created);
                  } else {
                    toast.error('Failed to create group');
                  }
                }}
                className="px-4 py-2 rounded-xl bg-[#087cff] hover:bg-[#076fe6] text-white text-sm font-medium flex items-center gap-2 transition cursor-pointer disabled:opacity-40"
              >
                {isCreatingGroup && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Create</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {!selectedFriend && !selectedGroup && <MobileBottomNav />}
    </>
  );
}
