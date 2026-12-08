import React, { useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Mail, Lock, Eye, EyeOff, ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import LoopLogo from '@/components/LoopLogo';
import ChatsSidebar from '@/components/ChatsSidebar';
import MobileBottomNav from '@/components/MobileBottomNav';
import { apiSend } from '@/lib/api';
import { useAuthStore } from '@/store/useAuthStore';

export default function ResetPasswordPage() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const isLoggedInEmailLocked = Boolean(user?.email);
  const [email, setEmail] = useState(user?.email || '');

  useEffect(() => {
    if (user?.email) {
      setEmail(user.email);
    }
  }, [user?.email]);
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [emailVerified, setEmailVerified] = useState(false);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  const handleSendOtp = async () => {
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      toast.error('Please enter a valid email address');
      return;
    }
    setIsSendingOtp(true);
    try {
      await apiSend('POST', '/api/auth/send-email-otp', { email: trimmed });
      setOtpSent(true);
      toast.success('Verification code sent to your email');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to send verification code');
    } finally {
      setIsSendingOtp(false);
    }
  };

  const handleConfirmOtp = async () => {
    if (otpCode.trim().length !== 6) {
      toast.error('Please enter the 6-digit code');
      return;
    }
    setIsVerifyingOtp(true);
    try {
      await apiSend('POST', '/api/auth/verify-email-otp', {
        email: email.trim(),
        otp: otpCode.trim(),
      });
      setEmailVerified(true);
      toast.success('Email verified!');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Invalid or expired OTP');
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailVerified) {
      toast.error('Please verify your email first');
      return;
    }
    if (newPassword.length < 6) {
      toast.error('Password must be at least 6 characters');
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }

    setIsUpdating(true);
    try {
      await apiSend('POST', '/api/auth/reset-password', {
        email: email.trim(),
        otp: otpCode.trim(),
        new_password: newPassword,
      });
      toast.success(isLoggedInEmailLocked ? 'Password updated!' : 'Password updated! Please sign in.');
      router.push(isLoggedInEmailLocked ? '/chats' : '/login');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to update password');
    } finally {
      setIsUpdating(false);
    }
  };

  const cardContent = (
    <div className="w-full max-w-[440px] rounded-2xl border border-[#27303a] bg-[#17191C] p-[clamp(1.25rem,3vh,2.5rem)] shadow-2xl flex flex-col items-center">
          <div className="mb-[clamp(0.75rem,2.2vh,2rem)]">
            <LoopLogo size={34} />
          </div>

          <h1 className="text-xl sm:text-2xl font-bold text-[#f4f7fa] tracking-tight mb-1 text-center">
            Reset your password
          </h1>
          <p className="text-xs sm:text-sm text-[#99a5b2] mb-6 text-center">
            Verify your email to set a new password
          </p>

          <form onSubmit={handleUpdatePassword} className="w-full space-y-4">
            {/* Email Field with Verify */}
            <div className="space-y-1">
              <label className="block text-xs sm:text-sm font-medium text-[#dce2e8]">
                Email
              </label>
              <div className="relative flex items-center">
                <span className="absolute left-4 text-[#99a5b2]">
                  <Mail className="w-4 h-4 sm:w-5 sm:h-5" />
                </span>
                <input
                  type="email"
                  value={email}
                  readOnly={isLoggedInEmailLocked}
                  disabled={isLoggedInEmailLocked}
                  onChange={(e) => {
                    if (isLoggedInEmailLocked) return;
                    setEmail(e.target.value);
                    setEmailVerified(false);
                    setOtpSent(false);
                    setOtpCode('');
                  }}
                  placeholder="you@company.com"
                  className={`w-full h-[clamp(2.85rem,6vh,3.5rem)] pl-11 sm:pl-12 pr-24 rounded-xl border border-[#333d47] bg-[#151a20] text-sm sm:text-base font-normal placeholder-[#576472] outline-none focus:border-[#087cff] focus:ring-1 focus:ring-[#087cff] transition ${
                    isLoggedInEmailLocked ? 'text-[#99a5b2] cursor-not-allowed' : 'text-[#f4f7fa]'
                  }`}
                />
                {emailVerified ? (
                  <span className="absolute right-3.5 text-xs font-semibold text-emerald-400">
                    Verified ✓
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isSendingOtp || !email.trim()}
                    onClick={handleSendOtp}
                    className="absolute right-3.5 text-xs font-semibold text-[#087cff] hover:text-[#3b9bff] disabled:opacity-40 transition cursor-pointer"
                  >
                    {isSendingOtp ? 'Sending...' : otpSent ? 'Resend' : 'Verify'}
                  </button>
                )}
              </div>
            </div>

            {/* OTP Input */}
            {otpSent && !emailVerified && (
              <div className="space-y-1">
                <label className="block text-xs sm:text-sm font-medium text-[#dce2e8]">
                  Email OTP Code
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Enter 6-digit code"
                    className="flex-1 h-[clamp(2.85rem,6vh,3.5rem)] px-4 rounded-xl border border-[#333d47] bg-[#151a20] text-sm sm:text-base tracking-widest text-[#f4f7fa] placeholder-[#576472] outline-none focus:border-[#087cff] focus:ring-1 focus:ring-[#087cff] transition"
                  />
                  <button
                    type="button"
                    disabled={isVerifyingOtp || otpCode.trim().length !== 6}
                    onClick={handleConfirmOtp}
                    className="h-[clamp(2.85rem,6vh,3.5rem)] px-4 rounded-xl bg-[#087cff] hover:bg-[#0669d6] disabled:opacity-50 text-xs sm:text-sm font-semibold text-white transition cursor-pointer shrink-0"
                  >
                    {isVerifyingOtp ? 'Checking...' : 'Confirm'}
                  </button>
                </div>
              </div>
            )}

            {/* New Password + Confirm Password (after email verified) */}
            {emailVerified && (
              <>
                <div className="space-y-1">
                  <label className="block text-xs sm:text-sm font-medium text-[#dce2e8]">
                    New Password
                  </label>
                  <div className="relative flex items-center">
                    <span className="absolute left-4 text-[#99a5b2]">
                      <Lock className="w-4 h-4 sm:w-5 sm:h-5" />
                    </span>
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full h-[clamp(2.85rem,6vh,3.5rem)] pl-11 sm:pl-12 pr-12 rounded-xl border border-[#333d47] bg-[#151a20] text-sm sm:text-base font-normal text-[#f4f7fa] placeholder-[#576472] outline-none focus:border-[#087cff] focus:ring-1 focus:ring-[#087cff] transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((p) => !p)}
                      className="absolute right-4 text-[#99a5b2] hover:text-[#f4f7fa] cursor-pointer"
                    >
                      {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs sm:text-sm font-medium text-[#dce2e8]">
                    Confirm New Password
                  </label>
                  <div className="relative flex items-center">
                    <span className="absolute left-4 text-[#99a5b2]">
                      <Lock className="w-4 h-4 sm:w-5 sm:h-5" />
                    </span>
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full h-[clamp(2.85rem,6vh,3.5rem)] pl-11 sm:pl-12 pr-12 rounded-xl border border-[#333d47] bg-[#151a20] text-sm sm:text-base font-normal text-[#f4f7fa] placeholder-[#576472] outline-none focus:border-[#087cff] focus:ring-1 focus:ring-[#087cff] transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((p) => !p)}
                      className="absolute right-4 text-[#99a5b2] hover:text-[#f4f7fa] cursor-pointer"
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isUpdating}
                  className="w-full h-[clamp(2.85rem,6vh,3.5rem)] rounded-xl bg-[#087cff] hover:bg-[#0669d6] disabled:opacity-50 text-sm sm:text-base font-semibold text-white transition cursor-pointer"
                >
                  {isUpdating ? 'Updating...' : 'Update Password'}
                </button>
              </>
            )}
          </form>

          <Link
            href={isLoggedInEmailLocked ? '/chats' : '/login'}
            className="mt-5 inline-flex items-center gap-1.5 text-xs sm:text-sm text-[#99a5b2] hover:text-[#f4f7fa] transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{isLoggedInEmailLocked ? 'Back to Chats' : 'Back to Sign In'}</span>
          </Link>
        </div>
  );

  return (
    <>
      <Head>
        <title>Reset Password — LoopChat</title>
      </Head>

      {user ? (
        <>
          <div className="h-dvh w-full bg-[#090c0f] text-[#f4f7fa] flex overflow-hidden font-sans">
            <aside className="hidden md:flex md:w-[384px] lg:w-[524px] flex-col border-r border-[#27303a] bg-[#17191C] shrink-0">
              <ChatsSidebar hideOnMobileIfSelected={false} />
            </aside>
            <main className="flex-1 flex flex-col bg-[#090c0f] min-w-0">
              <header className="h-[73px] px-4 md:px-6 border-b border-[#27303a] bg-[#17191C] flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => router.push('/chats')}
                  className="p-2 rounded-lg text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#151a20] transition cursor-pointer"
                  title="Back to chats"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <h1 className="text-lg font-semibold">Reset Password</h1>
              </header>
              <div className="flex-1 overflow-y-auto flex items-center justify-center p-4 pb-24 md:p-8">
                {cardContent}
              </div>
            </main>
          </div>
          <MobileBottomNav />
        </>
      ) : (
        <main className="h-dvh w-full bg-[#090c0f] flex items-center justify-center p-3 sm:p-6 overflow-hidden">
          {cardContent}
        </main>
      )}
    </>
  );
}
