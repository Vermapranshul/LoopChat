import React, { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/router';
import { Search, X, MessageSquare } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { useFriendStore, AcceptedFriend } from '@/store/useFriendStore';
import { useGroupStore } from '@/store/useGroupStore';
import { useChatStore } from '@/store/useChatStore';

interface MessageSearchResult {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_username: string;
  sender_name: string;
  content: string;
  created_at: string;
}
import { SearchDropdownSkeleton } from '@/components/Skeletons';

interface FriendSearchBarProps {
  onSelectFriend?: (friend: AcceptedFriend) => void;
}

export default function FriendSearchBar({ onSelectFriend }: FriendSearchBarProps) {
  const router = useRouter();
  const onlineUserIds = useFriendStore((s) => s.onlineUserIds);
  const upsertAcceptedFriend = useFriendStore((s) => s.upsertAcceptedFriend);
  const setSelectedFriend = useFriendStore((s) => s.setSelectedFriend);
  const clearUnreadForFriend = useChatStore((s) => s.clearUnreadForFriend);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AcceptedFriend[]>([]);
  const [messageResults, setMessageResults] = useState<MessageSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Debounced API search against GET /api/friends?q=...
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setMessageResults([]);
      setIsOpen(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    setIsOpen(true);

    let isCancelled = false;
    const timer = setTimeout(async () => {
      try {
        const [friendRes, msgRes] = await Promise.all([
          apiGet<{ friends: AcceptedFriend[] }>(
            `/api/friends?q=${encodeURIComponent(trimmed)}&limit=20`
          ).catch(() => ({ friends: [] })),
          trimmed.length >= 2
            ? apiGet<{ results: MessageSearchResult[] }>(
                `/api/messages/search?q=${encodeURIComponent(trimmed)}&limit=15`
              ).catch(() => ({ results: [] }))
            : Promise.resolve({ results: [] }),
        ]);
        if (!isCancelled) {
          setResults(friendRes?.friends || []);
          setMessageResults(msgRes?.results || []);
        }
      } catch (err) {
        console.error('Friend search failed:', err);
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    }, 250);

    return () => {
      isCancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const handleOpenChat = (f: AcceptedFriend) => {
    upsertAcceptedFriend(f);
    useChatStore.setState((s) => ({
      deletedFriendChatIds: s.deletedFriendChatIds.filter((id) => id !== f.friend.id),
    }));

    setIsOpen(false);
    setQuery('');

    if (onSelectFriend) {
      onSelectFriend(f);
    } else {
      setSelectedFriend(f);
      clearUnreadForFriend(f.friend.id);
      if (router.pathname !== '/chats') {
        router.push(`/chats?chat=${encodeURIComponent(f.friend.username)}`);
      }
    }
  };

  return (
    <div ref={containerRef} className="relative px-3.5 py-2.5 border-b border-[#27303a]/70 bg-[#17191C] shrink-0">
      <div className="relative flex items-center">
        <Search className="w-4 h-4 text-[#64748b] absolute left-3 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => {
            if (query.trim().length > 0) setIsOpen(true);
          }}
          placeholder="Search chats & friends"
          className="w-full py-2 pl-9 pr-8 rounded-xl bg-[#151a20] border border-[#27303a] text-base md:text-sm text-[#f4f7fa] placeholder-[#64748b] outline-none focus:border-[#087cff] focus:ring-1 focus:ring-[#087cff] transition"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setResults([]);
              setIsOpen(false);
            }}
            className="absolute right-2.5 p-0.5 text-[#64748b] hover:text-[#f4f7fa] transition cursor-pointer"
            title="Clear search"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Floating Friend Results Dropdown (Matches Header SearchBar UX) */}
      {isOpen && (
        <div className="absolute left-3.5 right-3.5 top-full mt-1 max-h-80 overflow-y-auto rounded-2xl border border-[#27303a] bg-[#17191C] shadow-2xl z-50 p-2 space-y-1">
          {loading ? (
            <SearchDropdownSkeleton count={3} />
          ) : results.length === 0 && messageResults.length === 0 ? (
            <div className="p-4 text-center text-xs text-[#99a5b2]">
              No friends or messages found matching &quot;{query.trim()}&quot;
            </div>
          ) : (
            <>
              {results.map((f) => {
              const displayName = f.friend.nickname || f.friend.profile_name;
              const isOnline = onlineUserIds.includes(f.friend.id);

              return (
                <div
                  key={f.friendship_id}
                  onClick={() => {
                    setIsOpen(false);
                    setQuery('');
                    // router.push(`/profile/${f.friend.username}`);
                    handleOpenChat(f);
                  }}
                  className="flex items-center justify-between p-2.5 rounded-xl hover:bg-[#151a20] transition group cursor-pointer"
                  title={`View @${f.friend.username}'s profile`}
                >
                  {/* Friend Avatar & Name / Nickname */}
                  <div className="flex items-center gap-3 min-w-0 pr-2">
                    <div className="relative shrink-0">
                      <div className="w-9 h-9 rounded-full bg-[#1c232d] border border-[#27303a] flex items-center justify-center text-xs font-semibold text-[#f4f7fa] uppercase overflow-hidden">
                        {f.friend.avatar_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={f.friend.avatar_url}
                            alt={displayName}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          displayName.slice(0, 2).toUpperCase()
                        )}
                      </div>
                      {isOnline && (
                        <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-emerald-500 rounded-full border-2 border-[#17191C]" />
                      )}
                    </div>

                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#f4f7fa] group-hover:text-[#087cff] transition truncate">
                        {displayName}
                      </p>
                      <p className="text-xs text-[#99a5b2] truncate">
                        @{f.friend.username}
                        {f.friend.nickname && f.friend.nickname !== f.friend.profile_name
                          ? ` · ${f.friend.profile_name}`
                          : ''}
                      </p>
                    </div>
                  </div>

                  {/* Direct Message Icon */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenChat(f);
                    }}
                    className="shrink-0 p-2 rounded-lg text-[#f4f7fa] hover:text-[#087cff] hover:bg-[#202731] active:scale-95 transition cursor-pointer"
                    title={`Message ${displayName}`}
                  >
                    <MessageSquare className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
              {messageResults.length > 0 && (
                <div className="pt-2 mt-1 border-t border-[#27303a]/70">
                  <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748b]">
                    Messages
                  </p>
                  {messageResults.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setIsOpen(false);
                        setQuery('');
                        const friendMatch = useFriendStore
                          .getState()
                          .acceptedFriends.find((f) => f.conversation_id === m.conversation_id);
                        const groupMatch = useGroupStore
                          .getState()
                          .groups.find((g) => g.id === m.conversation_id);
                        if (friendMatch) {
                          handleOpenChat(friendMatch);
                        } else if (groupMatch) {
                          useFriendStore.getState().setSelectedFriend(null);
                          useGroupStore.getState().setSelectedGroup(groupMatch);
                          useChatStore.setState({ activeConversationId: groupMatch.id });
                        }
                        setTimeout(() => {
                          document
                            .getElementById(`msg-${m.id}`)
                            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }, 300);
                      }}
                      className="w-full text-left p-2.5 rounded-xl hover:bg-[#151a20] transition cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[#f4f7fa] truncate">
                          {m.sender_name || `@${m.sender_username}`}
                        </p>
                        <span className="text-[10px] text-[#64748b] shrink-0">
                          {new Date(m.created_at).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="text-xs text-[#99a5b2] truncate mt-0.5">{m.content}</p>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
