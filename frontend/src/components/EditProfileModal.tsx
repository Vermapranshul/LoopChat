import React, { useState, useRef } from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { X, Camera, Loader2, Lock, Eye, EyeOff, User, AlignLeft } from 'lucide-react';
import { useAuthStore } from '@/store/useAuthStore';

interface EditProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function EditProfileModal({ isOpen, onClose }: EditProfileModalProps) {
  const { user, updateProfile } = useAuthStore();

  const [profileName, setProfileName] = useState(user?.profile_name || '');
  const [bio, setBio] = useState(user?.bio || 'Hey there! I am using LoopChat');
  const [avatarPreview, setAvatarPreview] = useState<string | null>(user?.avatar_url || null);
  const [uploadedAvatarUrl, setUploadedAvatarUrl] = useState<string | null>(null);

  // Password fields
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  // Loading states
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  // Handle local avatar file selection & Cloudinary direct upload
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Image must be less than 5 MB');
      return;
    }

    // Immediate optimistic preview
    const previewUrl = URL.createObjectURL(file);
    setAvatarPreview(previewUrl);

    // Direct Cloudinary upload
    const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    const uploadPreset = process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET || 'LoopChat_avatars';

    if (!cloudName) {
      toast.error('Cloudinary cloud name is not configured in .env.local');
      return;
    }

    try {
      setIsUploadingAvatar(true);
      const formData = new FormData();
      formData.append('file', file);
      formData.append('upload_preset', uploadPreset);

      const res = await axios.post(
        `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
        formData
      );

      if (res.data?.secure_url) {
        setUploadedAvatarUrl(res.data.secure_url);
        toast.success('Avatar uploaded to Cloudinary!');
      }
    } catch (err: any) {
      console.error('Cloudinary upload error:', err);
      toast.error(err.response?.data?.error?.message || 'Failed to upload image to Cloudinary');
      // Revert preview to previous URL on failure
      setAvatarPreview(user?.avatar_url || null);
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  // Submit profile changes to backend PATCH /api/auth/profile
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const trimmedName = profileName.trim();
    if (!trimmedName) {
      toast.error('Profile name cannot be empty');
      return;
    }

    if (isChangingPassword) {
      if (!currentPassword) {
        toast.error('Please enter your current password');
        return;
      }
      if (newPassword.length < 6) {
        toast.error('New password must be at least 6 characters');
        return;
      }
    }

    try {
      setIsSaving(true);
      const payload: {
        profile_name?: string;
        bio?: string;
        avatar_url?: string;
        current_password?: string;
        new_password?: string;
      } = {
        profile_name: trimmedName,
        bio: bio.trim(),
      };

      if (uploadedAvatarUrl) {
        payload.avatar_url = uploadedAvatarUrl;
      }

      if (isChangingPassword && newPassword) {
        payload.current_password = currentPassword;
        payload.new_password = newPassword;
      }

      const res = await updateProfile(payload);
      if (res.success) {
        toast.success('Profile updated successfully!');
        onClose();
      } else {
        toast.error(res.error || 'Failed to update profile');
      }
    } catch (err: any) {
      console.error('Update profile error:', err);
      toast.error(err.message || 'Failed to update profile');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 animate-in fade-in duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[#151a20] border border-[#27303a] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-[#f4f7fa] animate-in zoom-in-95 duration-150"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#27303a] bg-[#111418]">
          <h3 className="text-lg font-semibold text-[#f4f7fa]">Edit Profile</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] rounded-lg transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto max-h-[80vh]">
          {/* Avatar Section: Big Center Circle with Upload Overlay */}
          <div className="flex flex-col items-center justify-center">
            <div className="relative group cursor-pointer" onClick={() => fileInputRef.current?.click()}>
              {avatarPreview ? (
                <img
                  src={avatarPreview}
                  alt={profileName || 'Avatar'}
                  className="w-24 h-24 rounded-full object-cover border-2 border-[#27303a] shadow-xl group-hover:opacity-75 transition"
                />
              ) : (
                <div className="w-24 h-24 rounded-full bg-[#1c2734] border-2 border-[#27303a] flex items-center justify-center text-3xl font-bold text-[#087cff] shadow-xl group-hover:opacity-75 transition">
                  {profileName ? profileName.slice(0, 1).toUpperCase() : 'U'}
                </div>
              )}

              {/* Upload Badge Overlay */}
              <div className="absolute inset-0 rounded-full bg-black/40 flex flex-col items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                {isUploadingAvatar ? (
                  <Loader2 className="w-6 h-6 animate-spin text-[#087cff]" />
                ) : (
                  <>
                    <Camera className="w-6 h-6 text-white mb-0.5" />
                    <span className="text-[10px] text-white font-medium">Change</span>
                  </>
                )}
              </div>

              {/* Camera Pill Badge in Bottom Corner */}
              <div className="absolute bottom-0 right-0 p-1.5 rounded-full bg-[#087cff] text-white border-2 border-[#151a20] shadow-md">
                <Camera className="w-3.5 h-3.5" />
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>
            <p className="text-xs text-[#99a5b2] mt-2">
              {isUploadingAvatar ? 'Uploading to Cloudinary...' : 'Click circle to upload a photo'}
            </p>
          </div>

          {/* Profile Name Field */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-[#99a5b2] flex items-center gap-1.5">
              <User className="w-3.5 h-3.5" />
              <span>Your Name</span>
            </label>
            <input
              type="text"
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              placeholder="Enter your name"
              maxLength={50}
              required
              className="w-full bg-[#1c232b] border border-[#2c3642] rounded-xl px-3.5 py-2.5 text-sm text-[#f4f7fa] placeholder-[#64748b] focus:border-[#087cff] focus:outline-none transition"
            />
            <p className="text-[11px] text-[#64748b]">
              This is not your username. This name will be visible to your contacts.
            </p>
          </div>

          {/* Bio / About Field */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-[#99a5b2] flex items-center gap-1.5">
                <AlignLeft className="w-3.5 h-3.5" />
                <span>About / Bio</span>
              </label>
              <span className="text-[11px] text-[#64748b]">{bio.length}/140</span>
            </div>
            <input
              type="text"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Hey there! I am using LoopChat"
              maxLength={140}
              className="w-full bg-[#1c232b] border border-[#2c3642] rounded-xl px-3.5 py-2.5 text-sm text-[#f4f7fa] placeholder-[#64748b] focus:border-[#087cff] focus:outline-none transition"
            />
          </div>

          {/* Change Password Collapsible Section */}
          <div className="pt-2 border-t border-[#27303a]/60">
            <button
              type="button"
              onClick={() => setIsChangingPassword((prev) => !prev)}
              className="flex items-center justify-between w-full text-xs font-medium text-[#087cff] hover:text-[#3894ff] py-1 cursor-pointer transition"
            >
              <span className="flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                {isChangingPassword ? 'Cancel password change' : 'Change password'}
              </span>
              <span>{isChangingPassword ? '▲' : '▼'}</span>
            </button>

            {isChangingPassword && (
              <div className="mt-3 space-y-3 bg-[#111418] border border-[#27303a] p-3.5 rounded-xl">
                {/* Current Password */}
                <div className="space-y-1">
                  <label className="text-xs text-[#99a5b2]">Current Password</label>
                  <div className="relative">
                    <input
                      type={showCurrentPassword ? 'text' : 'password'}
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full bg-[#1c232b] border border-[#2c3642] rounded-lg px-3 py-2 pr-9 text-xs text-[#f4f7fa] focus:border-[#087cff] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#f4f7fa]"
                    >
                      {showCurrentPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* New Password */}
                <div className="space-y-1">
                  <label className="text-xs text-[#99a5b2]">New Password (min 6 characters)</label>
                  <div className="relative">
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full bg-[#1c232b] border border-[#2c3642] rounded-lg px-3 py-2 pr-9 text-xs text-[#f4f7fa] focus:border-[#087cff] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#f4f7fa]"
                    >
                      {showNewPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Modal Action Buttons */}
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#27303a]">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 rounded-xl text-sm font-medium text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || isUploadingAvatar}
              className="px-5 py-2 rounded-xl text-sm font-medium bg-[#087cff] hover:bg-[#076fe6] text-white flex items-center gap-2 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-md"
            >
              {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isSaving ? 'Saving...' : 'Save Changes'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
