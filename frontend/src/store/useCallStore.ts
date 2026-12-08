import { create } from 'zustand';
import { toast } from 'sonner';
import { apiSend } from '@/lib/api';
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

  startCall: (peer: CallPeerUser, conversationId: string, callType: CallType) => Promise<void>;
  acceptCall: () => Promise<void>;
  rejectCall: () => Promise<void>;
  endCall: (remoteEnded?: boolean) => Promise<void>;
  toggleMute: () => void;
  toggleCamera: () => void;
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
    set({
      callState: 'idle',
      isCaller: false,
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

      const pc = new RTCPeerConnection(ICE_SERVERS);
      peerConnection = pc;
      pendingIceCandidates = [];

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

  handleIncomingSignal: async (signal) => {
    const { signal_type, sender_id, conversation_id, call_type, payload } = signal;
    const current = get();

    if (signal_type === 'CALL_OFFER') {
      if (current.callState !== 'idle') {
        sendWsCallSignal(sender_id, conversation_id, 'CALL_BUSY', call_type || 'audio', {});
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

    if (signal_type === 'CALL_BUSY') {
      playCallDeclinedSound();
      const busyName = current.peerUser?.profile_name || 'User';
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
