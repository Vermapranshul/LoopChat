import React, { useEffect } from 'react';
import { useRouter } from 'next/router';
import { Users, Loader2, Phone } from 'lucide-react';
import Header from './Header';
import FriendSearchBar from './FriendSearchBar';
import { useFriendStore } from '@/store/useFriendStore';
import { useChatStore } from '@/store/useChatStore';
import { useGroupStore } from '@/store/useGroupStore';

interface ChatsSidebarProps {
  className?: string;
  hideOnMobileIfSelected?: boolean;
}

export default function ChatsSidebar({ className = '', hideOnMobileIfSelected = true }: ChatsSidebarProps) {
  const router = useRouter();
  const {
    acceptedFriends,
    selectedFriend,
    setSelectedFriend,
    hasMoreFriends,
    isLoadingMoreFriends,
    fetchMoreFriends,
    onlineUserIds,
  } = useFriendStore();

  const { unreadCounts, clearUnreadForFriend, typingUsers, deletedFriendChatIds } = useChatStore();
  const { groups, selectedGroup, fetchGroups } = useGroupStore();

  useEffect(() => {
    if (groups.length === 0) {
      fetchGroups();
    }
  }, [groups.length, fetchGroups]);

  // Infinite Scroll: Load more friends on sidebar bottom scroll
  const handleScrollFriends = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    if (
      target.scrollHeight - target.scrollTop - target.clientHeight < 40 &&
      hasMoreFriends &&
      !isLoadingMoreFriends
    ) {
      fetchMoreFriends();
    }
  };

  // Contacts Sorting: Active messages at top, followed by newest additions
  const filteredFriends = acceptedFriends
    .filter((f) => !deletedFriendChatIds.includes(f.friend.id))
    .sort((a, b) => {
      if (a.last_message_at && b.last_message_at) {
        return new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime();
      }
      if (a.last_message_at && !b.last_message_at) return -1;
      if (!a.last_message_at && b.last_message_at) return 1;

      const timeA = new Date(a.friends_since).getTime();
      const timeB = new Date(b.friends_since).getTime();
      return timeB - timeA;
    });

  return (
    <aside
      className={`w-full md:w-[384px] lg:w-[524px] 2xl:w-[524px] flex flex-col border-r border-[#27303a] bg-[#17191C] shrink-0 transition-all ${
        hideOnMobileIfSelected && selectedFriend ? 'hidden md:flex' : 'flex'
      } ${className}`}
    >
      {/* Header sits right at the top of the left column */}
      <Header />

      {/* API-Powered Search Within Friends + New Group + Call History */}
      <div className="flex items-center gap-1.5 pr-3">
        <div className="flex-1 min-w-0">
          <FriendSearchBar />
        </div>
        <button
          type="button"
          onClick={() => router.push('/chats?createGroup=1')}
          className="p-2.5 rounded-xl bg-[#151a20] border border-[#27303a] text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer shrink-0"
          title="Create Group"
        >
          <Users className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => router.push('/history')}
          className="p-2.5 rounded-xl bg-[#151a20] border border-[#27303a] text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer shrink-0"
          title="Call History"
        >
          <Phone className="w-4 h-4" />
        </button>
      </div>

      {/* Friends / Conversations List with Infinite Scroll */}
      <div
        onScroll={handleScrollFriends}
        className="flex-1 overflow-y-auto"
      >
        {groups.map((g) => {
          const isGroupSelected = selectedGroup?.id === g.id && router.pathname === '/chats';
          return (
            <button
              key={`sidebar-group-${g.id}`}
              type="button"
              onClick={() => router.push(`/chats?group=${g.id}`)}
              className={`w-full flex items-center gap-3.5 px-4 py-3.5 text-left transition cursor-pointer ${
                isGroupSelected ? 'bg-[#151a20]' : 'hover:bg-[#151a20]/60'
              }`}
            >
              <div className="w-12 h-12 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-[#087cff] shrink-0 overflow-hidden">
                {g.avatar_url ? (
                  <img src={g.avatar_url} alt={g.name} className="w-full h-full object-cover" />
                ) : (
                  <Users className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-base font-medium text-[#f4f7fa] truncate">{g.name}</p>
                <p className="text-xs text-[#99a5b2] truncate mt-0.5">
                  {g.has_left
                    ? 'You left this group'
                    : g.last_message_text || `${g.participant_ids.length} members`}
                </p>
              </div>
            </button>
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
            const isSelected = selectedFriend?.friend.id === f.friend.id && router.pathname === '/chats';

            // Calculate unread count
            const unreadCount = isSelected
              ? 0
              : (unreadCounts[f.friend.id] !== undefined ? unreadCounts[f.friend.id] : (f.unread_count || 0));

            return (
              <button
                key={f.friendship_id}
                type="button"
                onClick={() => {
                  if (selectedFriend?.friend.id === f.friend.id && router.pathname === '/chats') return;
                  setSelectedFriend(f);
                  clearUnreadForFriend(f.friend.id);
                  if (router.pathname !== '/chats') {
                    router.push('/chats');
                  }
                }}
                className={`w-full text-left p-3.5 flex items-center gap-3.5 transition cursor-pointer select-none border-b-0 ${
                  isSelected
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
                  <div className="flex items-center justify-between mb-1">
                    <h4 className="text-base font-semibold text-[#f4f7fa] truncate">
                      {f.friend.nickname || f.friend.profile_name}
                    </h4>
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
              </button>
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
  );
}
