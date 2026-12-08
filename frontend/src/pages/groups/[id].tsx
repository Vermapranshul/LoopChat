import React, { useEffect, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import {
  ArrowLeft,
  Users,
  Shield,
  ShieldOff,
  UserPlus,
  UserMinus,
  LogOut,
  Pencil,
  Check,
  X,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import ChatsSidebar from '@/components/ChatsSidebar';
import SharedMediaSection from '@/components/SharedMediaSection';
import { ProfilePageSkeleton } from '@/components/Skeletons';
import { apiGet, apiSend } from '@/lib/api';
import { useAuthStore } from '@/store/useAuthStore';
import { useFriendStore } from '@/store/useFriendStore';
import { useGroupStore, GroupParticipant } from '@/store/useGroupStore';

interface GroupDetails {
  id: string;
  name: string;
  avatar_url?: string | null;
  created_by?: string | null;
  created_at: string;
  admin_ids: string[];
  has_left: boolean;
  participants: GroupParticipant[];
}

export default function GroupProfilePage() {
  const router = useRouter();
  const groupId = typeof router.query.id === 'string' ? router.query.id : '';
  const { user, isLoading: isAuthLoading } = useAuthStore();
  const acceptedFriends = useFriendStore((s) => s.acceptedFriends);
  const fetchGroups = useGroupStore((s) => s.fetchGroups);

  const [group, setGroup] = useState<GroupDetails | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [selectedInviteIds, setSelectedInviteIds] = useState<string[]>([]);
  const [inviteSearch, setInviteSearch] = useState('');
  const [inviteSearchResults, setInviteSearchResults] = useState<
    Array<{ id: string; username: string; profile_name: string; avatar_url?: string | null }>
  >([]);

  useEffect(() => {
    if (!isAuthLoading && !user) {
      router.push('/login');
    }
  }, [isAuthLoading, user, router]);

  const loadGroup = async () => {
    if (!groupId) return;
    setIsLoading(true);
    try {
      const res = await apiGet<{ group: GroupDetails }>(`/api/groups/${groupId}`);
      if (res?.group) {
        setGroup(res.group);
        setNameInput(res.group.name || '');
      }
    } catch {
      toast.error('Failed to load group details');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (user && router.isReady && groupId) {
      loadGroup();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, router.isReady, groupId]);

  useEffect(() => {
    if (!groupId || typeof window === 'undefined') return;
    const onGroupUpdated = (e: Event) => {
      const updatedId = (e as CustomEvent<string>).detail;
      if (updatedId === groupId) {
        loadGroup();
      }
    };
    window.addEventListener('loopchat:group-updated', onGroupUpdated);
    return () => window.removeEventListener('loopchat:group-updated', onGroupUpdated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

  useEffect(() => {
    const q = inviteSearch.trim();
    if (q.length < 2) {
      setInviteSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiGet<{
          users: Array<{ id: string; username: string; profile_name: string; avatar_url?: string | null }>;
        }>(`/api/users/search?q=${encodeURIComponent(q)}`);
        setInviteSearchResults(res?.users || []);
      } catch {
        setInviteSearchResults([]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [inviteSearch]);

  if (isAuthLoading || !user) {
    return <ProfilePageSkeleton />;
  }

  if (!router.isReady || isLoading) {
    return (
      <div className="h-dvh w-full bg-[#090c0f] text-[#f4f7fa] flex overflow-hidden font-sans">
        <aside className="hidden md:flex md:w-[384px] lg:w-[524px] flex-col border-r border-[#27303a] bg-[#17191C] shrink-0">
          <ChatsSidebar />
        </aside>
        <main className="flex-1 flex items-center justify-center bg-[#090c0f]">
          <Loader2 className="w-6 h-6 animate-spin text-[#087cff]" />
        </main>
      </div>
    );
  }

  if (!group) {
    return (
      <div className="min-h-screen w-full bg-[#090c0f] text-[#f4f7fa] flex flex-col items-center justify-center p-6">
        <p className="text-lg font-medium mb-4">Group not found</p>
        <button
          type="button"
          onClick={() => router.push('/chats')}
          className="px-4 py-2 rounded-xl bg-[#087cff] text-white text-sm font-medium cursor-pointer"
        >
          Back to Chats
        </button>
      </div>
    );
  }

  const isAdmin = group.admin_ids.includes(user.id) && !group.has_left;
  const participantIdsSet = new Set(group.participants.map((p) => p.id));
  const invitableFriends = acceptedFriends.filter((f) => !participantIdsSet.has(f.friend.id));

  const handleSaveName = async () => {
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    setIsSaving(true);
    try {
      await apiSend('PATCH', `/api/groups/${group.id}`, { name: trimmed });
      setIsEditingName(false);
      await loadGroup();
      await fetchGroups();
      toast.success('Group name updated');
    } catch {
      toast.error('Failed to update group name');
    } finally {
      setIsSaving(false);
    }
  };

  const handleMemberAction = async (payload: Record<string, unknown>, successMsg: string) => {
    setIsSaving(true);
    try {
      await apiSend('PATCH', `/api/groups/${group.id}`, payload);
      await loadGroup();
      await fetchGroups();
      toast.success(successMsg);
    } catch {
      toast.error('Action failed');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSendInvites = async () => {
    if (selectedInviteIds.length === 0) return;
    setIsSaving(true);
    try {
      await apiSend('PATCH', `/api/groups/${group.id}`, {
        add_member_ids: selectedInviteIds,
      });
      toast.success(
        `Sent ${selectedInviteIds.length} group invite${selectedInviteIds.length > 1 ? 's' : ''}`
      );
      setSelectedInviteIds([]);
      setIsInviteOpen(false);
    } catch {
      toast.error('Failed to send invites');
    } finally {
      setIsSaving(false);
    }
  };

  const handleLeaveGroup = async () => {
    setIsSaving(true);
    try {
      await apiSend('PATCH', `/api/groups/${group.id}`, { leave_group: true });
      await fetchGroups();
      toast.success('You left the group');
      router.push('/chats');
    } catch {
      toast.error('Failed to leave group');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <Head>
        <title>{group.name} — Group Profile</title>
      </Head>

      <div className="h-dvh w-full bg-[#090c0f] text-[#f4f7fa] flex overflow-hidden font-sans">
        <aside className="hidden md:flex md:w-[384px] lg:w-[524px] flex-col border-r border-[#27303a] bg-[#17191C] shrink-0">
          <ChatsSidebar />
        </aside>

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
              <h1 className="text-lg font-semibold">Group Info</h1>
            </div>
          </header>

          <div className="flex-1 overflow-y-auto p-6 md:p-12">
            <div className="max-w-2xl mx-auto space-y-8">
              {/* Group Header */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-6">
                <div className="w-24 h-24 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-3xl font-semibold text-[#087cff] shrink-0 overflow-hidden">
                  {group.avatar_url ? (
                    <img src={group.avatar_url} alt={group.name} className="w-full h-full object-cover" />
                  ) : (
                    <Users className="w-10 h-10" />
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-2">
                  {isEditingName ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        className="px-3 py-1.5 rounded-xl bg-[#151a20] border border-[#087cff] text-lg font-semibold text-[#f4f7fa] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={handleSaveName}
                        className="p-2 rounded-lg bg-[#087cff] text-white cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingName(false);
                          setNameInput(group.name);
                        }}
                        className="p-2 rounded-lg bg-[#202731] text-[#99a5b2] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-2xl font-bold truncate">{group.name}</h2>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setIsEditingName(true)}
                          className="p-1.5 rounded-lg text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#151a20] transition cursor-pointer"
                          title="Edit group name"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )}

                  <p className="text-sm text-[#99a5b2]">
                    {group.participants.length} participant{group.participants.length === 1 ? '' : 's'}
                    {group.has_left ? ' • You left this group' : ''}
                  </p>
                </div>
              </div>

              {/* Participants Card */}
              <div className="rounded-2xl bg-[#151a20] border border-[#27303a] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#f4f7fa]">Participants</h3>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setIsInviteOpen(true)}
                      className="px-3 py-1.5 rounded-xl bg-[#087cff] hover:bg-[#076fe6] text-white text-xs font-medium flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Invite Friends</span>
                    </button>
                  )}
                </div>

                <div className="divide-y divide-[#27303a]/50">
                  {group.participants.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-sm font-semibold text-[#087cff] shrink-0 overflow-hidden">
                          {p.avatar_url ? (
                            <img src={p.avatar_url} alt={p.username} className="w-full h-full object-cover" />
                          ) : (
                            p.profile_name.slice(0, 1).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-medium text-[#f4f7fa] truncate">
                              {p.id === user.id ? 'You' : p.profile_name}
                            </p>
                            {p.is_admin && (
                              <span className="px-2 py-0.5 rounded-full bg-[#087cff]/15 border border-[#087cff]/30 text-[10px] font-semibold text-[#66b0ff]">
                                Admin
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#747881] truncate">@{p.username}</p>
                        </div>
                      </div>

                      {isAdmin && p.id !== user.id && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          {p.is_admin ? (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() =>
                                handleMemberAction({ remove_admin_id: p.id }, 'Admin removed')
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-[#202731] hover:bg-[#2a3340] text-xs font-medium text-[#99a5b2] hover:text-[#f4f7fa] flex items-center gap-1 transition cursor-pointer"
                            >
                              <ShieldOff className="w-3.5 h-3.5" />
                              <span>Remove Admin</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() =>
                                handleMemberAction({ make_admin_id: p.id }, 'Promoted to Admin')
                              }
                              className="px-2.5 py-1.5 rounded-lg bg-[#202731] hover:bg-[#2a3340] text-xs font-medium text-[#99a5b2] hover:text-[#087cff] flex items-center gap-1 transition cursor-pointer"
                            >
                              <Shield className="w-3.5 h-3.5" />
                              <span>Make Admin</span>
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() =>
                              handleMemberAction({ remove_member_id: p.id }, 'Member removed')
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-[#202731] hover:bg-red-500/20 text-xs font-medium text-[#99a5b2] hover:text-red-400 flex items-center gap-1 transition cursor-pointer"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Shared Media & Links */}
              <SharedMediaSection conversationId={group.id} />

              {/* Leave Group */}
              {!group.has_left && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleLeaveGroup}
                  className="w-full py-3 rounded-2xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-400 text-sm font-medium flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Leave Group</span>
                </button>
              )}
            </div>
          </div>
        </main>
      </div>

      {/* Invite Friends Modal */}
      {isInviteOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !isSaving && setIsInviteOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-[#151a20] border border-[#27303a] rounded-2xl shadow-2xl p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#f4f7fa]">Invite Anyone</h3>
              <button
                type="button"
                onClick={() => setIsInviteOpen(false)}
                className="p-1.5 rounded-full text-[#747881] hover:text-[#f4f7fa] hover:bg-[#202731] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              type="text"
              value={inviteSearch}
              onChange={(e) => setInviteSearch(e.target.value)}
              placeholder="Search any user by name or username..."
              className="w-full px-3.5 py-2 rounded-xl bg-[#0d1116] border border-[#27303a] text-sm text-[#f4f7fa] placeholder-[#747881] focus:outline-none focus:border-[#087cff]"
            />

            {(() => {
              const displayList =
                inviteSearch.trim().length >= 2
                  ? inviteSearchResults.filter((u) => !participantIdsSet.has(u.id))
                  : invitableFriends.map((f) => ({
                      id: f.friend.id,
                      username: f.friend.username,
                      profile_name: f.friend.nickname || f.friend.profile_name,
                      avatar_url: f.friend.avatar_url,
                    }));

              if (displayList.length === 0) {
                return (
                  <p className="py-6 text-center text-xs text-[#747881]">
                    {inviteSearch.trim().length >= 2
                      ? 'No matching users found.'
                      : 'All your friends are already in this group. Search above to invite anyone.'}
                  </p>
                );
              }

              return (
                <div className="max-h-60 overflow-y-auto space-y-1">
                  {displayList.map((u) => {
                    const checked = selectedInviteIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() =>
                          setSelectedInviteIds((prev) =>
                            prev.includes(u.id)
                              ? prev.filter((id) => id !== u.id)
                              : [...prev, u.id]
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
                        <div className="min-w-0">
                          <p className="text-sm text-[#f4f7fa] truncate">{u.profile_name}</p>
                          <p className="text-[11px] text-[#747881] truncate">@{u.username}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              );
            })()}

            <div className="flex justify-end pt-2 border-t border-[#27303a]">
              <button
                type="button"
                disabled={isSaving || selectedInviteIds.length === 0}
                onClick={handleSendInvites}
                className="px-4 py-2 rounded-xl bg-[#087cff] hover:bg-[#076fe6] text-white text-sm font-medium flex items-center gap-2 transition cursor-pointer disabled:opacity-40"
              >
                {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Send Invites</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
