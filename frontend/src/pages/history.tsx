import React, { useEffect, useRef, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import {
  ArrowLeft,
  Phone,
  Video,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import ChatsSidebar from '@/components/ChatsSidebar';
import MobileBottomNav from '@/components/MobileBottomNav';
import { ProfilePageSkeleton, SearchDropdownSkeleton } from '@/components/Skeletons';
import { apiGet } from '@/lib/api';
import { useAuthStore } from '@/store/useAuthStore';
import { useCallStore } from '@/store/useCallStore';

interface CallHistoryItem {
  id: string;
  conversation_id: string;
  caller_id: string;
  is_outgoing: boolean;
  call_type: 'audio' | 'video';
  status: 'completed' | 'missed' | 'declined' | 'cancelled';
  duration_seconds: number;
  started_at: string;
  ended_at: string;
  is_group: boolean;
  group_name: string | null;
  peer: {
    id: string;
    username: string;
    profile_name: string;
    avatar_url: string | null;
  } | null;
}

type HistoryFilter = 'all' | 'audio' | 'video' | 'missed';

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function CallHistoryPage() {
  const router = useRouter();
  const { user, isLoading: isAuthLoading } = useAuthStore();
  const [calls, setCalls] = useState<CallHistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [search, setSearch] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    useCallStore.getState().clearMissedCallBadge();
  }, []);

  useEffect(() => {
    if (!isAuthLoading && !user) {
      router.push('/login');
    }
  }, [isAuthLoading, user, router]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    setIsLoading(true);
    apiGet<{ calls: CallHistoryItem[]; has_more: boolean; next_cursor: string | null }>(
      '/api/calls/history?limit=30'
    )
      .then((res) => {
        if (!cancelled) {
          setCalls(res?.calls || []);
          setHasMore(Boolean(res?.has_more));
          setNextCursor(res?.next_cursor || null);
        }
      })
      .catch(() => {
        if (!cancelled) toast.error('Failed to load call history');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    if (!hasMore || isLoadingMore || !nextCursor) return;
    const el = loadMoreRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setIsLoadingMore(true);
          apiGet<{ calls: CallHistoryItem[]; has_more: boolean; next_cursor: string | null }>(
            `/api/calls/history?before=${encodeURIComponent(nextCursor)}&limit=30`
          )
            .then((res) => {
              setCalls((prev) => [...prev, ...(res?.calls || [])]);
              setHasMore(Boolean(res?.has_more));
              setNextCursor(res?.next_cursor || null);
            })
            .catch(() => {
              toast.error('Failed to load more call history');
            })
            .finally(() => {
              setIsLoadingMore(false);
            });
        }
      },
      { threshold: 0.1 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, isLoadingMore, nextCursor]);

  if (isAuthLoading || !user) {
    return <ProfilePageSkeleton />;
  }

  const filteredCalls = calls.filter((item) => {
    if (filter === 'audio' && item.call_type !== 'audio') return false;
    if (filter === 'video' && item.call_type !== 'video') return false;
    if (filter === 'missed' && item.status !== 'missed' && item.status !== 'declined') return false;

    const q = search.trim().toLowerCase();
    if (!q) return true;
    const name = (item.group_name || item.peer?.profile_name || '').toLowerCase();
    const uname = (item.peer?.username || '').toLowerCase();
    return name.includes(q) || uname.includes(q);
  });

  return (
    <>
      <Head>
        <title>Call History — LoopChat</title>
      </Head>

      <div className="h-dvh w-full bg-[#090c0f] text-[#f4f7fa] flex overflow-hidden font-sans">
        {/* Left Sidebar (Desktop) */}
        <aside className="hidden md:flex md:w-[384px] lg:w-[524px] flex-col border-r border-[#27303a] bg-[#17191C] shrink-0">
          <ChatsSidebar />
        </aside>

        {/* Right Call History Panel */}
        <main className="flex-1 flex flex-col bg-[#090c0f] min-w-0">
          <header className="h-[73px] px-4 md:px-6 border-b border-[#27303a] bg-[#17191C] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => router.push('/chats')}
                className="p-2 rounded-lg text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#151a20] transition cursor-pointer"
                title="Back to chats"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <h1 className="text-lg font-semibold">Call History</h1>
            </div>
          </header>

          {/* Filters & Search */}
          <div className="p-4 md:px-8 border-b border-[#27303a] bg-[#0d1116] space-y-3">
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-[#747881] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search call history..."
                className="w-full pl-10 pr-4 py-2 rounded-xl bg-[#151a20] border border-[#27303a] text-sm text-[#f4f7fa] placeholder-[#747881] focus:outline-none focus:border-[#087cff]"
              />
            </div>

            <div className="flex items-center gap-2 overflow-x-auto">
              {(
                [
                  { key: 'all', label: 'All' },
                  { key: 'audio', label: 'Voice Calls' },
                  { key: 'video', label: 'Video Calls' },
                  { key: 'missed', label: 'Missed' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-medium border transition cursor-pointer shrink-0 ${
                    filter === tab.key
                      ? 'bg-[#087cff] border-[#087cff] text-white'
                      : 'bg-[#151a20] border-[#27303a] text-[#99a5b2] hover:text-[#f4f7fa]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Calls List */}
          <div className="flex-1 overflow-y-auto p-4 pb-20 md:px-8 md:pb-6">
            {isLoading ? (
              <div className="max-w-2xl">
                <SearchDropdownSkeleton count={6} />
              </div>
            ) : filteredCalls.length === 0 ? (
              <div className="py-16 text-center text-sm text-[#747881]">
                No call history found.
              </div>
            ) : (
              <div className="max-w-2xl divide-y divide-[#27303a]/50">
                {filteredCalls.map((item) => {
                  const displayName = item.group_name || item.peer?.profile_name || 'Unknown';
                  const statusLabel =
                    item.status === 'completed' && item.duration_seconds > 0
                      ? formatDuration(item.duration_seconds)
                      : item.status;

                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-4 py-3.5"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        {item.peer?.avatar_url ? (
                          <img
                            src={item.peer.avatar_url}
                            alt={displayName}
                            className="w-11 h-11 rounded-full object-cover border border-[#27303a] shrink-0"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-sm font-semibold text-[#087cff] shrink-0">
                            {displayName.slice(0, 1).toUpperCase()}
                          </div>
                        )}

                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#f4f7fa] truncate">
                            {displayName}
                          </p>
                          <div className="flex items-center gap-1.5 text-xs text-[#99a5b2] mt-0.5">
                            {item.call_type === 'video' ? (
                              <Video
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  item.status === 'missed' || item.status === 'declined'
                                    ? 'text-red-400'
                                    : item.is_outgoing
                                      ? 'text-emerald-400'
                                      : 'text-[#087cff]'
                                }`}
                              />
                            ) : item.status === 'missed' || item.status === 'declined' ? (
                              <PhoneMissed className="w-3.5 h-3.5 text-red-400 shrink-0" />
                            ) : item.is_outgoing ? (
                              <PhoneOutgoing className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : (
                              <PhoneIncoming className="w-3.5 h-3.5 text-[#087cff] shrink-0" />
                            )}
                            <span className="capitalize">{statusLabel}</span>
                            <span>•</span>
                            <span>
                              {new Date(item.started_at).toLocaleString([], {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </div>
                        </div>
                      </div>

                      {item.peer && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              useCallStore.getState().startCall(
                                {
                                  id: item.peer!.id,
                                  username: item.peer!.username,
                                  profile_name: item.peer!.profile_name,
                                  avatar_url: item.peer!.avatar_url,
                                },
                                item.conversation_id,
                                'audio'
                              )
                            }
                            className="p-2 rounded-full bg-[#151a20] hover:bg-[#202731] border border-[#27303a] text-[#f4f7fa] transition cursor-pointer"
                            title="Voice call"
                          >
                            <Phone className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              useCallStore.getState().startCall(
                                {
                                  id: item.peer!.id,
                                  username: item.peer!.username,
                                  profile_name: item.peer!.profile_name,
                                  avatar_url: item.peer!.avatar_url,
                                },
                                item.conversation_id,
                                'video'
                              )
                            }
                            className="p-2 rounded-full bg-[#151a20] hover:bg-[#202731] border border-[#27303a] text-[#f4f7fa] transition cursor-pointer"
                            title="Video call"
                          >
                            <Video className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
                {hasMore && (
                  <div ref={loadMoreRef} className="py-4 text-center text-xs text-[#99a5b2]">
                    {isLoadingMore ? 'Loading more calls...' : 'Scroll for more'}
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      </div>
      <MobileBottomNav />
    </>
  );
}
