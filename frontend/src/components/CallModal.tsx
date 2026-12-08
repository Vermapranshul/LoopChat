import React, { useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff, MessageSquare, Send, X } from 'lucide-react';
import { useCallStore } from '@/store/useCallStore';
import { useChatStore } from '@/store/useChatStore';
import { useAuthStore } from '@/store/useAuthStore';

const QUICK_CALL_REPLIES = [
  "Can't talk right now, I'll call you back.",
  "In a meeting, text me please.",
  "I'll call you in 5 minutes.",
  "On my way, talk soon!",
  "Sorry, busy at the moment.",
];

function formatCallTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function CallModal() {
  const {
    callState,
    callType,
    conversationId,
    peerUser,
    localStream,
    remoteStream,
    isMuted,
    isCameraOff,
    connectedAt,
    acceptCall,
    rejectCall,
    endCall,
    toggleMute,
    toggleCamera,
  } = useCallStore();
  const currentUserId = useAuthStore((s) => s.user?.id);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isReplyMenuOpen, setIsReplyMenuOpen] = useState(false);
  const [customReplyText, setCustomReplyText] = useState('');

  useEffect(() => {
    if (callState !== 'ringing') {
      setIsReplyMenuOpen(false);
      setCustomReplyText('');
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([300, 200, 300, 800]);
      } catch {}
      const interval = setInterval(() => {
        try {
          navigator.vibrate([300, 200, 300, 800]);
        } catch {}
      }, 1600);
      return () => {
        clearInterval(interval);
        try {
          navigator.vibrate(0);
        } catch {}
      };
    }
  }, [callState]);

  const handleDeclineWithMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const convId = conversationId;
    setIsReplyMenuOpen(false);
    setCustomReplyText('');
    await rejectCall();
    if (convId && currentUserId) {
      await useChatStore.getState().sendMessage(convId, trimmed, currentUserId, null);
    }
  };

  useEffect(() => {
    if (callState !== 'connected' || !connectedAt) {
      setElapsedSeconds(0);
      return;
    }
    const interval = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - connectedAt) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [callState, connectedAt]);

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
    if (remoteAudioRef.current && remoteStream) {
      remoteAudioRef.current.srcObject = remoteStream;
    }
  }, [remoteStream]);

  if (callState === 'idle' || !peerUser) return null;

  return (
    <div className="fixed inset-0 z-[100] bg-[#090c0f]/95 backdrop-blur-md flex flex-col items-center justify-between p-6 text-[#f4f7fa]">
      {/* Always attach remote audio */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Top Info */}
      <div className="text-center mt-4 space-y-1 z-10">
        <p className="text-xs uppercase tracking-wider text-[#99a5b2]">
          {callType === 'video' ? 'Video Call' : 'Voice Call'}
        </p>
        <h2 className="text-2xl font-semibold">{peerUser.profile_name}</h2>
        <p className="text-sm text-[#99a5b2]">
          {callState === 'calling' && 'Calling...'}
          {callState === 'ringing' && 'Incoming call...'}
          {callState === 'connected' && formatCallTimer(elapsedSeconds)}
        </p>
      </div>

      {/* Center Video / Avatar */}
      <div className="relative flex-1 w-full max-w-4xl my-6 flex items-center justify-center min-h-0">
        {callType === 'video' && callState === 'connected' ? (
          <div className="relative w-full h-full rounded-2xl overflow-hidden bg-black border border-[#27303a]">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="w-full h-full object-cover"
            />
            {localStream && (
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className="absolute bottom-4 right-4 w-28 h-40 md:w-36 md:h-48 rounded-xl object-cover border-2 border-[#27303a] bg-black shadow-xl"
              />
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-4">
            {peerUser.avatar_url ? (
              <img
                src={peerUser.avatar_url}
                alt={peerUser.profile_name}
                className={`w-32 h-32 rounded-full object-cover border-2 border-[#27303a] ${
                  callState === 'ringing' || callState === 'calling' ? 'animate-pulse' : ''
                }`}
              />
            ) : (
              <div
                className={`w-32 h-32 rounded-full bg-[#1c2734] border-2 border-[#27303a] flex items-center justify-center text-4xl font-semibold text-[#087cff] ${
                  callState === 'ringing' || callState === 'calling' ? 'animate-pulse' : ''
                }`}
              >
                {peerUser.profile_name.slice(0, 1).toUpperCase()}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quick Reply Drawer for Incoming Call */}
      {callState === 'ringing' && isReplyMenuOpen && (
        <div className="w-full max-w-sm bg-[#151a20] border border-[#27303a] rounded-2xl p-4 space-y-2.5 z-20 shadow-2xl">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#99a5b2] uppercase tracking-wider">
              Decline with message
            </span>
            <button
              type="button"
              onClick={() => setIsReplyMenuOpen(false)}
              className="p-1 rounded-full text-[#747881] hover:text-[#f4f7fa] hover:bg-[#202731] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="space-y-1.5">
            {QUICK_CALL_REPLIES.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleDeclineWithMessage(preset)}
                className="w-full text-left px-3 py-2 rounded-xl bg-[#1a2028] hover:bg-[#202731] border border-[#27303a] text-xs text-[#f4f7fa] transition cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleDeclineWithMessage(customReplyText);
            }}
            className="flex items-center gap-2 pt-1"
          >
            <input
              type="text"
              value={customReplyText}
              onChange={(e) => setCustomReplyText(e.target.value)}
              placeholder="Your message..."
              className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[#0d1116] border border-[#27303a] text-xs text-[#f4f7fa] placeholder-[#747881] focus:outline-none focus:border-[#087cff]"
            />
            <button
              type="submit"
              disabled={!customReplyText.trim()}
              className="p-2 rounded-xl bg-[#087cff] hover:bg-[#076fe6] text-white disabled:opacity-40 transition cursor-pointer"
              title="Send & Decline"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Bottom Controls */}
      <div className="flex items-center gap-5 mb-6 z-10">
        {callState === 'ringing' ? (
          <>
            <button
              type="button"
              onClick={() => rejectCall()}
              className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center shadow-lg transition cursor-pointer active:scale-95"
              title="Decline"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={() => setIsReplyMenuOpen((prev) => !prev)}
              className="w-12 h-12 rounded-full bg-[#151a20] hover:bg-[#202731] border border-[#27303a] text-[#f4f7fa] flex items-center justify-center shadow-lg transition cursor-pointer active:scale-95"
              title="Decline with message"
            >
              <MessageSquare className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => acceptCall()}
              className="w-14 h-14 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shadow-lg transition cursor-pointer active:scale-95"
              title="Accept"
            >
              {callType === 'video' ? <Video className="w-6 h-6" /> : <Phone className="w-6 h-6" />}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={toggleMute}
              className={`w-12 h-12 rounded-full border border-[#27303a] flex items-center justify-center transition cursor-pointer ${
                isMuted ? 'bg-red-500/20 text-red-400' : 'bg-[#151a20] text-[#f4f7fa] hover:bg-[#202731]'
              }`}
              title={isMuted ? 'Unmute' : 'Mute'}
            >
              {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>

            {callType === 'video' && (
              <button
                type="button"
                onClick={toggleCamera}
                className={`w-12 h-12 rounded-full border border-[#27303a] flex items-center justify-center transition cursor-pointer ${
                  isCameraOff
                    ? 'bg-red-500/20 text-red-400'
                    : 'bg-[#151a20] text-[#f4f7fa] hover:bg-[#202731]'
                }`}
                title={isCameraOff ? 'Turn camera on' : 'Turn camera off'}
              >
                {isCameraOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
              </button>
            )}

            <button
              type="button"
              onClick={() => endCall(false)}
              className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center shadow-lg transition cursor-pointer active:scale-95"
              title="Hang up"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
