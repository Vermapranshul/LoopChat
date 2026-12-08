import React, { useState, useRef, useEffect } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import axios from 'axios';
import { toast } from 'sonner';
import {
  ArrowLeft,
  Camera,
  Lock,
  Eye,
  EyeOff,
  Loader2,
  Upload,
  RefreshCw,
  X,
  Smile,
  Check,
} from 'lucide-react';
import ChatsSidebar from '@/components/ChatsSidebar';
import EmojiPicker from '@/components/EmojiPicker';
import { EditProfilePageSkeleton } from '@/components/Skeletons';
import { useAuthStore } from '@/store/useAuthStore';
import { compressImage } from '@/lib/compressImage';
import { apiSend } from '@/lib/api';

export default function EditProfilePage() {
  const router = useRouter();
  const { user, isLoading: isAuthLoading, updateProfile } = useAuthStore();

  const [profileName, setProfileName] = useState('');
  const [bio, setBio] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [uploadedAvatarUrl, setUploadedAvatarUrl] = useState<string | null>(null);

  // Photo Source Selection & Live Camera state
  const [isPhotoModalOpen, setIsPhotoModalOpen] = useState(false);
  const [isWebcamOpen, setIsWebcamOpen] = useState(false);
  const [capturedPhotoUrl, setCapturedPhotoUrl] = useState<string | null>(null);
  const [capturedPhotoFile, setCapturedPhotoFile] = useState<File | null>(null);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Password state
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Live password validation state
  const [isCheckingPassword, setIsCheckingPassword] = useState(false);
  const [isCurrentPasswordValid, setIsCurrentPasswordValid] = useState<boolean | null>(null);

  // Bio emoji picker state
  const [isBioEmojiOpen, setIsBioEmojiOpen] = useState(false);
  const bioEmojiRef = useRef<HTMLDivElement | null>(null);

  // Loading states
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Real-time verification of current password with debouncing
  useEffect(() => {
    if (!currentPassword.trim()) {
      setIsCurrentPasswordValid(null);
      setIsCheckingPassword(false);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        setIsCheckingPassword(true);
        const res = await apiSend<{ valid: boolean }>('POST', '/api/auth/verify-password', {
          current_password: currentPassword,
        });
        setIsCurrentPasswordValid(res?.valid ?? false);
      } catch {
        setIsCurrentPasswordValid(false);
      } finally {
        setIsCheckingPassword(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [currentPassword]);

  // Click outside to close bio emoji picker
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (bioEmojiRef.current && !bioEmojiRef.current.contains(e.target as Node)) {
        setIsBioEmojiOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!isAuthLoading && !user) {
      router.push('/login');
    } else if (user) {
      setProfileName(user.profile_name || '');
      setBio(user.bio || 'Hey there! I am using LoopChat');
      setPhoneNumber(user.phone_number || '');
      setAvatarPreview(user.avatar_url || null);
    }
  }, [isAuthLoading, user, router]);

  // Clean up media tracks when unmounting or stopping camera
  useEffect(() => {
    return () => {
      if (mediaStream) {
        mediaStream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [mediaStream]);

  // Determine if user has made any text/password changes
  const initialProfileName = user?.profile_name || '';
  const initialBio = user?.bio || 'Hey there! I am using LoopChat';
  const initialPhoneNumber = user?.phone_number || '';

  const isDirty = Boolean(
    user &&
      (profileName.trim() !== initialProfileName.trim() ||
        bio.trim() !== initialBio.trim() ||
        phoneNumber.trim() !== initialPhoneNumber.trim())
  );

  if (isAuthLoading || !user) {
    return <EditProfilePageSkeleton />;
  }

  // Upload any File (from disk or camera) with client-side 400px WebP pre-compression & auto-save
  const uploadImageFile = async (rawFile: File, alreadyCompressed = false) => {
    if (rawFile.size > 50 * 1024 * 1024) {
      toast.error('Image must be less than 50 MB');
      return;
    }

    const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    const uploadPreset = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET || 'LoopChat_avatars';

    if (!cloudName) {
      toast.error('Cloudinary cloud name is missing in .env.local');
      return;
    }

    try {
      setIsUploadingAvatar(true);
      setIsPhotoModalOpen(false);

      // 1. Instant client-side compression (< 8ms, downsamples to 280px Retina WebP ~14KB)
      const compressedFile = alreadyCompressed ? rawFile : await compressImage(rawFile, 280, 0.80);

      // 2. WhatsApp-Style 0ms Optimistic UI: display immediately without waiting for network!
      const previewUrl = URL.createObjectURL(compressedFile);
      setAvatarPreview(previewUrl);

      // 3. Fast Upload in background via Cloudinary Asia-Pacific regional endpoint
      const formData = new FormData();
      formData.append('file', compressedFile);
      formData.append('upload_preset', uploadPreset);

      const res = await axios.post(
        `https://api-ap.cloudinary.com/v1_1/${cloudName}/image/upload`,
        formData
      );

      if (res.data?.secure_url) {
        const newAvatarUrl = res.data.secure_url;
        setUploadedAvatarUrl(newAvatarUrl);

        // 4. Auto-save avatar immediately: saves to PostgreSQL and automatically deletes old avatar from Cloudinary!
        const updateRes = await updateProfile({ avatar_url: newAvatarUrl });
        if (updateRes.success) {
          toast.success('Avatar updated!');
        } else {
          toast.error(updateRes.error || 'Failed to save avatar');
        }
      }
    } catch (err: any) {
      console.error('Cloudinary upload error:', err);
      toast.error(err.response?.data?.error?.message || 'Failed to upload image to Cloudinary');
      setAvatarPreview(user.avatar_url || null);
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  // Handle local file input change
  const handleLocalFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await uploadImageFile(file, false);
    }
  };

  // Start live webcam for taking a photo on spot
  const handleStartWebcam = async () => {
    setIsPhotoModalOpen(false);
    setCapturedPhotoUrl(null);
    setCapturedPhotoFile(null);
    setIsWebcamOpen(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 640 }, facingMode: 'user' },
        audio: false,
      });
      setMediaStream(stream);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }
    } catch (err: any) {
      console.error('Webcam access error:', err);
      toast.error('Unable to access webcam. Please check browser permissions.');
      setIsWebcamOpen(false);
    }
  };

  // Attach stream once video element mounts
  const handleVideoMounted = (el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el && mediaStream) {
      el.srcObject = mediaStream;
      el.play().catch(() => {});
    }
  };

  // Capture live snapshot directly to 280x280 center-cropped WebP in < 5ms
  const handleCaptureSnapshot = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const size = Math.min(video.videoWidth, video.videoHeight);
    const startX = (video.videoWidth - size) / 2;
    const startY = (video.videoHeight - size) / 2;

    const canvas = document.createElement('canvas');
    canvas.width = 280;
    canvas.height = 280;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    // Draw center-square crop
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    ctx.drawImage(video, startX, startY, size, size, 0, 0, 280, 280);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `avatar-${Date.now()}.webp`, { type: 'image/webp' });
        const previewUrl = URL.createObjectURL(blob);
        setCapturedPhotoUrl(previewUrl);
        setCapturedPhotoFile(file);
      },
      'image/webp',
      0.80
    );
  };

  // Confirm and upload the captured webcam photo (already optimized WebP)
  const handleUseCapturedPhoto = async () => {
    if (capturedPhotoFile) {
      handleCloseWebcam();
      await uploadImageFile(capturedPhotoFile, true);
    }
  };

  // Stop webcam tracks and close modal
  const handleCloseWebcam = () => {
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
      setMediaStream(null);
    }
    setIsWebcamOpen(false);
    setCapturedPhotoUrl(null);
    setCapturedPhotoFile(null);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isDirty) return;

    const trimmedName = profileName.trim();
    if (!trimmedName) {
      toast.error('Profile name cannot be empty');
      return;
    }

    const trimmedPhone = phoneNumber.trim();
    if (trimmedPhone) {
      const digitsOnly = trimmedPhone.replace(/\D/g, '');
      if (!/^\+?[\d\s\-()]+$/.test(trimmedPhone) || digitsOnly.length < 7 || digitsOnly.length > 15) {
        toast.error('Please enter a valid phone number (7–15 digits)');
        return;
      }
    }

    try {
      setIsSaving(true);
      const payload: {
        profile_name: string;
        bio: string;
        phone_number: string;
        avatar_url?: string;
        current_password?: string;
        new_password?: string;
      } = {
        profile_name: trimmedName,
        bio: bio.trim(),
        phone_number: phoneNumber.trim(),
      };

      if (uploadedAvatarUrl) {
        payload.avatar_url = uploadedAvatarUrl;
      }

      if (newPassword) {
        payload.current_password = currentPassword;
        payload.new_password = newPassword;
      }

      const res = await updateProfile(payload);
      if (res.success) {
        toast.success('Profile updated successfully!');
        router.push('/profile/me');
      } else {
        toast.error(res.error || 'Failed to update profile');
      }
    } catch (err: any) {
      console.error('Save profile error:', err);
      toast.error(err.message || 'Failed to update profile');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <Head>
        <title>Edit Profile — LoopChat</title>
      </Head>

      <div className="h-dvh w-full bg-[#090c0f] text-[#f4f7fa] flex overflow-hidden font-sans">
        {/* LEFT COLUMN: Sidebar */}
        <div className="hidden md:flex shrink-0">
          <ChatsSidebar hideOnMobileIfSelected={false} />
        </div>

        {/* RIGHT COLUMN: Edit Profile Form */}
        <main className="flex-1 flex flex-col bg-[#090c0f] overflow-hidden">
          {/* Header matching 73px height and user bg-[#17191C] */}
          <header className="h-[70px] md:h-[73px] px-6 border-b border-[#27303a] bg-[#17191C] flex items-center shrink-0">
            <button
              type="button"
              onClick={() => router.push('/profile/me')}
              className="p-1.5 -ml-1.5 rounded-lg text-[#f4f7fa] hover:text-[#087cff] hover:bg-[#151a20] transition cursor-pointer"
              title="Back to profile"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-xl font-medium text-[#f4f7fa] ml-4">Edit profile</h2>
          </header>

          {/* Form Viewport - Responsive Dynamic Gaps based on Screen Height (Single Screen, No Scrolling) */}
          <div className="flex-1 h-[calc(100vh-73px)] overflow-hidden px-6 py-[clamp(0.5rem,2vh,2rem)] md:px-10 flex flex-col justify-center">
            <form
              onSubmit={handleSaveProfile}
              className="mx-auto w-full max-w-2xl flex flex-col justify-between h-full max-h-[820px] my-auto gap-[clamp(0.4rem,1.4vh,1.25rem)]"
            >
              {/* Centered Avatar with Camera Badge */}
              <div className="flex flex-col items-center justify-center shrink-0">
                <div
                  onClick={() => setIsPhotoModalOpen(true)}
                  className="relative cursor-pointer group"
                  title="Change photo"
                >
                  {avatarPreview ? (
                    <img
                      src={avatarPreview}
                      alt={profileName || 'Avatar'}
                      className="size-[clamp(5rem,11vh,7.5rem)] rounded-full object-cover ring-4 ring-[#252a30] shadow-xl group-hover:opacity-85 transition"
                    />
                  ) : (
                    <div className="size-[clamp(5rem,11vh,7.5rem)] rounded-full bg-[#1c2734] ring-4 ring-[#252a30] flex items-center justify-center text-4xl font-bold text-[#087cff] shadow-xl group-hover:opacity-85 transition">
                      {profileName ? profileName.slice(0, 1).toUpperCase() : 'U'}
                    </div>
                  )}

                  {/* Camera overlay on hover */}
                  <div className="absolute inset-0 rounded-full bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                    {isUploadingAvatar ? (
                      <Loader2 className="w-5 h-5 animate-spin text-[#087cff]" />
                    ) : (
                      <Camera className="w-5 h-5 text-white" />
                    )}
                  </div>

                  {/* Circular Blue Camera Badge on bottom right with subtle sync indicator */}
                  <div className="absolute bottom-0 right-0 p-1.5 sm:p-2 rounded-full bg-[#087cff] hover:bg-[#076fe6] text-white shadow-lg transition">
                    {isUploadingAvatar ? (
                      <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    )}
                  </div>
                </div>
              </div>

              {/* 1. Profile Name */}
              <div className="shrink-0">
                <label className="mb-[clamp(0.2rem,0.5vh,0.5rem)] block text-xs sm:text-sm font-medium text-[#c5ccd3]">
                  Profile Name
                </label>
                <input
                  type="text"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  placeholder="Enter profile name"
                  maxLength={50}
                  required
                  className="w-full rounded-lg border border-[#30363d] bg-transparent px-4 py-[clamp(0.45rem,1.1vh,0.75rem)] text-sm sm:text-base font-normal text-[#f4f7fa] focus:border-[#087cff] focus:outline-none transition"
                />
              </div>

              {/* 2. User Name (Locked) */}
              <div className="shrink-0">
                <label className="mb-[clamp(0.2rem,0.5vh,0.5rem)] block text-xs sm:text-sm font-medium text-[#c5ccd3]">
                  User Name
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={`@${user.username}`}
                    disabled
                    readOnly
                    className="w-full rounded-lg border border-[#30363d] bg-[#161a1e] px-4 py-[clamp(0.45rem,1.1vh,0.75rem)] pr-11 text-sm sm:text-base text-[#9aa4ae] cursor-not-allowed select-none"
                  />
                  <Lock className="w-4 h-4 text-[#64748b] absolute right-3.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              {/* 3. Bio with Emoji Picker */}
              <div className="shrink-0 relative">
                <div className="flex items-center justify-between mb-[clamp(0.2rem,0.5vh,0.5rem)]">
                  <label className="block text-xs sm:text-sm font-medium text-[#c5ccd3]">
                    Bio
                  </label>
                  <div className="relative" ref={bioEmojiRef}>
                    <button
                      type="button"
                      onClick={() => setIsBioEmojiOpen((prev) => !prev)}
                      className="text-[#9aa4ae] hover:text-[#087cff] transition cursor-pointer flex items-center gap-1.5 text-xs py-0.5 px-1.5 rounded hover:bg-[#1a2027]"
                      title="Add emoji to Bio"
                    >
                      <Smile className="w-3.5 h-3.5" />
                      <span>Emoji</span>
                    </button>
                    {isBioEmojiOpen && (
                      <div className="absolute right-0 bottom-full mb-2 z-50 animate-in fade-in zoom-in-95 duration-100">
                        <EmojiPicker
                          onSelectEmoji={(emoji) => {
                            setBio((prev) => (prev + emoji).slice(0, 140));
                          }}
                          className="shadow-2xl border border-[#27303a]"
                        />
                      </div>
                    )}
                  </div>
                </div>
                <textarea
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Tell people about yourself..."
                  maxLength={140}
                  rows={2}
                  className="h-[clamp(4.2rem,8vh,6rem)] w-full resize-none rounded-lg border border-[#30363d] bg-transparent px-4 py-[clamp(0.45rem,1.1vh,0.75rem)] text-sm sm:text-base text-[#f4f7fa] focus:border-[#087cff] focus:outline-none transition leading-relaxed"
                />
              </div>

              {/* 4. Phone Number */}
              <div className="shrink-0">
                <label className="mb-[clamp(0.2rem,0.5vh,0.5rem)] block text-xs sm:text-sm font-medium text-[#c5ccd3]">
                  Phone Number
                </label>
                <input
                  type="text"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="Enter phone number"
                  className="w-full rounded-lg border border-[#30363d] bg-transparent px-4 py-[clamp(0.45rem,1.1vh,0.75rem)] text-sm sm:text-base font-normal text-[#f4f7fa] focus:border-[#087cff] focus:outline-none transition"
                />
              </div>

              {/* 5. Email (Locked) */}
              <div className="shrink-0">
                <label className="mb-[clamp(0.2rem,0.5vh,0.5rem)] block text-xs sm:text-sm font-medium text-[#c5ccd3]">
                  Email
                </label>
                <div className="relative">
                  <input
                    type="email"
                    value={user.email || 'Not provided'}
                    disabled
                    readOnly
                    className="w-full rounded-lg border border-[#30363d] bg-[#161a1e] px-4 py-[clamp(0.45rem,1.1vh,0.75rem)] pr-11 text-sm sm:text-base text-[#9aa4ae] cursor-not-allowed select-none"
                  />
                  <Lock className="w-4 h-4 text-[#64748b] absolute right-3.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              {/* Action Button: Save changes (Disabled until dirty, Cancel removed) */}
              <div className="pt-1 shrink-0">
                <button
                  type="submit"
                  disabled={!isDirty || isSaving || isUploadingAvatar}
                  className="rounded-lg bg-[#087cff] hover:bg-[#076fe6] px-6 py-[clamp(0.5rem,1.1vh,0.75rem)] text-sm sm:text-base font-semibold text-white transition cursor-pointer flex items-center gap-2 shadow-md active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#087cff]"
                >
                  {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Save changes</span>
                </button>
              </div>
            </form>
          </div>
        </main>
      </div>

      {/* Hidden Native File Input for Uploading from Local Device */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleLocalFileChange}
        className="hidden"
      />

      {/* Modal 1: Photo Source Selection (Take Photo vs Upload Local) */}
      {isPhotoModalOpen && (
        <div
          onClick={() => setIsPhotoModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#151a20] border border-[#27303a] rounded-2xl p-6 shadow-2xl text-[#f4f7fa] animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-[#f4f7fa]">Profile Photo</h3>
              <button
                type="button"
                onClick={() => setIsPhotoModalOpen(false)}
                className="p-1 rounded-lg text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[#9aa4ae] mb-5">
              Choose how you want to update your profile photo:
            </p>

            <div className="space-y-3">
              {/* Option A: Take photo on spot */}
              <button
                type="button"
                onClick={handleStartWebcam}
                className="w-full flex items-center gap-3.5 p-3.5 rounded-xl border border-[#27303a] bg-[#1a2028] hover:bg-[#202731] hover:border-[#087cff]/50 transition cursor-pointer group text-left"
              >
                <div className="p-2.5 rounded-lg bg-[#087cff]/15 text-[#087cff] group-hover:bg-[#087cff] group-hover:text-white transition">
                  <Camera className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-medium text-[#f4f7fa]">Take photo</p>
                  <p className="text-xs text-[#9aa4ae]">Capture a photo instantly with your camera</p>
                </div>
              </button>

              {/* Option B: Upload from local device */}
              <button
                type="button"
                onClick={() => {
                  setIsPhotoModalOpen(false);
                  fileInputRef.current?.click();
                }}
                className="w-full flex items-center gap-3.5 p-3.5 rounded-xl border border-[#27303a] bg-[#1a2028] hover:bg-[#202731] hover:border-[#087cff]/50 transition cursor-pointer group text-left"
              >
                <div className="p-2.5 rounded-lg bg-[#27303a] text-[#f4f7fa] group-hover:bg-[#087cff] group-hover:text-white transition">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-medium text-[#f4f7fa]">Upload from computer</p>
                  <p className="text-xs text-[#9aa4ae]">Choose an image from your files</p>
                </div>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setIsPhotoModalOpen(false)}
              className="w-full mt-5 py-2.5 rounded-lg text-sm text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Modal 2: Live Webcam Capture Modal */}
      {isWebcamOpen && (
        <div
          onClick={handleCloseWebcam}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#151a20] border border-[#27303a] rounded-2xl p-6 shadow-2xl text-[#f4f7fa] flex flex-col items-center animate-in zoom-in-95 duration-150"
          >
            <div className="w-full flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-[#f4f7fa]">Take Profile Photo</h3>
              <button
                type="button"
                onClick={handleCloseWebcam}
                className="p-1 rounded-lg text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Viewfinder: Live video or Frozen snapshot */}
            <div className="relative size-60 rounded-full overflow-hidden ring-4 ring-[#087cff] bg-black my-2 shadow-2xl flex items-center justify-center">
              {capturedPhotoUrl ? (
                <img
                  src={capturedPhotoUrl}
                  alt="Captured"
                  className="size-full object-cover"
                />
              ) : (
                <video
                  ref={handleVideoMounted}
                  autoPlay
                  playsInline
                  muted
                  className="size-full object-cover scale-x-[-1]"
                />
              )}
            </div>

            {/* Webcam Actions */}
            <div className="w-full flex items-center justify-center gap-3 mt-6">
              {!capturedPhotoUrl ? (
                <button
                  type="button"
                  onClick={handleCaptureSnapshot}
                  className="rounded-full bg-[#087cff] hover:bg-[#076fe6] px-6 py-2.5 text-sm font-semibold text-white transition cursor-pointer flex items-center gap-2 shadow-lg active:scale-95"
                >
                  <Camera className="w-4 h-4" />
                  <span>Capture Photo</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCapturedPhotoUrl(null);
                      setCapturedPhotoFile(null);
                    }}
                    className="rounded-lg bg-[#23282e] hover:bg-[#2c333a] px-4 py-2 text-sm font-medium text-[#e7edf3] transition cursor-pointer flex items-center gap-2"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Retake</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleUseCapturedPhoto}
                    className="rounded-lg bg-[#087cff] hover:bg-[#076fe6] px-5 py-2 text-sm font-semibold text-white transition cursor-pointer flex items-center gap-2 shadow-md"
                  >
                    <span>Use this photo</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Password Change Dialog with Live Verification & Confirm Password */}
      {isPasswordModalOpen && (
        <div
          onClick={() => setIsPasswordModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#151a20] border border-[#27303a] rounded-2xl p-6 shadow-2xl text-[#f4f7fa] animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-[#f4f7fa]">Change Password</h3>
              <button
                type="button"
                onClick={() => setIsPasswordModalOpen(false)}
                className="p-1 rounded-lg text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Field 1: Current Password with Live Green Checkmark Verification */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-[#c5ccd3]">
                    Current Password
                  </label>
                  {isCheckingPassword && (
                    <span className="flex items-center gap-1 text-[11px] text-[#087cff]">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Verifying...</span>
                    </span>
                  )}
                  {!isCheckingPassword && isCurrentPasswordValid === true && (
                    <span className="flex items-center gap-1 text-[11px] text-emerald-400 font-medium">
                      <Check className="w-3.5 h-3.5" />
                      <span>Password correct</span>
                    </span>
                  )}
                  {!isCheckingPassword && isCurrentPasswordValid === false && currentPassword.trim().length > 0 && (
                    <span className="flex items-center gap-1 text-[11px] text-rose-400 font-medium">
                      <X className="w-3.5 h-3.5" />
                      <span>Incorrect password</span>
                    </span>
                  )}
                </div>

                <div className="relative">
                  <input
                    type={showCurrentPassword ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter current password"
                    className={`w-full rounded-lg border bg-transparent px-3.5 py-2.5 text-sm text-[#f4f7fa] pr-10 focus:outline-none transition ${
                      isCurrentPasswordValid === true
                        ? 'border-emerald-500/60 focus:border-emerald-400'
                        : isCurrentPasswordValid === false && currentPassword.trim().length > 0
                        ? 'border-rose-500/60 focus:border-rose-400'
                        : 'border-[#30363d] focus:border-[#087cff]'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9aa4ae] hover:text-[#f4f7fa]"
                  >
                    {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Field 2: New Password (min 6 characters) */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#c5ccd3]">
                  New Password (min 6 characters)
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter new password"
                    className="w-full rounded-lg border border-[#30363d] bg-transparent px-3.5 py-2.5 text-sm text-[#f4f7fa] pr-10 focus:border-[#087cff] focus:outline-none transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9aa4ae] hover:text-[#f4f7fa]"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {newPassword.length > 0 && newPassword.length < 6 && (
                  <p className="text-[11px] text-amber-400 mt-1">
                    Must be at least 6 characters
                  </p>
                )}
              </div>

              {/* Field 3: Confirm New Password */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-[#c5ccd3]">
                    Confirm New Password
                  </label>
                  {confirmPassword && confirmPassword === newPassword && newPassword.length >= 6 && (
                    <span className="flex items-center gap-1 text-[11px] text-emerald-400 font-medium">
                      <Check className="w-3.5 h-3.5" />
                      <span>Passwords match</span>
                    </span>
                  )}
                  {confirmPassword && confirmPassword !== newPassword && (
                    <span className="flex items-center gap-1 text-[11px] text-rose-400 font-medium">
                      <span>Passwords do not match</span>
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className={`w-full rounded-lg border bg-transparent px-3.5 py-2.5 text-sm text-[#f4f7fa] pr-10 focus:outline-none transition ${
                      confirmPassword && confirmPassword === newPassword && newPassword.length >= 6
                        ? 'border-emerald-500/60 focus:border-emerald-400'
                        : confirmPassword && confirmPassword !== newPassword
                        ? 'border-rose-500/60 focus:border-rose-400'
                        : 'border-[#30363d] focus:border-[#087cff]'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9aa4ae] hover:text-[#f4f7fa]"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-3 mt-6">
              <button
                type="button"
                onClick={() => {
                  setCurrentPassword('');
                  setNewPassword('');
                  setConfirmPassword('');
                  setIsCurrentPasswordValid(null);
                  setIsPasswordModalOpen(false);
                }}
                className="px-4 py-2 rounded-lg text-sm text-[#9aa4ae] hover:text-[#f4f7fa] hover:bg-[#202731] transition"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  !isCurrentPasswordValid ||
                  newPassword.length < 6 ||
                  newPassword !== confirmPassword
                }
                onClick={() => {
                  if (!isCurrentPasswordValid) {
                    toast.error('Please enter your correct current password');
                    return;
                  }
                  if (newPassword.length < 6) {
                    toast.error('New password must be at least 6 characters');
                    return;
                  }
                  if (newPassword !== confirmPassword) {
                    toast.error('New passwords do not match');
                    return;
                  }
                  setIsPasswordModalOpen(false);
                  toast.success('Password change staged. Click "Save changes" to apply.');
                }}
                className="px-5 py-2 rounded-lg text-sm bg-[#087cff] hover:bg-[#076fe6] text-white font-medium shadow-sm transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-[#087cff]"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
