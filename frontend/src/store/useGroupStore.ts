import { create } from 'zustand';
import { apiGet, apiSend } from '@/lib/api';

export interface GroupParticipant {
  id: string;
  username: string;
  profile_name: string;
  avatar_url?: string | null;
  is_admin: boolean;
}

export interface GroupChat {
  id: string;
  is_group: true;
  name: string;
  avatar_url?: string | null;
  participant_ids: string[];
  admin_ids: string[];
  last_message_text?: string | null;
  last_message_at?: string | null;
  created_at: string;
  has_left?: boolean;
  is_muted?: boolean;
  unread_count?: number;
}

export interface GroupInvite {
  id: string;
  created_at: string;
  group: {
    id: string;
    name: string;
    avatar_url?: string | null;
  };
  sender: {
    id: string;
    username: string;
    profile_name: string;
    avatar_url?: string | null;
  };
}

interface GroupState {
  groups: GroupChat[];
  pendingInvites: GroupInvite[];
  selectedGroup: GroupChat | null;
  isLoadingGroups: boolean;

  fetchGroups: () => Promise<void>;
  fetchPendingInvites: () => Promise<void>;
  createGroup: (name: string, participantIds: string[], avatarUrl?: string | null) => Promise<GroupChat | null>;
  acceptGroupInvite: (inviteId: string) => Promise<boolean>;
  declineGroupInvite: (inviteId: string) => Promise<boolean>;
  addIncomingGroupInvite: (invite: GroupInvite) => void;
  setSelectedGroup: (group: GroupChat | null) => void;
  resetGroupStore: () => void;
}

export const useGroupStore = create<GroupState>((set, get) => ({
  groups: [],
  pendingInvites: [],
  selectedGroup: null,
  isLoadingGroups: false,

  resetGroupStore: () => {
    set({ groups: [], pendingInvites: [], selectedGroup: null, isLoadingGroups: false });
  },

  setSelectedGroup: (group) => {
    const current = get().selectedGroup;
    if (current?.id === group?.id && (current === null) === (group === null)) return;
    set({ selectedGroup: group });
  },

  fetchGroups: async () => {
    try {
      set({ isLoadingGroups: true });
      const res = await apiGet<{ groups: GroupChat[] }>('/api/groups');
      set({ groups: res?.groups || [], isLoadingGroups: false });
    } catch {
      set({ isLoadingGroups: false });
    }
  },

  fetchPendingInvites: async () => {
    try {
      const res = await apiGet<{ invites: GroupInvite[] }>('/api/groups/invites/pending');
      set({ pendingInvites: res?.invites || [] });
    } catch {
      // ignore
    }
  },

  createGroup: async (name, participantIds, avatarUrl) => {
    try {
      const res = await apiSend<{ group: GroupChat }>('POST', '/api/groups', {
        name,
        avatar_url: avatarUrl || null,
        participant_ids: participantIds,
      });
      if (res?.group) {
        set((state) => ({ groups: [res.group, ...state.groups] }));
        return res.group;
      }
      return null;
    } catch {
      return null;
    }
  },

  acceptGroupInvite: async (inviteId) => {
    try {
      await apiSend('POST', `/api/groups/invites/${inviteId}/accept`);
      set((state) => ({
        pendingInvites: state.pendingInvites.filter((i) => i.id !== inviteId),
      }));
      await get().fetchGroups();
      return true;
    } catch {
      return false;
    }
  },

  declineGroupInvite: async (inviteId) => {
    try {
      await apiSend('POST', `/api/groups/invites/${inviteId}/decline`);
      set((state) => ({
        pendingInvites: state.pendingInvites.filter((i) => i.id !== inviteId),
      }));
      return true;
    } catch {
      return false;
    }
  },

  addIncomingGroupInvite: (invite) => {
    set((state) => ({
      pendingInvites: [invite, ...state.pendingInvites.filter((i) => i.id !== invite.id)],
    }));
  },
}));
