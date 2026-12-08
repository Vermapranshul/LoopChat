import { create } from 'zustand';
import { toast } from 'sonner';
import { apiGet, apiSend } from '@/lib/api';
import { sendWsCallSignal } from '@/lib/useWebSocket';
import { useFriendStore } from '@/store/useFriendStore';
import {
  startOutgoingRingtone,
  startIncomingRingtone,
  stopCallRingtone,
  playCallConnectedSound,
  playCallDeclinedSound,
} from '@/lib/sounds';

export type CallType = 'audio' | 'video';
export type CallStatusState = 'idle' | 'calling' | 'ringing' | 'connected';

export interface CallPeerUser {
  id: string;
  username?: string;
  profile_name: string;
  avatar_url?: string | null;
}

export interface IncomingCallSignal {
  signal_type: string;
  sender_id: string;
  conversation_id: string;
  call_type?: CallType | null;
  payload?: any;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

let peerConnection: RTCPeerConnection | null = null;
let pendingIceCandidates: RTCIceCandidateInit[] = [];
let callTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
const extraPeerConnections: Record<string, RTCPeerConnection> = {};
const extraPendingIce: Record<string, RTCIceCandidateInit[]> = {};
let cachedIceConfig: { config: RTCConfiguration; fetchedAt: number } | null = null;

async function getIceConfig(): Promise<RTCConfiguration> {
  if (cachedIceConfig && Date.now() - cachedIceConfig.fetchedAt < 5 * 60 * 1000) {
    return cachedIceConfig.config;
  }
  try {
    const res = await apiGet<{ iceServers: RTCIceServer[] }>('/api/calls/ice-servers');
    if (res?.iceServers?.length) {
      const config: RTCConfiguration = { iceServers: res.iceServers };
      cachedIceConfig = { config, fetchedAt: Date.now() };
      return config;
    }
  } catch {}
  return ICE_SERVERS;
}

function clearCallTimer() {
  if (callTimeoutTimer) {
    clearTimeout(callTimeoutTimer);
    callTimeoutTimer = null;
  }
}

function stopMediaStream(stream: MediaStream | null) {
  if (!stream) return;
  stream.getTracks().forEach((track) => track.stop());
}

interface CallStoreState {
  callState: CallStatusState;
  callType: CallType;
  isCaller: boolean;
  conversationId: string | null;
  peerUser: CallPeerUser | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  isMuted: boolean;
  isCameraOff: boolean;
  connectedAt: number | null;
  incomingOffer: RTCSessionDescriptionInit | null;
  isMinimized: boolean;
  hasMissedCallBadge: boolean;
  waitingCallerName: string | null;
  isReconnecting: boolean;
  facingMode: 'user' | 'environment';
  isScreenSharing: boolean;
  extraParticipants: Array<{ user: CallPeerUser; stream: MediaStream | null; status: 'calling' | 'connected' }>;

  startCall: (peer: CallPeerUser, conversationId: string, callType: CallType) => Promise<void>;
  addPersonToCall: (peer: CallPeerUser) => Promise<void>;
  acceptCall: () => Promise<void>;
  rejectCall: () => Promise<void>;
  endCall: (remoteEnded?: boolean) => Promise<void>;
  toggleMute: () => void;
  toggleCamera: () => void;
  flipCamera: () => Promise<void>;
  toggleScreenShare: () => Promise<void>;
  switchCallType: () => Promise<void>;
  setMinimized: (minimized: boolean) => void;
  clearMissedCallBadge: () => void;
  clearWaitingCaller: () => void;
  handleIncomingSignal: (signal: IncomingCallSignal) => Promise<void>;
  cleanupCall: () => void;
}

export const useCallStore = create<CallStoreState>((set, get) => ({
  callState: 'idle',
  callType: 'audio',
  isCaller: false,
  conversationId: null,
  peerUser: null,
  localStream: null,
  remoteStream: null,
  isMuted: false,
  isCameraOff: false,
  connectedAt: null,
  incomingOffer: null,
  isMinimized: false,
  hasMissedCallBadge: false,
  waitingCallerName: null,
  isReconnecting: false,
  facingMode: 'user',
  isScreenSharing: false,
  extraParticipants: [],

  setMinimized: (minimized) => set({ isMinimized: minimized }),
  clearMissedCallBadge: () => set({ hasMissedCallBadge: false }),
  clearWaitingCaller: () => set({ waitingCallerName: null }),

  cleanupCall: () => {
    clearCallTimer();
    stopCallRingtone();
    pendingIceCandidates = [];
    if (peerConnection) {
      peerConnection.onicecandidate = null;
      peerConnection.ontrack = null;
      peerConnection.onconnectionstatechange = null;
      peerConnection.close();
      peerConnection = null;
    }
    stopMediaStream(get().localStream);
    stopMediaStream(get().remoteStream);
    Object.values(extraPeerConnections).forEach((pc) => {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.close();
    });
    Object.keys(extraPeerConnections).forEach((k) => delete extraPeerConnections[k]);
    Object.keys(extraPendingIce).forEach((k) => delete extraPendingIce[k]);
    get().extraParticipants.forEach((p) => stopMediaStream(p.stream));
    set({
      callState: 'idle',
      isCaller: false,
      isMinimized: false,
      waitingCallerName: null,
      isReconnecting: false,
      facingMode: 'user',
      isScreenSharing: false,
      extraParticipants: [],
      conversationId: null,
      peerUser: null,
      localStream: null,
      remoteStream: null,
      isMuted: false,
      isCameraOff: false,
      connectedAt: null,
      incomingOffer: null,
    });
  },

  startCall: async (peer, conversationId, callType) => {
    if (get().callState !== 'idle') {
      toast.error('You are already in a call');
      return;
    }
    if (!conversationId) {
      toast.error('Open a conversation first');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast.error('Camera & microphone require HTTPS on mobile (open via https:// or ngrok)');
      return;
    }

    try {
      const localStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: callType === 'video',
      });

      const iceConfig = await getIceConfig();
      const pc = new RTCPeerConnection(iceConfig);
      peerConnection = pc;
      pendingIceCandidates = [];

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'disconnected') {
          set({ isReconnecting: true });
        } else if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          set({ isReconnecting: false });
        }
      };

      const remoteStream = new MediaStream();
      localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((track) => {
          remoteStream.addTrack(track);
        });
        set({ remoteStream: new MediaStream(remoteStream.getTracks()) });
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWsCallSignal(peer.id, conversationId, 'CALL_ICE', callType, event.candidate.toJSON());
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          get().endCall(true);
        }
      };

      set({
        callState: 'calling',
        callType,
        isCaller: true,
        conversationId,
        peerUser: peer,
        localStream,
        remoteStream,
        isMuted: false,
        isCameraOff: false,
        connectedAt: null,
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      sendWsCallSignal(peer.id, conversationId, 'CALL_OFFER', callType, {
        type: offer.type,
        sdp: offer.sdp,
      });
      startOutgoingRingtone();

      // Auto-timeout unanswered call after 35 seconds
      clearCallTimer();
      callTimeoutTimer = setTimeout(async () => {
        const current = get();
        if (current.callState === 'calling' && current.conversationId && current.peerUser) {
          sendWsCallSignal(current.peerUser.id, current.conversationId, 'CALL_END', current.callType, {});
          await apiSend('POST', '/api/calls/log', {
            conversation_id: current.conversationId,
            call_type: current.callType,
            status: 'missed',
            duration_seconds: 0,
          }).catch(() => {});
          toast('No answer');
          current.cleanupCall();
        }
      }, 35000);
    } catch (err: any) {
      toast.error(err?.message || 'Could not access microphone/camera');
      get().cleanupCall();
    }
  },

  acceptCall: async () => {
    const { peerUser, conversationId, callType, incomingOffer } = get();
    if (!peerUser || !conversationId || !incomingOffer) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast.error('Camera & microphone require HTTPS on mobile (open via https:// or ngrok)');
      await get().rejectCall();
      return;
    }

    try {
      const localStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: callType === 'video',
      });

      const pc = new RTCPeerConnection(ICE_SERVERS);
      peerConnection = pc;

      const remoteStream = new MediaStream();
      localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

      pc.ontrack = (event) => {
        event.streams[0]?.getTracks().forEach((track) => {
          remoteStream.addTrack(track);
        });
        set({ remoteStream: new MediaStream(remoteStream.getTracks()) });
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWsCallSignal(peerUser.id, conversationId, 'CALL_ICE', callType, event.candidate.toJSON());
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          get().endCall(true);
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription(incomingOffer));
      for (const cand of pendingIceCandidates) {
        await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
      pendingIceCandidates = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      sendWsCallSignal(peerUser.id, conversationId, 'CALL_ANSWER', callType, {
        type: answer.type,
        sdp: answer.sdp,
      });
      playCallConnectedSound();

      set({
        callState: 'connected',
        localStream,
        remoteStream,
        connectedAt: Date.now(),
        incomingOffer: null,
      });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to accept call');
      await get().rejectCall();
    }
  },

  rejectCall: async () => {
    const { peerUser, conversationId, callType } = get();
    playCallDeclinedSound();
    if (peerUser && conversationId) {
      sendWsCallSignal(peerUser.id, conversationId, 'CALL_REJECT', callType, {});
      await apiSend('POST', '/api/calls/log', {
        conversation_id: conversationId,
        call_type: callType,
        status: 'declined',
        duration_seconds: 0,
      }).catch(() => {});
    }
    get().cleanupCall();
  },

  endCall: async (remoteEnded = false) => {
    const { peerUser, conversationId, callType, callState, isCaller, connectedAt } = get();
    if (callState === 'idle') return;
    if (remoteEnded && callState === 'ringing') {
      set({ hasMissedCallBadge: true });
    }

    if (!remoteEnded && peerUser && conversationId) {
      sendWsCallSignal(peerUser.id, conversationId, 'CALL_END', callType, {});
    }

    if (isCaller && conversationId) {
      const duration = connectedAt ? Math.max(1, Math.floor((Date.now() - connectedAt) / 1000)) : 0;
      const status = connectedAt ? 'completed' : 'cancelled';
      if (!remoteEnded || connectedAt) {
        await apiSend('POST', '/api/calls/log', {
          conversation_id: conversationId,
          call_type: callType,
          status,
          duration_seconds: duration,
        }).catch(() => {});
      }
    }

    get().cleanupCall();
  },

  toggleMute: () => {
    const { localStream, isMuted } = get();
    if (!localStream) return;
    localStream.getAudioTracks().forEach((t) => {
      t.enabled = isMuted;
    });
    set({ isMuted: !isMuted });
  },

  toggleCamera: () => {
    const { localStream, isCameraOff } = get();
    if (!localStream) return;
    localStream.getVideoTracks().forEach((t) => {
      t.enabled = isCameraOff;
    });
    set({ isCameraOff: !isCameraOff });
  },

  flipCamera: async () => {
    const { callType, localStream, facingMode } = get();
    if (callType !== 'video' || !localStream) return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing },
      });
      const newTrack = camStream.getVideoTracks()[0];
      if (!newTrack) return;

      localStream.getVideoTracks().forEach((t) => t.stop());
      const updated = new MediaStream([...localStream.getAudioTracks(), newTrack]);

      const replaceOnPc = async (pc: RTCPeerConnection | null) => {
        if (!pc) return;
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) await sender.replaceTrack(newTrack);
      };
      await replaceOnPc(peerConnection);
      for (const epc of Object.values(extraPeerConnections)) {
        await replaceOnPc(epc);
      }

      set({ localStream: updated, facingMode: nextFacing, isCameraOff: false, isScreenSharing: false });
    } catch {
      toast.error('Could not switch camera');
    }
  },

  toggleScreenShare: async () => {
    const { callState, callType, localStream, isScreenSharing, facingMode } = get();
    if (callState !== 'connected' || callType !== 'video' || !localStream) return;

    const replaceOnAll = async (track: MediaStreamTrack) => {
      if (peerConnection) {
        const sender = peerConnection.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) await sender.replaceTrack(track);
      }
      for (const epc of Object.values(extraPeerConnections)) {
        const sender = epc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) await sender.replaceTrack(track);
      }
    };

    if (!isScreenSharing) {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        toast.error('Screen sharing is not supported on this device');
        return;
      }
      try {
        const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const screenTrack = screenStream.getVideoTracks()[0];
        if (!screenTrack) return;

        localStream.getVideoTracks().forEach((t) => t.stop());
        const updated = new MediaStream([...localStream.getAudioTracks(), screenTrack]);
        await replaceOnAll(screenTrack);

        screenTrack.onended = () => {
          if (get().isScreenSharing) {
            get().toggleScreenShare();
          }
        };
        set({ localStream: updated, isScreenSharing: true, isCameraOff: false });
      } catch {
        // User cancelled screen share prompt
      }
    } else {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode },
        });
        const camTrack = camStream.getVideoTracks()[0];
        if (!camTrack) return;

        localStream.getVideoTracks().forEach((t) => t.stop());
        const updated = new MediaStream([...localStream.getAudioTracks(), camTrack]);
        await replaceOnAll(camTrack);
        set({ localStream: updated, isScreenSharing: false, isCameraOff: false });
      } catch {
        toast.error('Failed to restore camera');
      }
    }
  },

  addPersonToCall: async (peer) => {
    const { callState, callType, localStream, conversationId, extraParticipants } = get();
    if (callState !== 'connected' || !localStream || !conversationId) return;
    if (extraParticipants.some((p) => p.user.id === peer.id) || get().peerUser?.id === peer.id) {
      toast('Already in this call');
      return;
    }

    const iceConfig = await getIceConfig();
    const pc = new RTCPeerConnection(iceConfig);
    extraPeerConnections[peer.id] = pc;
    extraPendingIce[peer.id] = [];

    const remoteStream = new MediaStream();
    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

    pc.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((track) => {
        if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
          remoteStream.addTrack(track);
        }
      });
      set((s) => ({
        extraParticipants: s.extraParticipants.map((p) =>
          p.user.id === peer.id ? { ...p, stream: new MediaStream(remoteStream.getTracks()) } : p
        ),
      }));
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendWsCallSignal(peer.id, conversationId, 'CALL_ICE', callType, event.candidate.toJSON());
      }
    };

    set((s) => ({
      extraParticipants: [...s.extraParticipants, { user: peer, stream: remoteStream, status: 'calling' }],
    }));

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendWsCallSignal(peer.id, conversationId, 'CALL_OFFER', callType, {
      type: offer.type,
      sdp: offer.sdp,
    });
    toast.success(`Calling ${peer.profile_name}...`);
  },

  switchCallType: async () => {
    const { callType, callState, localStream, peerUser, conversationId } = get();
    if (callState !== 'connected' || !peerConnection || !peerUser || !conversationId) return;

    if (callType === 'audio') {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({ video: true });
        const videoTrack = camStream.getVideoTracks()[0];
        if (!videoTrack) return;

        const updatedLocal = localStream
          ? new MediaStream([...localStream.getAudioTracks(), videoTrack])
          : camStream;

        peerConnection.addTrack(videoTrack, updatedLocal);
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);

        sendWsCallSignal(peerUser.id, conversationId, 'CALL_UPGRADE_OFFER', 'video', {
          type: offer.type,
          sdp: offer.sdp,
        });
        set({ callType: 'video', localStream: updatedLocal, isCameraOff: false });
      } catch {
        toast.error('Camera permission denied');
      }
    } else {
      if (localStream) {
        localStream.getVideoTracks().forEach((t) => t.stop());
      }
      sendWsCallSignal(peerUser.id, conversationId, 'CALL_DOWNGRADE', 'audio', {});
      set({ callType: 'audio', isCameraOff: true });
    }
  },

  handleIncomingSignal: async (signal) => {
    const { signal_type, sender_id, conversation_id, call_type, payload } = signal;
    const current = get();

    // Route signals for added multi-call participants
    if (sender_id && extraPeerConnections[sender_id]) {
      const extraPc = extraPeerConnections[sender_id];
      if (signal_type === 'CALL_ANSWER' && payload) {
        await extraPc.setRemoteDescription(new RTCSessionDescription(payload));
        for (const cand of extraPendingIce[sender_id] || []) {
          await extraPc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        extraPendingIce[sender_id] = [];
        set((s) => ({
          extraParticipants: s.extraParticipants.map((p) =>
            p.user.id === sender_id ? { ...p, status: 'connected' } : p
          ),
        }));
        return;
      }
      if (signal_type === 'CALL_ICE' && payload) {
        if (extraPc.remoteDescription) {
          await extraPc.addIceCandidate(new RTCIceCandidate(payload)).catch(() => {});
        } else {
          extraPendingIce[sender_id] = [...(extraPendingIce[sender_id] || []), payload];
        }
        return;
      }
      if (signal_type === 'CALL_REJECT' || signal_type === 'CALL_BUSY' || signal_type === 'CALL_UNAVAILABLE' || signal_type === 'CALL_END') {
        extraPc.close();
        delete extraPeerConnections[sender_id];
        delete extraPendingIce[sender_id];
        set((s) => ({
          extraParticipants: s.extraParticipants.filter((p) => p.user.id !== sender_id),
        }));
        if (signal_type === 'CALL_BUSY') toast('User is on another call');
        if (signal_type === 'CALL_REJECT') toast('Call declined');
        return;
      }
    }

    if (signal_type === 'CALL_OFFER') {
      if (current.callState !== 'idle') {
        sendWsCallSignal(sender_id, conversation_id, 'CALL_BUSY', call_type || 'audio', {});
        const busyFriend = useFriendStore
          .getState()
          .acceptedFriends.find((f) => f.friend.id === sender_id);
        const callerName =
          busyFriend?.friend.nickname || busyFriend?.friend.profile_name || 'Someone';
        set({ waitingCallerName: callerName });
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate([150, 100, 150]);
          } catch {}
        }
        setTimeout(() => {
          if (get().waitingCallerName === callerName) {
            set({ waitingCallerName: null });
          }
        }, 6000);
        return;
      }

      const friendMatch = useFriendStore
        .getState()
        .acceptedFriends.find((f) => f.friend.id === sender_id);

      const peer: CallPeerUser = friendMatch
        ? {
            id: friendMatch.friend.id,
            username: friendMatch.friend.username,
            profile_name: friendMatch.friend.nickname || friendMatch.friend.profile_name,
            avatar_url: friendMatch.friend.avatar_url,
          }
        : {
            id: sender_id,
            profile_name: 'Incoming Caller',
          };

      pendingIceCandidates = [];
      startIncomingRingtone();
      set({
        callState: 'ringing',
        callType: call_type === 'video' ? 'video' : 'audio',
        isCaller: false,
        conversationId: conversation_id,
        peerUser: peer,
        incomingOffer: payload,
      });
      return;
    }

    if (signal_type === 'CALL_ANSWER' && peerConnection && current.callState === 'calling') {
      clearCallTimer();
      await peerConnection.setRemoteDescription(new RTCSessionDescription(payload));
      for (const cand of pendingIceCandidates) {
        await peerConnection.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      }
      pendingIceCandidates = [];
      playCallConnectedSound();
      set({ callState: 'connected', connectedAt: Date.now() });
      return;
    }

    if (signal_type === 'CALL_ICE' && payload) {
      if (peerConnection && peerConnection.remoteDescription) {
        await peerConnection.addIceCandidate(new RTCIceCandidate(payload)).catch(() => {});
      } else {
        pendingIceCandidates.push(payload);
      }
      return;
    }

    if (signal_type === 'CALL_REJECT') {
      playCallDeclinedSound();
      toast('Call declined');
      current.cleanupCall();
      return;
    }

    if (signal_type === 'CALL_UPGRADE_OFFER' && peerConnection) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({ video: true });
        const videoTrack = camStream.getVideoTracks()[0];
        const currentLocal = get().localStream;
        const updatedLocal = currentLocal
          ? new MediaStream([...currentLocal.getAudioTracks(), videoTrack])
          : camStream;

        if (videoTrack) {
          peerConnection.addTrack(videoTrack, updatedLocal);
        }
        await peerConnection.setRemoteDescription(new RTCSessionDescription(payload));
        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);
        if (current.peerUser && current.conversationId) {
          sendWsCallSignal(current.peerUser.id, current.conversationId, 'CALL_UPGRADE_ANSWER', 'video', {
            type: answer.type,
            sdp: answer.sdp,
          });
        }
        set({ callType: 'video', localStream: updatedLocal, isCameraOff: false });
      } catch {
        toast.error('Failed to enable video');
      }
      return;
    }

    if (signal_type === 'CALL_UPGRADE_ANSWER' && peerConnection && payload) {
      await peerConnection.setRemoteDescription(new RTCSessionDescription(payload));
      set({ callType: 'video' });
      return;
    }

    if (signal_type === 'CALL_DOWNGRADE') {
      if (current.localStream) {
        current.localStream.getVideoTracks().forEach((t) => t.stop());
      }
      set({ callType: 'audio', isCameraOff: true });
      return;
    }

    if (signal_type === 'CALL_BUSY') {
      playCallDeclinedSound();
      const friendMatch = useFriendStore
        .getState()
        .acceptedFriends.find((f) => f.friend.id === sender_id);
      const busyName =
        current.peerUser?.profile_name ||
        friendMatch?.friend.nickname ||
        friendMatch?.friend.profile_name ||
        'User';
      toast(`${busyName} is on another call`);
      current.cleanupCall();
      return;
    }

    if (signal_type === 'CALL_UNAVAILABLE') {
      const convId = current.conversationId;
      const cType = current.callType;
      setTimeout(async () => {
        const latest = useCallStore.getState();
        if (latest.callState !== 'calling' || latest.conversationId !== convId) {
          return;
        }
        playCallDeclinedSound();
        if (convId) {
          await apiSend('POST', '/api/calls/log', {
            conversation_id: convId,
            call_type: cType,
            status: 'missed',
            duration_seconds: 0,
          }).catch(() => {});
        }
        toast('User is offline and not picking up the call');
        latest.cleanupCall();
      }, 20000);
      return;
    }

    if (signal_type === 'CALL_END') {
      await current.endCall(true);
    }
  },
}));
