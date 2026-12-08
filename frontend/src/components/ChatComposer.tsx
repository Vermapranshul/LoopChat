import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Plus,
  Smile,
  Send,
  Upload,
  FileText,
  MapPin,
  X,
  Loader2,
  Navigation,
  Radio,
  Music,
  Video,
  Camera,
  Reply,
  Folder,
  Mic,
} from 'lucide-react';
import { toast } from 'sonner';
import type { ReplyPreview } from '@/store/useChatStore';
import EmojiPicker from '@/components/EmojiPicker';
import { sendWsTyping } from '@/lib/useWebSocket';
import {
  playKeyTypeSound,
  startTypingAudioSession,
  stopTypingAudioSession,
  wakeSounds,
} from '@/lib/sounds';
import {
  uploadChatMediaToCloudinary,
  formatFileSize,
  zipFolderFiles,
  UploadedChatMedia,
} from '@/lib/uploadMedia';

function getDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface ChatComposerProps {
  recipientId: string;
  conversationId: string;
  currentUserId: string;
  onBeforeSend: () => void;
  replyingTo?: ReplyPreview | null;
  onCancelReply?: () => void;
  editingMessage?: { id: string; content: string } | null;
  onCancelEdit?: () => void;
  onSaveEdit?: (messageId: string, newContent: string) => Promise<void>;
  groupParticipants?: Array<{
    id: string;
    username: string;
    profile_name: string;
    avatar_url?: string | null;
  }>;
  disabledReason?: string | null;
  sendMessage: (
    conversationId: string,
    content: string,
    currentUserId: string,
    mediaUrl?: string | null,
    replyTo?: ReplyPreview | null,
    isForwarded?: boolean,
    mentionedUserIds?: string[]
  ) => Promise<void>;
}

const IGNORED_KEYS = new Set([
  'Enter',
  'Escape',
  'Shift',
  'Tab',
  'CapsLock',
  'Control',
  'Alt',
  'Meta',
]);

function ChatComposer({
  recipientId,
  conversationId,
  currentUserId,
  onBeforeSend,
  replyingTo,
  onCancelReply,
  editingMessage,
  onCancelEdit,
  onSaveEdit,
  groupParticipants,
  disabledReason,
  sendMessage,
}: ChatComposerProps) {
  const [messageText, setMessageText] = useState('');
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionedUserIds, setMentionedUserIds] = useState<string[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [isSendingVoice, setIsSendingVoice] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const cancelRecordingFlagRef = useRef(false);
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);
  const [isAttachMenuOpen, setIsAttachMenuOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<UploadedChatMedia[]>([]);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isCameraActive, setIsCameraActive] = useState(false);
  const [isLocationModalOpen, setIsLocationModalOpen] = useState(false);
  const [isFetchingLocation, setIsFetchingLocation] = useState(false);
  const [liveLocationState, setLiveLocationState] = useState<{
    conversationId: string;
    expiresAt: number;
    durationLabel: string;
  } | null>(null);

  const emojiPickerRef = useRef<HTMLDivElement | null>(null);
  const attachMenuRef = useRef<HTMLDivElement | null>(null);
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const docFileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraFileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const messageInputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastTypingSentAtRef = useRef<number>(0);
  const typingStopTimerRef = useRef<NodeJS.Timeout | null>(null);
  const liveWatchIdRef = useRef<number | null>(null);
  const liveExpiryTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastLiveCoordsRef = useRef<{ lat: number; lng: number; sentAt: number } | null>(null);

  const stopCamera = useCallback(() => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
    }
    if (cameraVideoRef.current) {
      cameraVideoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
  }, []);

  const stopLiveLocation = useCallback((showToast = false) => {
    if (liveWatchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(liveWatchIdRef.current);
      liveWatchIdRef.current = null;
    }
    if (liveExpiryTimerRef.current) {
      clearTimeout(liveExpiryTimerRef.current);
      liveExpiryTimerRef.current = null;
    }
    lastLiveCoordsRef.current = null;
    setLiveLocationState(null);
    if (showToast) {
      toast('Live location sharing stopped');
    }
  }, []);

  // Reset draft & typing timer when switching conversations
  useEffect(() => {
    const el = messageInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [messageText]);

  useEffect(() => {
    if (replyingTo) {
      messageInputRef.current?.focus({ preventScroll: true });
    }
  }, [replyingTo]);

  useEffect(() => {
    setMessageText('');
    setIsEmojiPickerOpen(false);
    setIsAttachMenuOpen(false);
    setPendingAttachments([]);
    setIsUploadModalOpen(false);
    stopCamera();
    setIsLocationModalOpen(false);
    stopLiveLocation(false);
    lastTypingSentAtRef.current = 0;
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = null;
    }
  }, [conversationId, stopLiveLocation, stopCamera]);

  useEffect(() => {
    return () => {
      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      stopCamera();
      stopLiveLocation(false);
      stopTypingAudioSession();
    };
  }, [stopLiveLocation, stopCamera]);

  // Close emoji picker when clicking outside
  useEffect(() => {
    if (!isEmojiPickerOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(e.target as Node)) {
        setIsEmojiPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isEmojiPickerOpen]);

  // Close attachment menu when clicking outside
  useEffect(() => {
    if (!isAttachMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setIsAttachMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isAttachMenuOpen]);

  const handleTypingInput = useCallback(
    (val: string) => {
      if (val !== messageText) {
        playKeyTypeSound();
      }
      setMessageText(val);
      if (!conversationId) return;

      if (!val.trim()) {
        if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
        lastTypingSentAtRef.current = 0;
        sendWsTyping(recipientId, conversationId, false);
        return;
      }

      const now = Date.now();
      if (now - lastTypingSentAtRef.current > 1800) {
        lastTypingSentAtRef.current = now;
        sendWsTyping(recipientId, conversationId, true);
      }

      if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = setTimeout(() => {
        lastTypingSentAtRef.current = 0;
        sendWsTyping(recipientId, conversationId, false);
      }, 2200);
    },
    [conversationId, messageText, recipientId]
  );

  const handleInsertEmoji = (emoji: string) => {
    const input = messageInputRef.current;
    if (input) {
      const start = input.selectionStart ?? messageText.length;
      const end = input.selectionEnd ?? messageText.length;
      const newText = messageText.slice(0, start) + emoji + messageText.slice(end);
      setMessageText(newText);
      setTimeout(() => {
        input.focus();
        const newCursorPos = start + emoji.length;
        input.setSelectionRange(newCursorPos, newCursorPos);
      }, 0);
    } else {
      setMessageText((prev) => prev + emoji);
    }
  };

  const uploadFilesToPending = useCallback(async (files: File[]) => {
    if (!files.length) return;
    setIsAttachMenuOpen(false);
    setIsUploadModalOpen(false);
    setIsUploading(true);
    try {
      const hasFolderPaths = files.some(
        (f) => f.webkitRelativePath && f.webkitRelativePath.includes('/')
      );
      const filesToUpload = hasFolderPaths ? [await zipFolderFiles(files)] : files;
      const uploaded = await Promise.all(
        filesToUpload.map((file) => uploadChatMediaToCloudinary(file))
      );
      setPendingAttachments((prev) => [...prev, ...uploaded]);
      setTimeout(() => messageInputRef.current?.focus(), 0);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to upload file');
    } finally {
      setIsUploading(false);
    }
  }, []);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (!files.length) return;
    await uploadFilesToPending(files);
  };

  const handleInputPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items ? Array.from(e.clipboardData.items) : [];
    const pastedFiles: File[] = [];
    for (const item of items) {
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length === 0 && e.clipboardData?.files?.length) {
      pastedFiles.push(...Array.from(e.clipboardData.files));
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      await uploadFilesToPending(pastedFiles);
    }
  };

  const handleStartCamera = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      cameraFileInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      cameraStreamRef.current = stream;
      setIsCameraActive(true);
      setTimeout(() => {
        if (cameraVideoRef.current) {
          cameraVideoRef.current.srcObject = stream;
        }
      }, 0);
    } catch {
      cameraFileInputRef.current?.click();
    }
  };

  const handleCapturePhoto = async () => {
    const video = cameraVideoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
    );
    stopCamera();
    if (!blob) {
      toast.error('Failed to capture photo');
      return;
    }
    const photoFile = new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' });
    await uploadFilesToPending([photoFile]);
  };

  const handleShareCurrentLocation = () => {
    if (!navigator.geolocation) {
      toast.error('Geolocation is not supported by your browser');
      return;
    }
    setIsFetchingLocation(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude.toFixed(6);
        const lng = pos.coords.longitude.toFixed(6);
        const mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
        const content = `📍 Current Location (${lat}, ${lng})`;
        setIsFetchingLocation(false);
        setIsLocationModalOpen(false);
        onBeforeSend();
        await sendMessage(conversationId, content, currentUserId, mapsUrl);
      },
      (err) => {
        setIsFetchingLocation(false);
        toast.error(err.message || 'Unable to access your location');
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  const handleStartLiveLocation = (durationMinutes: number, durationLabel: string) => {
    if (!navigator.geolocation) {
      toast.error('Geolocation is not supported by your browser');
      return;
    }
    stopLiveLocation(false);
    setIsFetchingLocation(true);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const latNum = pos.coords.latitude;
        const lngNum = pos.coords.longitude;
        const lat = latNum.toFixed(6);
        const lng = lngNum.toFixed(6);
        const mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
        const content = `📍 Live Location (${durationLabel}) • ${lat}, ${lng}`;

        lastLiveCoordsRef.current = { lat: latNum, lng: lngNum, sentAt: Date.now() };
        setLiveLocationState({
          conversationId,
          expiresAt: Date.now() + durationMinutes * 60_000,
          durationLabel,
        });
        setIsFetchingLocation(false);
        setIsLocationModalOpen(false);
        onBeforeSend();
        await sendMessage(conversationId, content, currentUserId, mapsUrl);

        liveExpiryTimerRef.current = setTimeout(() => {
          stopLiveLocation(true);
        }, durationMinutes * 60_000);

        liveWatchIdRef.current = navigator.geolocation.watchPosition(
          async (watchPos) => {
            const newLat = watchPos.coords.latitude;
            const newLng = watchPos.coords.longitude;
            const prev = lastLiveCoordsRef.current;
            const now = Date.now();

            if (prev) {
              const movedMeters = getDistanceMeters(prev.lat, prev.lng, newLat, newLng);
              const elapsedMs = now - prev.sentAt;
              if (movedMeters < 40 || elapsedMs < 15_000) return;
            }

            lastLiveCoordsRef.current = { lat: newLat, lng: newLng, sentAt: now };
            const fLat = newLat.toFixed(6);
            const fLng = newLng.toFixed(6);
            const updateUrl = `https://www.google.com/maps?q=${fLat},${fLng}`;
            await sendMessage(
              conversationId,
              `📍 Live Location Update (${durationLabel}) • ${fLat}, ${fLng}`,
              currentUserId,
              updateUrl
            );
          },
          () => {},
          { enableHighAccuracy: true, maximumAge: 10_000 }
        );
      },
      (err) => {
        setIsFetchingLocation(false);
        toast.error(err.message || 'Unable to start live location');
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  };

  const getDefaultAttachmentContent = (att: UploadedChatMedia) => {
    if (att.kind === 'image') return '📷 Photo';
    if (att.kind === 'video') return '🎥 Video';
    if (att.kind === 'audio') return `🎵 ${att.name}`;
    return `📄 ${att.name} (${formatFileSize(att.size)})`;
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = messageText.trim();
    if (!conversationId || isUploading) return;
    if (!trimmed && pendingAttachments.length === 0) return;

    if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
    lastTypingSentAtRef.current = 0;
    sendWsTyping(recipientId, conversationId, false);

    const attachmentsToSend = [...pendingAttachments];
    const activeReply = replyingTo || null;
    const activeMentions = [...mentionedUserIds];
    setMessageText('');
    setMentionQuery(null);
    setMentionedUserIds([]);
    setPendingAttachments([]);
    onCancelReply?.();
    setIsEmojiPickerOpen(false);
    setIsAttachMenuOpen(false);
    onBeforeSend();

    // Keep mobile keyboard open after sending
    messageInputRef.current?.focus({ preventScroll: true });

    if (editingMessage && onSaveEdit) {
      if (!trimmed) return;
      try {
        await onSaveEdit(editingMessage.id, trimmed);
        setMessageText('');
      } catch {
        toast.error('Failed to edit message');
      }
      return;
    }

    if (attachmentsToSend.length === 0) {
      await sendMessage(
        conversationId,
        trimmed,
        currentUserId,
        null,
        activeReply,
        false,
        activeMentions
      );
      return;
    }

    for (let i = 0; i < attachmentsToSend.length; i++) {
      const att = attachmentsToSend[i];
      const msgContent = i === 0 && trimmed ? trimmed : getDefaultAttachmentContent(att);
      await sendMessage(
        conversationId,
        msgContent,
        currentUserId,
        att.url,
        i === 0 ? activeReply : null,
        false,
        i === 0 ? activeMentions : []
      );
    }
  };

  useEffect(() => {
    if (editingMessage) {
      setMessageText(editingMessage.content);
      setTimeout(() => messageInputRef.current?.focus(), 0);
    }
  }, [editingMessage]);

  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (recordingStreamRef.current) {
        recordingStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const stopMicTracks = () => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (recordingStreamRef.current) {
      recordingStreamRef.current.getTracks().forEach((t) => t.stop());
      recordingStreamRef.current = null;
    }
    setIsRecording(false);
  };

  const startVoiceRecording = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast.error('Microphone recording is not supported in this browser');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordingStreamRef.current = stream;
      audioChunksRef.current = [];
      cancelRecordingFlagRef.current = false;

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/ogg')
        ? 'audio/ogg'
        : '';
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = async () => {
        const wasCancelled = cancelRecordingFlagRef.current;
        const mime = recorder.mimeType || 'audio/webm';
        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        stopMicTracks();

        if (wasCancelled || chunks.length === 0) return;

        const ext = mime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(chunks, { type: mime });
        const file = new File([blob], `voice-note-${Date.now()}.${ext}`, { type: mime });

        setIsSendingVoice(true);
        try {
          const uploaded = await uploadChatMediaToCloudinary(file);
          onBeforeSend();
          await sendMessage(
            conversationId,
            `Voice note (${formatFileSize(file.size)})`,
            currentUserId,
            uploaded.url,
            replyingTo || null
          );
          onCancelReply?.();
        } catch (err: any) {
          toast.error(err?.message || 'Failed to send voice note');
        } finally {
          setIsSendingVoice(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingSeconds(0);
      setIsRecording(true);
      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      toast.error('Microphone permission denied');
    }
  };

  const cancelVoiceRecording = () => {
    cancelRecordingFlagRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopMicTracks();
    }
  };

  const finishAndSendVoiceRecording = () => {
    cancelRecordingFlagRef.current = false;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopMicTracks();
    }
  };

  if (disabledReason) {
    return (
      <footer className="p-4 bg-[#17191C] border-t border-[#27303a] shrink-0 text-center text-xs text-[#99a5b2]">
        {disabledReason}
      </footer>
    );
  }

  const filteredMentions =
    mentionQuery !== null && groupParticipants
      ? groupParticipants.filter(
          (p) =>
            p.id !== currentUserId &&
            (p.username.toLowerCase().includes(mentionQuery.toLowerCase()) ||
              p.profile_name.toLowerCase().includes(mentionQuery.toLowerCase()))
        )
      : [];

  return (
    <footer className="relative p-3 md:p-4 bg-[#17191C] border-t border-[#27303a] shrink-0 space-y-2">
      {/* @Mention Autocomplete Popup */}
      {filteredMentions.length > 0 && (
        <div className="absolute bottom-full left-4 right-4 md:right-auto md:w-72 mb-2 bg-[#151a20] border border-[#27303a] rounded-xl shadow-2xl py-1 max-h-48 overflow-y-auto z-50">
          {filteredMentions.map((member) => (
            <button
              key={member.id}
              type="button"
              onClick={() => {
                const updated = messageText.replace(/@([^\s@]*)$/, `@${member.username} `);
                setMessageText(updated);
                setMentionQuery(null);
                setMentionedUserIds((prev) =>
                  prev.includes(member.id) ? prev : [...prev, member.id]
                );
                messageInputRef.current?.focus();
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-[#202731] transition cursor-pointer"
            >
              <div className="w-7 h-7 rounded-full bg-[#1c2734] border border-[#27303a] flex items-center justify-center text-xs font-semibold text-[#087cff] shrink-0 overflow-hidden">
                {member.avatar_url ? (
                  <img src={member.avatar_url} alt={member.username} className="w-full h-full object-cover" />
                ) : (
                  member.profile_name.slice(0, 1).toUpperCase()
                )}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#f4f7fa] truncate">{member.profile_name}</p>
                <p className="text-[11px] text-[#747881] truncate">@{member.username}</p>
              </div>
            </button>
          ))}
        </div>
      )}
      {/* Hidden File Inputs */}
      <input
        ref={localFileInputRef}
        type="file"
        multiple
        accept="image/*,video/*,audio/*,*/*"
        onChange={handleFileSelected}
        className="hidden"
      />
      <input
        ref={docFileInputRef}
        type="file"
        multiple
        accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar,application/*"
        onChange={handleFileSelected}
        className="hidden"
      />
      <input
        ref={cameraFileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileSelected}
        className="hidden"
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        onChange={handleFileSelected}
        className="hidden"
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
      />

      {/* Active Live Location Strip */}
      {liveLocationState && liveLocationState.conversationId === conversationId && (
        <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-[#087cff]/10 border border-[#087cff]/30 text-xs text-[#66b0ff]">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="w-3.5 h-3.5 text-[#087cff] animate-pulse shrink-0" />
            <span className="truncate font-medium">
              Sharing live location ({liveLocationState.durationLabel})
            </span>
          </div>
          <button
            type="button"
            onClick={() => stopLiveLocation(true)}
            className="px-2 py-0.5 rounded-md bg-[#087cff]/20 hover:bg-[#087cff]/30 text-[#f4f7fa] font-medium transition cursor-pointer shrink-0"
          >
            Stop
          </button>
        </div>
      )}

      {/* Editing Message Bar */}
      {editingMessage && (
        <div className="flex items-center justify-between gap-3 px-3.5 py-2 bg-[#151a20] border border-[#27303a] border-l-4 border-l-amber-400 rounded-xl">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-amber-400 truncate">Editing message</p>
            <p className="text-xs text-[#99a5b2] truncate">{editingMessage.content}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              onCancelEdit?.();
              setMessageText('');
            }}
            className="p-1 rounded-lg text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer shrink-0"
            title="Cancel edit"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Reply Preview Bar */}
      {replyingTo && (
        <div className="flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl bg-[#151a20] border border-[#27303a] border-l-2 border-l-[#087cff]">
          <div className="flex items-center gap-2 min-w-0">
            <Reply className="w-4 h-4 text-[#087cff] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#087cff] truncate">
                Replying to {replyingTo.sender_id === currentUserId ? 'You' : replyingTo.sender_name}
              </p>
              <p className="text-xs text-[#99a5b2] truncate">
                {replyingTo.content}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onCancelReply?.()}
            className="p-1 rounded-full text-[#747881] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer shrink-0"
            title="Cancel reply"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Uploading / Pending Attachments Preview Strip */}
      {(isUploading || pendingAttachments.length > 0) && (
        <div className="flex flex-col gap-1.5 px-3 py-2 rounded-xl bg-[#151a20] border border-[#27303a] max-h-40 overflow-y-auto">
          {isUploading && (
            <div className="flex items-center gap-2 text-xs text-[#99a5b2] py-0.5">
              <Loader2 className="w-4 h-4 animate-spin text-[#087cff]" />
              <span>Uploading...</span>
            </div>
          )}
          {pendingAttachments.map((att, idx) => (
            <div
              key={`${att.url}-${idx}`}
              className="flex items-center justify-between gap-2.5"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {att.kind === 'image' ? (
                  <img
                    src={att.url}
                    alt={att.name}
                    className="w-9 h-9 rounded-lg object-cover border border-[#27303a] shrink-0"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-lg bg-[#202731] border border-[#27303a] flex items-center justify-center shrink-0 text-[#99a5b2]">
                    {att.kind === 'video' ? (
                      <Video className="w-4 h-4" />
                    ) : att.kind === 'audio' ? (
                      <Music className="w-4 h-4" />
                    ) : (
                      <FileText className="w-4 h-4" />
                    )}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#f4f7fa] truncate">
                    {att.name}
                  </p>
                  <p className="text-[11px] text-[#747881]">
                    {formatFileSize(att.size)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))
                }
                className="p-1 rounded-full text-[#747881] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer shrink-0"
                title="Remove attachment"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}

      <form onSubmit={handleSendMessage} className="flex items-center gap-2.5 md:gap-3">
        {/* Left Circular (+) Attach Button + Popover Menu */}
        <div className="relative shrink-0" ref={attachMenuRef}>
          <button
            type="button"
            onClick={() => {
              setIsEmojiPickerOpen(false);
              setIsAttachMenuOpen((prev) => !prev);
            }}
            className="w-8 h-8 rounded-full bg-[#151a20] border-2 border-[#747881] text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] flex items-center justify-center shrink-0 transition cursor-pointer active:scale-95"
            title="Attach file"
          >
            <Plus className={`transition-transform duration-150 ${isAttachMenuOpen ? 'rotate-45' : ''}`} />
          </button>

          {isAttachMenuOpen && (
            <div className="absolute bottom-full left-0 mb-3 w-44 bg-[#151a20] border border-[#27303a] rounded-xl shadow-xl py-1 z-50">
              <button
                type="button"
                onClick={() => {
                  setIsAttachMenuOpen(false);
                  setIsUploadModalOpen(true);
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-sm text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
              >
                <Upload className="w-4 h-4 text-[#99a5b2] shrink-0" />
                <span>Upload</span>
              </button>

              <button
                type="button"
                onClick={() => docFileInputRef.current?.click()}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-sm text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[#99a5b2] shrink-0" />
                <span>Document</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsAttachMenuOpen(false);
                  setIsLocationModalOpen(true);
                }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-sm text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
              >
                <MapPin className="w-4 h-4 text-[#99a5b2] shrink-0" />
                <span>Location</span>
              </button>
            </div>
          )}
        </div>

        {/* Rounded-Full Input Pill (Auto-growing Textarea + Smile Emoji Picker Only) */}
        <div className="flex-1 min-w-0 bg-[#151a20] border border-[#27303a] rounded-3xl pl-4 pr-2.5 flex items-end gap-2 focus-within:border-[#087cff] transition">
          <textarea
            ref={messageInputRef}
            rows={1}
            value={messageText}
            onTouchStart={() => wakeSounds(true)}
            onFocus={() => startTypingAudioSession()}
            onBlur={() => stopTypingAudioSession()}
            onPaste={handleInputPaste}
            onKeyDown={(e) => {
              if (e.key === 'Tab' && filteredMentions.length > 0) {
                e.preventDefault();
                const member = filteredMentions[0];
                const updated = messageText.replace(/@([^\s@]*)$/, `@${member.username} `);
                setMessageText(updated);
                setMentionQuery(null);
                setMentionedUserIds((prev) =>
                  prev.includes(member.id) ? prev : [...prev, member.id]
                );
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
                return;
              }
              if (!e.ctrlKey && !e.metaKey && !e.altKey && !IGNORED_KEYS.has(e.key)) {
                playKeyTypeSound();
              }
            }}
            onBeforeInput={() => {
              playKeyTypeSound();
            }}
            onChange={(e) => {
              const val = e.target.value;
              handleTypingInput(val);
              if (groupParticipants && groupParticipants.length > 0) {
                const match = val.match(/@([^\s@]*)$/);
                setMentionQuery(match ? match[1] : null);
              }
            }}
            placeholder={pendingAttachments.length > 0 ? 'Add a caption...' : 'Type your message...'}
            className="flex-1 min-w-0 bg-transparent text-base text-[#f4f7fa] placeholder-[#747881] focus:outline-none py-3 resize-none max-h-[140px] leading-snug overflow-y-auto"
          />

          <div className="relative shrink-0 pb-1" ref={emojiPickerRef}>
            <button
              type="button"
              onClick={() => {
                setIsAttachMenuOpen(false);
                setIsEmojiPickerOpen((prev) => !prev);
              }}
              className={`p-1.5 rounded-full transition cursor-pointer flex items-center justify-center ${
                isEmojiPickerOpen
                  ? 'text-[#087cff] bg-[#202731]'
                  : 'text-[#747881] hover:text-[#f4f7fa] hover:bg-[#202731]'
              }`}
              title="Add emoji"
            >
              <Smile className="w-8 h-8" />
            </button>

            {isEmojiPickerOpen && (
              <div className="absolute bottom-full right-0 mb-3 z-50">
                <EmojiPicker onSelectEmoji={handleInsertEmoji} />
              </div>
            )}
          </div>
        </div>

        {/* Right Circular Send / Mic Button */}
        {isRecording ? (
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center gap-2 px-3 py-2 rounded-full bg-red-500/15 border border-red-500/30 text-red-400 text-xs font-medium">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
              <span>
                {String(Math.floor(recordingSeconds / 60)).padStart(2, '0')}:
                {String(recordingSeconds % 60).padStart(2, '0')}
              </span>
            </div>
            <button
              type="button"
              onClick={cancelVoiceRecording}
              className="w-10 h-10 rounded-full flex items-center justify-center bg-[#202731] border border-[#27303a] text-red-400 hover:bg-red-500/15 transition cursor-pointer"
              title="Cancel recording"
            >
              <X className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={finishAndSendVoiceRecording}
              className="w-10 h-10 rounded-full flex items-center justify-center bg-[#087cff] text-white hover:bg-[#0669d6] transition cursor-pointer"
              title="Send voice note"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        ) : !messageText.trim() && pendingAttachments.length === 0 && !editingMessage ? (
          <button
            type="button"
            onClick={startVoiceRecording}
            disabled={isUploading || isSendingVoice}
            className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition bg-[#202731] border border-[#27303a] text-white hover:bg-[#2a3340] cursor-pointer"
            title="Record voice note"
          >
            {isSendingVoice ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
          </button>
        ) : (
          <button
            type="submit"
            onMouseDown={(e) => e.preventDefault()}
            disabled={(!messageText.trim() && pendingAttachments.length === 0) || isUploading}
            className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition bg-[#202731] border border-[#27303a] text-[white] cursor-pointer"
            title="Send message"
          >
            <Send className="w-4 h-4" />
          </button>
        )}
      </form>

      {/* Upload Modal (Camera or Upload from local) */}
      {isUploadModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            stopCamera();
            setIsUploadModalOpen(false);
          }}
        >
          <div
            className="w-full max-w-sm bg-[#151a20] border border-[#27303a] rounded-2xl shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#f4f7fa]">
                {isCameraActive ? 'Take Photo' : 'Upload'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  setIsUploadModalOpen(false);
                }}
                className="p-1.5 rounded-full text-[#747881] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isCameraActive ? (
              <div className="space-y-3">
                <video
                  ref={cameraVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full rounded-xl bg-black max-h-64 object-cover border border-[#27303a]"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-4 py-2 rounded-xl text-sm text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={handleCapturePhoto}
                    className="px-4 py-2 rounded-xl text-sm bg-[#202731] hover:bg-[#2a3340] border border-[#27303a] text-[#f4f7fa] font-medium transition cursor-pointer flex items-center gap-2"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Capture</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleStartCamera}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-[#1a2028] hover:bg-[#202731] border border-[#27303a] text-left text-sm text-[#f4f7fa] transition cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-[#99a5b2] shrink-0" />
                  <span>Camera</span>
                </button>

                <button
                  type="button"
                  onClick={() => localFileInputRef.current?.click()}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-[#1a2028] hover:bg-[#202731] border border-[#27303a] text-left text-sm text-[#f4f7fa] transition cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-[#99a5b2] shrink-0" />
                  <span>Upload from local</span>
                </button>

                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-[#1a2028] hover:bg-[#202731] border border-[#27303a] text-left text-sm text-[#f4f7fa] transition cursor-pointer"
                >
                  <Folder className="w-4 h-4 text-[#99a5b2] shrink-0" />
                  <span>Upload folder</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Share Location Modal */}
      {isLocationModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => !isFetchingLocation && setIsLocationModalOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-[#151a20] border border-[#27303a] rounded-2xl shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                  <MapPin className="w-5 h-5" />
                </span>
                <div>
                  <h3 className="text-base font-semibold text-[#f4f7fa]">Share Location</h3>
                  <p className="text-xs text-[#747881]">Choose current or live location</p>
                </div>
              </div>
              <button
                type="button"
                disabled={isFetchingLocation}
                onClick={() => setIsLocationModalOpen(false)}
                className="p-1.5 rounded-full text-[#747881] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              disabled={isFetchingLocation}
              onClick={handleShareCurrentLocation}
              className="w-full flex items-center gap-3 p-3 rounded-xl bg-[#1c222b] hover:bg-[#232b36] border border-[#27303a] text-left transition cursor-pointer disabled:opacity-50"
            >
              <span className="w-9 h-9 rounded-full bg-[#087cff]/15 text-[#087cff] flex items-center justify-center shrink-0">
                {isFetchingLocation ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Navigation className="w-4 h-4" />
                )}
              </span>
              <div>
                <p className="text-sm font-medium text-[#f4f7fa]">Send Current Location</p>
                <p className="text-xs text-[#747881]">Share your exact pin once</p>
              </div>
            </button>

            <div className="space-y-2 pt-1 border-t border-[#27303a]">
              <div className="flex items-center gap-2 text-xs font-medium text-[#99a5b2]">
                <Radio className="w-3.5 h-3.5 text-emerald-400" />
                <span>Share Live Location</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { minutes: 15, label: '15 min' },
                  { minutes: 60, label: '1 hour' },
                  { minutes: 480, label: '8 hours' },
                ].map((opt) => (
                  <button
                    key={opt.minutes}
                    type="button"
                    disabled={isFetchingLocation}
                    onClick={() => handleStartLiveLocation(opt.minutes, opt.label)}
                    className="py-2 px-3 rounded-xl bg-[#1c222b] hover:bg-emerald-500/15 hover:border-emerald-500/40 border border-[#27303a] text-xs font-medium text-[#f4f7fa] transition cursor-pointer disabled:opacity-50"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </footer>
  );
}

export default React.memo(ChatComposer);

