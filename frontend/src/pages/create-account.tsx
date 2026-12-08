import React, { useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { User, Mail, Lock, Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import LoopLogo from '@/components/LoopLogo';
import { apiSend } from '@/lib/api';
import { useAuthStore } from '@/store/useAuthStore';
import { registerSchema, RegisterFormData } from '@/lib/validations/auth';

export default function CreateAccountPage() {
  const router = useRouter();
  const setAuth = useAuthStore((state) => state.setAuth);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [emailVerified, setEmailVerified] = useState(false);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<keyof RegisterFormData, string>>>({});

  const validateField = (field: keyof RegisterFormData, value: string) => {
    const currentValues = { fullName, email, password, [field]: value };
    const result = registerSchema.safeParse(currentValues);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path[0] === field);
      setErrors((prev) => ({ ...prev, [field]: issue ? issue.message : undefined }));
    } else {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();

    // 1. Validate with Zod
    const validation = registerSchema.safeParse({ fullName, email, password });
    if (!validation.success) {
      const fieldErrors: Partial<Record<keyof RegisterFormData, string>> = {};
      validation.error.issues.forEach((issue) => {
        const field = issue.path[0] as keyof RegisterFormData;
        fieldErrors[field] = issue.message;
      });
      setErrors(fieldErrors);
      toast.error('Please fix the errors in the form');
      return;
    }

    if (!emailVerified) {
      setErrors((prev) => ({
        ...prev,
        email: 'Email verification is pending. Please verify your email first.',
      }));
      toast.error('Please verify your email before creating an account');
      return;
    }

    setErrors({});

    try {
      setLoading(true);

      // Derive username from email (e.g. "alex" from "alex@company.com")
      const baseUser = email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '');
      const uniqueUsername = `${baseUser}_${Math.floor(1000 + Math.random() * 9000)}`;

      const res = await apiSend('POST', '/api/auth/register', {
        email,
        username: uniqueUsername,
        profile_name: fullName,
        password,
      });

      setAuth(res.user, res.token);
      toast.success(res.message || 'Account created successfully!');
      router.push('/chats');
    } catch (err: any) {
      const errorMessage =
        err.response?.data?.error || err.message || 'Failed to create account. Please try again.';
      toast.error(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Head>
        <title>Create your account — LoopChat</title>
      </Head>

      <main className="h-dvh w-full bg-[#090c0f] flex items-center justify-center p-3 sm:p-6 overflow-hidden">
        <div className="w-full max-w-[440px] rounded-2xl border border-[#27303a] bg-[#17191C] p-[clamp(1.25rem,3vh,2.5rem)] shadow-2xl flex flex-col items-center">
          {/* Logo Header */}
          <div className="mb-[clamp(0.75rem,2.2vh,2rem)]">
            <LoopLogo size={34} />
          </div>

          {/* Heading */}
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#f4f7fa] tracking-tight text-center">
            Create your account
          </h1>
          <p className="mt-1 sm:mt-2 text-sm sm:text-base font-normal text-[#99a5b2] text-center">
            Bring your crew together.
          </p>

          {/* Form */}
          <form onSubmit={handleRegister} className="w-full mt-[clamp(0.85rem,2.4vh,2rem)] space-y-[clamp(0.65rem,1.6vh,1.25rem)]" noValidate>
            {/* Full Name Field */}
            <div className="space-y-1">
              <label className="block text-xs sm:text-sm font-medium text-[#dce2e8]">
                Full name
              </label>
              <div className="relative flex items-center">
                <span className="absolute left-4 text-[#99a5b2]">
                  <User className="w-4 h-4 sm:w-5 sm:h-5" />
                </span>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    if (errors.fullName) validateField('fullName', e.target.value);
                  }}
                  onBlur={() => validateField('fullName', fullName)}
                  placeholder="Your full name"
                  className="w-full h-[clamp(2.85rem,6vh,3.5rem)] pl-11 sm:pl-12 pr-4 rounded-xl border border-[#333d47] bg-[#151a20] text-sm sm:text-base font-normal text-[#f4f7fa] placeholder-[#576472] outline-none focus:border-[#087cff] focus:ring-1 focus:ring-[#087cff] transition"
                />
              </div>
              {errors.fullName && (
                <p className="text-xs text-red-500 font-medium pl-1 animate-fadeIn">
                  {errors.fullName}
                </p>
              )}
            </div>

            {/* Email Field */}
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
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setEmailVerified(false);
                    setOtpSent(false);
                    setOtpCode('');
                    if (errors.email) validateField('email', e.target.value);
                  }}
                  onBlur={() => validateField('email', email)}
                  placeholder="you@company.com"
                  className="w-full h-[clamp(2.85rem,6vh,3.5rem)] pl-11 sm:pl-12 pr-24 rounded-xl border border-[#333d47] bg-[#151a20] text-sm sm:text-base font-normal text-[#f4f7fa] placeholder-[#576472] outline-none focus:border-[#087cff] focus:ring-1 focus:ring-[#087cff] transition"
                />
                {emailVerified ? (
                  <span className="absolute right-3.5 text-xs font-semibold text-emerald-400">
                    Verified ✓
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isSendingOtp || !email.trim()}
                    onClick={async () => {
                      const check = registerSchema.shape.email.safeParse(email);
                      if (!check.success) {
                        setErrors((prev) => ({
                          ...prev,
                          email: check.error.issues[0]?.message || 'Enter a valid email',
                        }));
                        return;
                      }
                      setErrors((prev) => ({ ...prev, email: undefined }));
                      setIsSendingOtp(true);
                      try {
                        await apiSend('POST', '/api/auth/send-email-otp', { email: email.trim() });
                        setOtpSent(true);
                        toast.success('Verification code sent to your email');
                      } catch (err: any) {
                        toast.error(err?.response?.data?.error || 'Failed to send verification code');
                      } finally {
                        setIsSendingOtp(false);
                      }
                    }}
                    className="absolute right-3.5 text-xs font-semibold text-[#087cff] hover:text-[#3b9bff] disabled:opacity-40 transition cursor-pointer"
                  >
                    {isSendingOtp ? 'Sending...' : otpSent ? 'Resend' : 'Verify'}
                  </button>
                )}
              </div>
              {errors.email && (
                <p className="text-xs text-red-500 font-medium pl-1 animate-fadeIn">
                  {errors.email}
                </p>
              )}
            </div>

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
                    onClick={async () => {
                      setIsVerifyingOtp(true);
                      try {
                        await apiSend('POST', '/api/auth/verify-email-otp', {
                          email: email.trim(),
                          otp: otpCode.trim(),
                        });
                        setEmailVerified(true);
                        setErrors((prev) => ({ ...prev, email: undefined }));
                        toast.success('Email verified!');
                      } catch (err: any) {
                        toast.error(err?.response?.data?.error || 'Invalid or expired OTP');
                      } finally {
                        setIsVerifyingOtp(false);
                      }
                    }}
                    className="h-[clamp(2.85rem,6vh,3.5rem)] px-4 rounded-xl bg-[#087cff] hover:bg-[#0669d6] disabled:opacity-50 text-xs sm:text-sm font-semibold text-white transition cursor-pointer shrink-0"
                  >
                    {isVerifyingOtp ? 'Checking...' : 'Confirm'}
                  </button>
                </div>
              </div>
            )}

            {/* Password Field */}
            <div className="space-y-1">
              <label className="block text-xs sm:text-sm font-medium text-[#dce2e8]">
                Password
              </label>
              <div className="relative flex items-center">
                <span className="absolute left-4 text-[#99a5b2]">
                  <Lock className="w-4 h-4 sm:w-5 sm:h-5" />
                </span>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (errors.password) validateField('password', e.target.value);
                  }}
                  onBlur={() => validateField('password', password)}
                  placeholder="Create a password"
                  className="w-full h-[clamp(2.85rem,6vh,3.5rem)] pl-11 sm:pl-12 pr-12 rounded-xl border border-[#333d47] bg-[#151a20] text-sm sm:text-base font-normal text-[#f4f7fa] placeholder-[#576472] outline-none focus:border-[#087cff] focus:ring-1 focus:ring-[#087cff] transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 text-[#99a5b2] hover:text-[#f4f7fa] transition p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4 sm:w-5 sm:h-5" /> : <Eye className="w-4 h-4 sm:w-5 sm:h-5" />}
                </button>
              </div>
              {errors.password && (
                <p className="text-xs text-red-500 font-medium pl-1 animate-fadeIn">
                  {errors.password}
                </p>
              )}
            </div>

            {/* Create account button */}
            <button
              type="submit"
              disabled={loading}
              className="w-full h-[clamp(2.85rem,6vh,3.5rem)] rounded-xl bg-[#087cff] hover:bg-[#076ee3] active:scale-[0.99] text-sm sm:text-base font-semibold text-[#ffffff] shadow-lg shadow-[#087cff]/20 transition disabled:opacity-50 disabled:cursor-not-allowed mt-1"
            >
              {loading ? 'Creating account...' : 'Create account'}
            </button>
          </form>

          {/* Terms & Privacy Policy Disclaimer */}
          <p className="mt-[clamp(0.65rem,1.6vh,1.25rem)] text-xs font-normal text-[#99a5b2] text-center leading-relaxed max-w-xs">
            By creating an account, you agree to the{' '}
            <Link href="#" className="text-[#1297ff] hover:underline" onClick={(e) => e.preventDefault()}>
              Terms
            </Link>{' '}
            and{' '}
            <Link href="#" className="text-[#1297ff] hover:underline" onClick={(e) => e.preventDefault()}>
              Privacy Policy
            </Link>
            .
          </p>

          {/* Footer link to sign in */}
          <p className="mt-[clamp(0.75rem,2vh,2rem)] text-xs sm:text-sm font-normal text-[#99a5b2] text-center">
            Already have an account?{' '}
            <Link href="/login" className="text-sm font-medium text-[#1297ff] hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </main>
    </>
  );
}
