import React, { useState, useEffect, useRef } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ArrowLeft,
  MoreVertical,
  Phone,
  Mail,
  Users,
  Copy,
  Check,
  SquarePen,
  MessageSquare,
  Pencil,
  UserMinus,
  UserPlus,
  Clock,
  X,
  Loader2,
  Tag,
} from 'lucide-react';
import ChatsSidebar from '@/components/ChatsSidebar';
import SharedMediaSection from '@/components/SharedMediaSection';
import { apiPost } from '@/lib/api';
import { ProfilePageSkeleton, ProfileDetailsSkeleton } from '@/components/Skeletons';
import { apiGet, apiSend } from '@/lib/api';
import { playFriendRequestSentSound } from '@/lib/sounds';
import { useAuthStore } from '@/store/useAuthStore';
import { useFriendStore } from '@/store/useFriendStore';
import { useGroupStore } from '@/store/useGroupStore';
import { useChatStore } from '@/store/useChatStore';

interface PublicProfile {
  id: string;
  username: string;
  profile_name: string;
  bio: string | null;
  avatar_url: string | null;
  phone_number: string | null;
  email: string | null;
  friendship_status?: 'none' | 'pending_sent' | 'pending_received' | 'accepted';
  friendship_id?: string | null;
  total_friends: number;
  nickname?: string | null;
  nickname_for_me?: string | null;
}

export default function ProfilePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { username } = router.query;

  const { user, isLoading: isAuthLoading } = useAuthStore();
  const {
    acceptedFriends,
    onlineUserIds,
    selectFriendById,
    updateFriendNickname,
    removeFriend,
    acceptFriendRequest,
  } = useFriendStore();

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [isFriendActionLoading, setIsFriendActionLoading] = useState(false);

  // 3-Dots Dropdown Menu & Modals state (Friends only)
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const [isNicknameModalOpen, setIsNicknameModalOpen] = useState(false);
  const [nicknameInput, setNicknameInput] = useState('');
  const [isSavingNickname, setIsSavingNickname] = useState(false);

  const [isRemoveModalOpen, setIsRemoveModalOpen] = useState(false);
  const [isRemovingFriend, setIsRemovingFriend] = useState(false);

  const routeUsername = typeof username === 'string' ? username.trim() : '';
  const isMe = Boolean(
    user &&
      routeUsername &&
      (routeUsername.toLowerCase() === 'me' ||
        routeUsername.toLowerCase() === user.username.toLowerCase())
  );

  const [conversationId, setConversationId] = useState<string | null>(null);

  // Redirect to login if unauthenticated
  useEffect(() => {
    if (!isAuthLoading && !user) {
      router.push('/login');
    }
  }, [isAuthLoading, user, router]);

  // Close 3-dots dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setIsMoreMenuOpen(false);
      }
    };
    if (isMoreMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isMoreMenuOpen]);

  // Deduplicated profile fetch via TanStack Query (1 single network request even under React StrictMode)
  const {
    data: fetchedFriendProfile,
    isLoading: isLoadingProfile,
    error: profileError,
  } = useQuery<PublicProfile | null, any>({
    queryKey: ['user-profile', routeUsername.toLowerCase()],
    queryFn: async () => {
      const res = await apiGet<{ user: PublicProfile }>(
        `/api/users/profile/${encodeURIComponent(routeUsername)}`
      );
      return res?.user || null;
    },
    enabled: Boolean(router.isReady && user?.id && routeUsername && !isMe),
    staleTime: 60_000,
    retry: false,
  });

  const errorStatus = profileError?.response?.status;
  const notFound = errorStatus === 404;

  // Optimistic memory fallback from acceptedFriends while profile query resolves
  const cachedFriend = !isMe && routeUsername
    ? acceptedFriends.find(
        (f) => f.friend.username.toLowerCase() === routeUsername.toLowerCase()
      )
    : undefined;

  const friendProfile: PublicProfile | null =
    fetchedFriendProfile ||
    (!notFound && cachedFriend
      ? {
          id: cachedFriend.friend.id,
          username: cachedFriend.friend.username,
          profile_name: cachedFriend.friend.profile_name,
          bio: null,
          avatar_url: cachedFriend.friend.avatar_url,
          phone_number: null,
          email: null,
          friendship_status: 'accepted',
          total_friends: 0,
          nickname: cachedFriend.friend.nickname,
          nickname_for_me: cachedFriend.friend.nickname_for_me,
        }
      : null);

  // Sync live WebSocket updates (avatar/name/bio/nicknames) if viewing an accepted friend
  const liveFriendMatch = !isMe && friendProfile
    ? acceptedFriends.find((f) => f.friend.id === friendProfile.id)
    : undefined;

  const wasFriendRef = useRef(false);

  useEffect(() => {
    if (isMe || !friendProfile?.id) return;
    const currentlyFriend = acceptedFriends.some(
      (f) => !f.is_unfriended && f.friend.id === friendProfile.id
    );
    if (currentlyFriend) {
      wasFriendRef.current = true;
    } else if (wasFriendRef.current) {
      wasFriendRef.current = false;
      queryClient.setQueryData<PublicProfile | null>(
        ['user-profile', routeUsername.toLowerCase()],
        (old) => (old ? { ...old, friendship_status: 'none', friendship_id: null } : old)
      );
      queryClient.invalidateQueries({ queryKey: ['user-profile', routeUsername.toLowerCase()] });
    }
  }, [acceptedFriends, friendProfile?.id, isMe, queryClient, routeUsername]);

  useEffect(() => {
    if (!friendProfile?.id || isMe) {
      setConversationId(null);
      return;
    }
    apiPost<{ conversation: { id: string } }>('/api/conversations/open', {
      recipient_id: friendProfile.id,
    })
      .then((res) => setConversationId(res?.conversation?.id || null))
      .catch(() => setConversationId(null));
  }, [friendProfile?.id, isMe]);

  useEffect(() => {
    const handleFriendRemoved = (e: Event) => {
      const removedId = (e as CustomEvent<string>).detail;
      if (friendProfile?.id && removedId === friendProfile.id) {
        queryClient.setQueryData<PublicProfile | null>(
          ['user-profile', routeUsername.toLowerCase()],
          (old) => (old ? { ...old, friendship_status: 'none', friendship_id: null } : old)
        );
        queryClient.invalidateQueries({ queryKey: ['user-profile', routeUsername.toLowerCase()] });
      }
    };
    window.addEventListener('loopchat:friend-removed', handleFriendRemoved);
    return () => window.removeEventListener('loopchat:friend-removed', handleFriendRemoved);
  }, [friendProfile?.id, queryClient, routeUsername]);

  if (isAuthLoading || !user || !router.isReady) {
    return <ProfilePageSkeleton />;
  }

  const handleCopy = (text: string, fieldName: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    toast.success(`Copied ${fieldName} to clipboard`);
    setTimeout(() => {
      setCopiedField(null);
    }, 2000);
  };

  // Resolve active profile object (me vs friend)
  const displayProfile: PublicProfile | null = isMe
    ? {
        id: user.id,
        username: user.username,
        profile_name: user.profile_name,
        bio: user.bio || 'Hey there! I am using LoopChat',
        avatar_url: user.avatar_url,
        phone_number: user.phone_number,
        email: user.email,
        total_friends: acceptedFriends.filter((f) => !f.is_unfriended).length,
      }
    : friendProfile
    ? {
        ...friendProfile,
        profile_name: liveFriendMatch?.friend.profile_name || friendProfile.profile_name,
        avatar_url:
          liveFriendMatch !== undefined
            ? liveFriendMatch.friend.avatar_url
            : friendProfile.avatar_url,
        nickname:
          liveFriendMatch !== undefined && liveFriendMatch.friend.nickname !== undefined
            ? liveFriendMatch.friend.nickname
            : friendProfile.nickname,
        nickname_for_me:
          liveFriendMatch !== undefined && liveFriendMatch.friend.nickname_for_me !== undefined
            ? liveFriendMatch.friend.nickname_for_me
            : friendProfile.nickname_for_me,
      }
    : null;

  const isFriendOnline = displayProfile
    ? !isMe && onlineUserIds.includes(displayProfile.id)
    : false;

  const isAcceptedFriend = displayProfile
    ? acceptedFriends.some((f) => !f.is_unfriended && f.friend.id === displayProfile.id)
    : false;

  const effectiveDisplayName = displayProfile
    ? displayProfile.nickname || displayProfile.profile_name || 'LoopChat User'
    : 'LoopChat User';

  const handleOpenNicknameModal = () => {
    setIsMoreMenuOpen(false);
    setNicknameInput(displayProfile?.nickname || '');
    setIsNicknameModalOpen(true);
  };

  const handleSaveNickname = async (e: React.FormEvent, clear = false) => {
    e.preventDefault();
    if (!displayProfile) return;

    const nextNickname = clear ? null : nicknameInput.trim() || null;

    try {
      setIsSavingNickname(true);
      const ok = await updateFriendNickname(displayProfile.id, nextNickname);
      if (ok) {
        queryClient.setQueryData<PublicProfile | null>(
          ['user-profile', routeUsername.toLowerCase()],
          (old) => (old ? { ...old, nickname: nextNickname } : old)
        );
        toast.success(
          nextNickname
            ? `Nickname updated to "${nextNickname}"`
            : 'Nickname cleared'
        );
        setIsNicknameModalOpen(false);
      } else {
        toast.error('Failed to update nickname');
      }
    } finally {
      setIsSavingNickname(false);
    }
  };

  const handleConfirmRemoveFriend = async () => {
    if (!displayProfile) return;
    try {
      setIsRemovingFriend(true);
      const ok = await removeFriend(displayProfile.id);
      if (ok) {
        queryClient.removeQueries({
          queryKey: ['user-profile', routeUsername.toLowerCase()],
        });
        toast.success(`Removed ${effectiveDisplayName} from friends`);
        setIsRemoveModalOpen(false);
        router.push('/chats');
      } else {
        toast.error('Failed to remove friend');
      }
    } finally {
      setIsRemovingFriend(false);
    }
  };

  const handleSendFriendRequest = async () => {
    if (!displayProfile) return;
    try {
      setIsFriendActionLoading(true);
      await apiSend('POST', '/api/friends/request', {
        receiver_id: displayProfile.id,
      });
      queryClient.setQueryData<PublicProfile | null>(
        ['user-profile', routeUsername.toLowerCase()],
        (old) => (old ? { ...old, friendship_status: 'pending_sent' } : old)
      );
      playFriendRequestSentSound();
      toast.success('Friend request sent!');
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to send friend request');
    } finally {
      setIsFriendActionLoading(false);
    }
  };

  const handleCancelFriendRequest = async () => {
    if (!displayProfile) return;
    try {
      setIsFriendActionLoading(true);
      await apiSend('DELETE', `/api/friends/request/${displayProfile.id}`);
      queryClient.setQueryData<PublicProfile | null>(
        ['user-profile', routeUsername.toLowerCase()],
        (old) => (old ? { ...old, friendship_status: 'none' } : old)
      );
      toast.success('Friend request cancelled');
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to cancel friend request');
    } finally {
      setIsFriendActionLoading(false);
    }
  };

  const handleAcceptFriendRequestFromProfile = async () => {
    if (!displayProfile?.friendship_id) return;
    try {
      setIsFriendActionLoading(true);
      const ok = await acceptFriendRequest(
        displayProfile.friendship_id,
        displayProfile.profile_name
      );
      if (ok) {
        await queryClient.invalidateQueries({
          queryKey: ['user-profile', routeUsername.toLowerCase()],
        });
        toast.success(`You and ${displayProfile.profile_name} are now friends!`);
      } else {
        toast.error('Failed to accept friend request');
      }
    } finally {
      setIsFriendActionLoading(false);
    }
  };

  const canViewContactDetails = Boolean(
    displayProfile &&
      (isMe || isAcceptedFriend || displayProfile.friendship_status === 'accepted')
  );

  return (
    <>
      <Head>
        <title>
          {isMe
            ? 'Your Profile — LoopChat'
            : displayProfile
            ? `${effectiveDisplayName} (@${displayProfile.username}) — LoopChat`
            : 'Profile — LoopChat'}
        </title>
      </Head>

      <div className="h-dvh w-full bg-[#090c0f] text-[#f4f7fa] flex overflow-hidden font-sans">
        {/* LEFT COLUMN: Sidebar (Desktop always visible, hidden on mobile) */}
        <div className="hidden md:flex shrink-0">
          <ChatsSidebar hideOnMobileIfSelected={false} />
        </div>

        {/* RIGHT COLUMN: Profile View */}
        <main className="flex-1 flex flex-col bg-[#090c0f] overflow-hidden">
          {/* Header matching 73px height */}
          <header className="h-[73px] px-6 border-b border-[#27303a] bg-[#17191C] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => router.push('/chats')}
                className="p-1.5 -ml-1.5 rounded-lg text-[#f4f7fa] hover:text-[#087cff] hover:bg-[#151a20] transition cursor-pointer"
                title="Back to chats"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <h2 className="text-xl font-medium text-[#f4f7fa]">
                {isMe ? 'Your profile' : 'Profile'}
              </h2>
            </div>

            {/* 3-Dots Menu: ONLY visible when viewing a friend's profile (hidden on /profile/me) */}
            {!isMe && displayProfile && isAcceptedFriend && (
              <div className="relative" ref={moreMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsMoreMenuOpen((prev) => !prev)}
                  className="p-2 text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] rounded-lg transition cursor-pointer"
                  title="Profile options"
                  aria-label="Profile options"
                >
                  <MoreVertical className="w-5 h-5" />
                </button>

                {isMoreMenuOpen && (
                  <div className="absolute right-0 top-full mt-2 w-52 bg-[#151a20] border border-[#27303a] rounded-xl shadow-2xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                    <button
                      type="button"
                      onClick={handleOpenNicknameModal}
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer text-left"
                    >
                      <Pencil className="w-4 h-4 text-[#9aa4ae]" />
                      <span>Edit Nickname</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsMoreMenuOpen(false);
                        setIsRemoveModalOpen(true);
                      }}
                      className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-rose-400 hover:bg-rose-500/10 transition cursor-pointer text-left"
                    >
                      <UserMinus className="w-4 h-4 text-rose-400" />
                      <span>Remove Friend</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </header>

          {/* Profile Details Container */}
          <div className="flex-1 overflow-y-auto p-6 md:p-12 lg:p-16">
            {isLoadingProfile && !displayProfile ? (
              <ProfileDetailsSkeleton />
            ) : notFound || !displayProfile ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto">
                <div className="w-16 h-16 rounded-full bg-[#151a20] border border-[#27303a] flex items-center justify-center text-2xl font-bold text-[#9aa4ae] mb-4">
                  ?
                </div>
                <h3 className="text-xl font-semibold text-[#f4f7fa]">User not found</h3>
                <p className="text-sm text-[#9aa4ae] mt-2 mb-6">
                  We couldn&apos;t find a LoopChat profile for @{routeUsername}.
                </p>
                <button
                  type="button"
                  onClick={() => router.push('/chats')}
                  className="rounded-lg bg-[#087cff] hover:bg-[#076fe6] px-5 py-2.5 text-sm font-semibold text-white transition cursor-pointer"
                >
                  Back to chats
                </button>
              </div>
            ) : (
              <div className="max-w-4xl mx-auto">
                {/* Hero Profile Row */}
                <div className="flex flex-col md:flex-row items-center md:items-start gap-8 md:gap-12 mb-10">
                  {/* Avatar: size-48 rounded-full object-cover ring-4 ring-[#252a30] */}
                  <div className="relative shrink-0">
                    {displayProfile.avatar_url ? (
                      <img
                        src={displayProfile.avatar_url}
                        alt={effectiveDisplayName}
                        className="size-48 rounded-full object-cover ring-4 ring-[#252a30] shadow-2xl"
                      />
                    ) : (
                      <div className="size-48 rounded-full bg-[#1c2734] ring-4 ring-[#252a30] flex items-center justify-center text-6xl font-bold text-[#087cff] shadow-2xl">
                        {effectiveDisplayName.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    {isFriendOnline && (
                      <span
                        className="absolute bottom-3 right-3 w-5 h-5 bg-emerald-500 rounded-full ring-4 ring-[#090c0f]"
                        title="Online"
                      />
                    )}
                  </div>

                  {/* Identity & Action Button */}
                  <div className="flex-1 w-full">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 w-full">
                      <div>
                        {/* Display name (Nickname if set, else real profile name) with Copy button */}
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <h1 className="text-3xl font-semibold text-[#f4f7fa]">
                            {effectiveDisplayName}
                          </h1>
                          <button
                            type="button"
                            onClick={() => handleCopy(effectiveDisplayName, 'Profile Name')}
                            className="p-1 text-[#9aa4ae] hover:text-[#f4f7fa] transition cursor-pointer"
                            title="Copy name"
                          >
                            {copiedField === 'Profile Name' ? (
                              <Check className="w-4 h-4 text-emerald-400" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>
                        </div>

                        {/* Username & original name indicator if nicknamed */}
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <p className="text-base font-normal text-[#aeb7c0]">
                            @{displayProfile.username}
                          </p>
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(`@${displayProfile.username}`, 'Username')
                            }
                            className="p-1 text-[#9aa4ae] hover:text-[#f4f7fa] transition cursor-pointer"
                            title="Copy username"
                          >
                            {copiedField === 'Username' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {!isMe && displayProfile.nickname && (
                            <span className="text-xs text-[#64748b] ml-1">
                              ({displayProfile.profile_name})
                            </span>
                          )}
                        </div>

                        {/* Bio */}
                        <p className="text-base md:text-lg font-normal text-[#dce2e8] mt-5 max-w-xl break-words leading-relaxed">
                          {displayProfile.bio || 'Hey there! I am using LoopChat'}
                        </p>

                        {/* Badge showing if this friend gave YOU a nickname */}
                        {!isMe && displayProfile.nickname_for_me && (
                          <div className="mt-4 inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#151a20] border border-[#27303a] text-xs text-[#c5ccd3]">
                            <Tag className="w-3.5 h-3.5 text-[#087cff]" />
                            <span>
                              Gave you the nickname:{' '}
                              <span className="font-semibold text-[#f4f7fa]">
                                &quot;{displayProfile.nickname_for_me}&quot;
                              </span>
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Edit profile (self) OR Friend action button */}
                      {isMe ? (
                        <button
                          type="button"
                          onClick={() => router.push('/edit-profile')}
                          className="rounded-lg bg-[#17191C] hover:bg-[#1c2734] px-5 py-2.5 text-base font-semibold text-white transition cursor-pointer self-start shadow-md active:scale-95 flex items-center gap-2 shrink-0"
                          title="Edit profile"
                        >
                          <SquarePen className="w-4 h-4" />
                          <span>Edit profile</span>
                        </button>
                      ) : canViewContactDetails ? (
                        <div className="flex flex-wrap items-center gap-2 self-start shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              selectFriendById(displayProfile.id);
                              router.push('/chats');
                            }}
                            className="rounded-lg bg-[#087cff] hover:bg-[#076fe6] px-5 py-2.5 text-base font-semibold text-white transition cursor-pointer shadow-md active:scale-95 flex items-center gap-2"
                            title="Open chat"
                          >
                            <MessageSquare className="w-4 h-4" />
                            <span>Message</span>
                          </button>
                          <button
                            type="button"
                            disabled={isFriendActionLoading}
                            onClick={async () => {
                              setIsFriendActionLoading(true);
                              const ok = await useFriendStore.getState().removeFriend(displayProfile.id);
                              if (ok) {
                                useFriendStore.getState().setSelectedFriend(null);
                                useGroupStore.getState().setSelectedGroup(null);
                                useChatStore.setState({
                                  activeConversationId: null,
                                  activeRecipientId: null,
                                });
                                toast.success('Friend removed');
                                router.push('/chats');
                              } else {
                                toast.error('Failed to remove friend');
                              }
                              setIsFriendActionLoading(false);
                            }}
                            className="rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-4 py-2.5 text-sm font-semibold text-rose-400 transition cursor-pointer flex items-center gap-2 disabled:opacity-50"
                            title="Remove friend"
                          >
                            <UserMinus className="w-4 h-4" />
                            <span>Remove friend</span>
                          </button>
                        </div>
                      ) : displayProfile.friendship_status === 'pending_sent' ? (
                        <button
                          type="button"
                          disabled={isFriendActionLoading}
                          onClick={handleCancelFriendRequest}
                          className="rounded-lg border border-[#30363d] bg-[#151a20] hover:bg-[#202731] hover:border-red-500/40 px-4 py-2.5 text-sm font-medium text-[#aeb7c0] hover:text-[#f4f7fa] self-start flex items-center gap-2 shrink-0 transition cursor-pointer disabled:opacity-50"
                          title="Click to cancel friend request"
                        >
                          {isFriendActionLoading ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Clock className="w-4 h-4" />
                          )}
                          <span>Requested</span>
                        </button>
                      ) : displayProfile.friendship_status === 'pending_received' ? (
                        <button
                          type="button"
                          disabled={isFriendActionLoading}
                          onClick={handleAcceptFriendRequestFromProfile}
                          className="rounded-lg bg-[#10b981] hover:bg-[#0da06f] px-5 py-2.5 text-sm font-semibold text-white transition cursor-pointer self-start shadow-md active:scale-95 flex items-center gap-2 shrink-0 disabled:opacity-50"
                        >
                          {isFriendActionLoading ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Check className="w-4 h-4" />
                          )}
                          <span>Accept Request</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isFriendActionLoading}
                          onClick={handleSendFriendRequest}
                          className="rounded-lg bg-[#087cff] hover:bg-[#076fe6] px-5 py-2.5 text-sm font-semibold text-white transition cursor-pointer self-start shadow-md active:scale-95 flex items-center gap-2 shrink-0 disabled:opacity-50"
                        >
                          {isFriendActionLoading ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <UserPlus className="w-4 h-4" />
                          )}
                          <span>Add Friend</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Detail rows container with top divider */}
                <div className="w-full border-t border-[#30363d]">
                  {/* Phone Number & Email: ONLY rendered for self or accepted friends */}
                  {canViewContactDetails && (
                    <>
                      {/* Detail row 1: Phone Number */}
                      <div className="border-b border-[#30363d] py-7 flex items-start justify-between gap-6">
                        <div className="flex items-start gap-6">
                          <Phone className="w-5 h-5 text-[#9aa4ae] mt-1 shrink-0" />
                          <div>
                            <p className="text-sm font-normal text-[#9aa4ae] mb-1">Phone Number</p>
                            <p className="text-base font-medium text-[#f4f7fa]">
                              {displayProfile.phone_number || 'Not provided'}
                            </p>
                          </div>
                        </div>

                        {displayProfile.phone_number && (
                          <button
                            type="button"
                            onClick={() =>
                              handleCopy(displayProfile.phone_number!, 'Phone Number')
                            }
                            className="p-2 text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#151a20] rounded-lg transition cursor-pointer self-center"
                            title="Copy phone number"
                          >
                            {copiedField === 'Phone Number' ? (
                              <Check className="w-4 h-4 text-emerald-400" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>
                        )}
                      </div>

                      {/* Detail row 2: Email (with Copy button) */}
                      <div className="border-b border-[#30363d] py-7 flex items-start justify-between gap-6">
                        <div className="flex items-start gap-6">
                          <Mail className="w-5 h-5 text-[#9aa4ae] mt-1 shrink-0" />
                          <div>
                            <p className="text-sm font-normal text-[#9aa4ae] mb-1">Email</p>
                            <p className="text-base font-medium text-[#f4f7fa]">
                              {displayProfile.email || 'Not provided'}
                            </p>
                          </div>
                        </div>

                        {displayProfile.email && (
                          <button
                            type="button"
                            onClick={() => handleCopy(displayProfile.email!, 'Email')}
                            className="p-2 text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#151a20] rounded-lg transition cursor-pointer self-center"
                            title="Copy email"
                          >
                            {copiedField === 'Email' ? (
                              <Check className="w-4 h-4 text-emerald-400" />
                            ) : (
                              <Copy className="w-4 h-4" />
                            )}
                          </button>
                        )}
                      </div>
                    </>
                  )}

                  {/* Detail row 3: Total Friends */}
                  <div className="border-b border-[#30363d] py-7 flex items-start gap-6">
                    <Users className="w-5 h-5 text-[#9aa4ae] mt-1 shrink-0" />
                    <div>
                      <p className="text-sm font-normal text-[#9aa4ae] mb-1">Total Friends</p>
                      <p className="text-base font-medium text-[#f4f7fa]">
                        {displayProfile.total_friends}{' '}
                        {displayProfile.total_friends === 1 ? 'friend' : 'friends'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {!isMe && conversationId && (
              <div className="mt-6 w-full">
                <SharedMediaSection conversationId={conversationId} />
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Modal 1: Edit Nickname */}
      {isNicknameModalOpen && displayProfile && (
        <div
          onClick={() => setIsNicknameModalOpen(false)}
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
                onClick={() => setIsNicknameModalOpen(false)}
                className="p-1 rounded-lg text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[#9aa4ae] mb-4">
              Only you will see this nickname instead of{' '}
              <span className="text-[#f4f7fa] font-medium">
                {displayProfile.profile_name}
              </span>
              . {displayProfile.profile_name} will be notified that you gave them a nickname.
            </p>

            <form onSubmit={(e) => handleSaveNickname(e, false)} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#c5ccd3]">
                  Nickname
                </label>
                <input
                  type="text"
                  value={nicknameInput}
                  onChange={(e) => setNicknameInput(e.target.value)}
                  placeholder={`Enter nickname for @${displayProfile.username}`}
                  maxLength={50}
                  autoFocus
                  className="w-full rounded-lg border border-[#30363d] bg-transparent px-3.5 py-2.5 text-sm text-[#f4f7fa] focus:border-[#087cff] focus:outline-none transition"
                />
              </div>

              <div className="flex items-center justify-between pt-2">
                {displayProfile.nickname ? (
                  <button
                    type="button"
                    disabled={isSavingNickname}
                    onClick={(e) => handleSaveNickname(e, true)}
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
                    onClick={() => setIsNicknameModalOpen(false)}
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

      {/* Modal 2: Remove Friend Confirmation */}
      {isRemoveModalOpen && displayProfile && (
        <div
          onClick={() => setIsRemoveModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#151a20] border border-[#27303a] rounded-2xl p-6 shadow-2xl text-[#f4f7fa] animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-lg font-semibold text-[#f4f7fa]">Remove Friend</h3>
              <button
                type="button"
                onClick={() => setIsRemoveModalOpen(false)}
                className="p-1 rounded-lg text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-sm text-[#9aa4ae] leading-relaxed mb-6">
              Are you sure you want to remove{' '}
              <span className="text-[#f4f7fa] font-semibold">
                {effectiveDisplayName}
              </span>{' '}
              (@{displayProfile.username}) from your friends list?
            </p>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setIsRemoveModalOpen(false)}
                className="px-4 py-2 rounded-lg text-sm text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isRemovingFriend}
                onClick={handleConfirmRemoveFriend}
                className="px-5 py-2 rounded-lg text-sm bg-rose-600 hover:bg-rose-500 text-white font-medium shadow-sm transition cursor-pointer flex items-center gap-2 disabled:opacity-50"
              >
                {isRemovingFriend && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Remove Friend</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
