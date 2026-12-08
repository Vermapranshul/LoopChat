import React, { useState, useEffect, useRef } from 'react';
import { Bell, Check, UserCheck, Inbox, MessageSquare, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { useFriendStore } from '@/store/useFriendStore';
import { useGroupStore } from '@/store/useGroupStore';

export default function NotificationBell() {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'received' | 'accepted'>('received');
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Read data from Zustand RAM (0 network calls on open/click!)
  const {
    pendingRequests,
    acceptedFriends,
    isLoading,
    acceptFriendRequest,
  } = useFriendStore();
  const {
    pendingInvites,
    acceptGroupInvite,
    declineGroupInvite,
    fetchPendingInvites,
  } = useGroupStore();

  useEffect(() => {
    fetchPendingInvites();
  }, [fetchPendingInvites]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleToggle = () => {
    setIsOpen((prev) => !prev);
  };

  const handleAccept = async (friendshipId: string, senderName: string) => {
    const success = await acceptFriendRequest(friendshipId, senderName);
    // if (success) {
    //   toast.success(`You and ${senderName} are now friends!`);
    // } else {
    //   toast.error('Failed to accept friend request');
    // }
  };

  const totalReceived = pendingRequests.length + pendingInvites.length;
  const hasUnread = totalReceived > 0;

  return (
    <div ref={dropdownRef} className="relative">
      {/* Bell Button (Color matches hamburger menu text-[#f4f7fa]) */}
      <button
        type="button"
        onClick={handleToggle}
        className="relative  rounded-xl text-[#f4f7fa] hover:bg-[#151a20] active:scale-95 transition cursor-pointer"
        title="Notifications"
        aria-label="Notifications"
      >
        <Bell className="w-5 h-5" />

        {/* Small Red Circle Badge when receiving friend request */}
        {hasUnread && (
          <span className="absolute top-1.5 right-1.5 flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500 ring-2 ring-[#0d1116]" />
          </span>
        )}
      </button>

      {/* Floating Notifications Dropdown with comfortable right margin/inset */}
      {isOpen && (
        <div className="fixed inset-x-4 top-[72px] sm:inset-x-auto sm:absolute sm:right-0 sm:top-full sm:mt-3 w-auto sm:w-96 rounded-2xl border border-[#27303a] bg-[#17191C] shadow-2xl z-50 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150">
          {/* Header */}
          <div className="p-4 pb-2 border-b border-[#27303a]">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-semibold text-[#f4f7fa]">Notifications</h3>
            </div>

            {/* 2 Tabs: Requests Received & Requests Accepted */}
            <div className="flex bg-[#151a20] p-1 rounded-xl border border-[#27303a]">
              <button
                type="button"
                onClick={() => setActiveTab('received')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition ${
                  activeTab === 'received'
                    ? 'bg-[#27303a] text-[#f4f7fa] shadow-sm'
                    : 'text-[#99a5b2] hover:text-[#f4f7fa]'
                }`}
              >
                Requests Received {pendingRequests.length > 0 ? `(${pendingRequests.length})` : ''}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('accepted')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition ${
                  activeTab === 'accepted'
                    ? 'bg-[#27303a] text-[#f4f7fa] shadow-sm'
                    : 'text-[#99a5b2] hover:text-[#f4f7fa]'
                }`}
              >
                Requests Accepted {acceptedFriends.length > 0 ? `(${acceptedFriends.length})` : ''}
              </button>
            </div>
          </div>

          {/* Tab Content */}
          <div className="max-h-80 overflow-y-auto p-2 divide-y divide-[#27303a]/50">
            {isLoading ? (
              <div className="py-8 text-center text-xs text-[#99a5b2] flex items-center justify-center gap-2">
                <span className="w-3.5 h-3.5 border-2 border-[#087cff] border-t-transparent rounded-full animate-spin" />
                Loading notifications...
              </div>
            ) : activeTab === 'received' ? (
              // TAB 1: REQUESTS RECEIVED (Friend Requests + Group Invites)
              totalReceived === 0 ? (
                <div className="py-10 text-center flex flex-col items-center justify-center text-[#99a5b2]">
                  <Inbox className="w-8 h-8 text-[#333d47] mb-2" />
                  <p className="text-sm font-medium text-[#f4f7fa]">No pending requests</p>
                  <p className="text-xs text-[#576472] mt-0.5">When someone adds you, it appears here</p>
                </div>
              ) : (
                <>
                  {pendingInvites.map((inv) => (
                    <div
                      key={`group-inv-${inv.id}`}
                      className="p-3 flex items-center justify-between gap-3 hover:bg-[#151a20]/60 rounded-xl transition"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 shrink-0 rounded-full bg-[#1c232d] border border-[#27303a] flex items-center justify-center text-xs font-semibold text-[#087cff] overflow-hidden">
                          {inv.group.avatar_url ? (
                            <img
                              src={inv.group.avatar_url}
                              alt={inv.group.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Users className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#f4f7fa] truncate">
                            {inv.group.name}
                          </p>
                          <p className="text-xs text-[#99a5b2] truncate">
                            Invited by {inv.sender.profile_name}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await acceptGroupInvite(inv.id);
                            if (ok) toast.success(`Joined ${inv.group.name}`);
                          }}
                          className="p-1.5 rounded-lg bg-[#10b981] hover:bg-[#0da06f] text-white transition cursor-pointer"
                          title="Accept Group Invite"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => declineGroupInvite(inv.id)}
                          className="p-1.5 rounded-lg bg-[#202731] hover:bg-red-500/20 text-[#99a5b2] hover:text-red-400 transition cursor-pointer"
                          title="Decline Group Invite"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {pendingRequests.map((req) => (
                  <div
                    key={req.friendship_id}
                    className="p-3 flex items-center justify-between gap-3 hover:bg-[#151a20]/60 rounded-xl transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 shrink-0 rounded-full bg-[#1c232d] border border-[#27303a] flex items-center justify-center text-xs font-semibold text-[#f4f7fa] uppercase overflow-hidden">
                        {req.sender.avatar_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={req.sender.avatar_url}
                            alt={req.sender.username}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          req.sender.profile_name?.[0] || req.sender.username[0]
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#f4f7fa] truncate">
                          {req.sender.profile_name}
                        </p>
                        <p className="text-xs text-[#99a5b2] truncate">@{req.sender.username}</p>
                      </div>
                    </div>

                    {/* Accept Button */}
                    <button
                      type="button"
                      onClick={() => handleAccept(req.friendship_id, req.sender.profile_name)}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-[#10b981] hover:bg-[#0da06f] active:scale-95 text-white text-xs font-medium flex items-center gap-1.5 transition shadow-sm cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Accept
                    </button>
                  </div>
                ))}
                </>
              )
            ) : (
              // TAB 2: REQUESTS ACCEPTED
              acceptedFriends.length === 0 ? (
                <div className="py-10 text-center flex flex-col items-center justify-center text-[#99a5b2]">
                  <UserCheck className="w-8 h-8 text-[#333d47] mb-2" />
                  <p className="text-sm font-medium text-[#f4f7fa]">No accepted friends yet</p>
                  <p className="text-xs text-[#576472] mt-0.5">Friends you connect with will appear here</p>
                </div>
              ) : (
                acceptedFriends.map((item) => (
                  <div
                    key={item.friendship_id}
                    className="p-3 flex items-center justify-between gap-3 hover:bg-[#151a20]/60 rounded-xl transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 shrink-0 rounded-full bg-[#1c232d] border border-[#27303a] flex items-center justify-center text-xs font-semibold text-[#f4f7fa] uppercase overflow-hidden">
                        {item.friend.avatar_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.friend.avatar_url}
                            alt={item.friend.username}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          (item.friend.nickname || item.friend.profile_name)?.[0] || item.friend.username[0]
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#f4f7fa] truncate">
                          {item.friend.nickname || item.friend.profile_name}
                        </p>
                        <p className="text-xs text-[#99a5b2] truncate">@{item.friend.username}</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        useFriendStore.getState().setSelectedFriend(item);
                        setIsOpen(false);
                      }}
                      className="shrink-0 p-2 rounded-lg text-[#f4f7fa] hover:text-[#087cff] hover:bg-[#151a20] transition cursor-pointer"
                      title="Open Chat"
                    >
                      <MessageSquare className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
