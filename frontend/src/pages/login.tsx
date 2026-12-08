import React, { useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { Mail, Lock, Eye, EyeOff } from 'lucide-react';
import { toast } from 'sonner';
import { useGoogleLogin } from '@react-oauth/google';
import axios from 'axios';
import LoopLogo from '@/components/LoopLogo';
import { apiSend } from '@/lib/api';
import { useAuthStore } from '@/store/useAuthStore';
import { loginSchema, LoginFormData } from '@/lib/validations/auth';

export default function LoginPage() {
  const router = useRouter();
  const setAuth = useAuthStore((state) => state.setAuth);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<keyof LoginFormData, string>>>({});

  const validateField = (field: keyof LoginFormData, value: string) => {
    const currentValues = { email, password, [field]: value };
    const result = loginSchema.safeParse(currentValues);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path[0] === field);
      setErrors((prev) => ({ ...prev, [field]: issue ? issue.message : undefined }));
    } else {
      setErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();

    // 1. Validate with Zod
    const validation = loginSchema.safeParse({ email, password });
    if (!validation.success) {
      const fieldErrors: Partial<Record<keyof LoginFormData, string>> = {};
      validation.error.issues.forEach((issue) => {
        const field = issue.path[0] as keyof LoginFormData;
        fieldErrors[field] = issue.message;
      });
      setErrors(fieldErrors);
      toast.error('Please fix the errors in the form');
      return;
    }

    setErrors({});

    try {
      setLoading(true);
      const res = await apiSend('POST', '/api/auth/login', {
        email,
        password,
      });

      setAuth(res.user, res.token);
      toast.success(res.message || 'Welcome back!');
      router.push('/chats');
    } catch (err: any) {
      const errorMessage =
        err.response?.data?.error || err.message || 'Login failed. Please check your credentials.';
      toast.error(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = useGoogleLogin({
    onSuccess: async (tokenResponse) => {
      try {
        setLoading(true);
        // Fetch real Google user info with access token
        const userInfo = await axios.get(
          'https://www.googleapis.com/oauth2/v3/userinfo',
          {
            headers: {
              Authorization: `Bearer ${tokenResponse.access_token}`,
            },
          }
        );

        const res = await apiSend('POST', '/api/auth/google', {
          email: userInfo.data.email,
          name: userInfo.data.name,
          avatar_url: userInfo.data.picture,
        });

        setAuth(res.user, res.token);
        toast.success(res.message || 'Signed in with Google!');
        router.push('/chats');
      } catch (err: any) {
        const errorMsg =
          err.response?.data?.error || err.message || 'Google sign-in failed';
        toast.error(errorMsg);
      } finally {
        setLoading(false);
      }
    },
    onError: (error) => {
      toast.error('Google sign-in was cancelled or failed');
      console.error('Google Sign-In Error:', error);
    },
  });

  return (
    <>
      <Head>
        <title>Sign in — LoopChat</title>
      </Head>

      <main className="h-dvh w-full bg-[#090c0f] flex items-center justify-center p-3 sm:p-6 overflow-hidden">
        <div className="w-full max-w-110 rounded-2xl border border-[#27303a] bg-[#17191C] p-[clamp(1.25rem,3vh,2.5rem)] shadow-2xl flex flex-col items-center">
          {/* Logo Header */}
          <div className="mb-[clamp(0.75rem,2.2vh,2rem)]">
            <LoopLogo size={34} />
          </div>

          {/* Heading */}
          <h1 className="text-2xl sm:text-3xl font-semibold text-[#f4f7fa] tracking-tight text-center">
            Welcome back
          </h1>
          <p className="mt-1 sm:mt-2 text-sm sm:text-base font-normal text-[#99a5b2] text-center">
            Your conversations are waiting.
          </p>

          {/* Form */}
          <form onSubmit={handleLogin} className="w-full mt-[clamp(0.85rem,2.4vh,2rem)] space-y-[clamp(0.65rem,1.6vh,1.25rem)]" noValidate>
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
                    if (errors.email) validateField('email', e.target.value);
                  }}
                  onBlur={() => validateField('email', email)}
                  placeholder="you@company.com"
                  className="w-full h-[clamp(2.85rem,6vh,3.5rem)] pl-11 sm:pl-12 pr-4 rounded-xl border border-[#333d47] bg-[#151a20] text-sm sm:text-base font-normal text-[#f4f7fa] placeholder-[#576472] outline-none focus:border-[#087cff] focus:ring-1 focus:ring-[#087cff] transition"
                />
              </div>
              {errors.email && (
                <p className="text-xs text-red-500 font-medium pl-1 animate-fadeIn">
                  {errors.email}
                </p>
              )}
            </div>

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
                  placeholder="Enter your password"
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

            {/* Forgot Password Link */}
            <div className="flex justify-end">
              <Link
                href="/resetPassword"
                className="text-xs sm:text-sm font-medium text-[#1297ff] hover:underline"
              >
                Forgot password?
              </Link>
            </div>

            {/* Sign in Button */}
            <button
              type="submit"
              disabled={loading}
              className="w-full h-[clamp(2.85rem,6vh,3.5rem)] rounded-xl bg-[#087cff] hover:bg-[#076ee3] active:scale-[0.99] text-sm sm:text-base font-semibold text-[#ffffff] shadow-lg shadow-[#087cff]/20 transition disabled:opacity-50 disabled:cursor-not-allowed duration-300 cursor-pointer"
            >
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
          </form>

          {/* Divider */}
          <div className="w-full flex items-center my-[clamp(0.75rem,2vh,1.5rem)]">
            <div className="flex-1 border-t border-[#27303a]" />
            <span className="px-4 text-xs font-medium text-[#64748b] uppercase">or</span>
            <div className="flex-1 border-t border-[#27303a]" />
          </div>

          {/* Continue with Google */}
          <button
            type="button"
            onClick={() => handleGoogleLogin()}
            disabled={loading}
            className="w-full h-[clamp(2.85rem,6vh,3.5rem)] rounded-xl border border-[#27303a] bg-[#151a20] hover:bg-[#1a2128] active:scale-[0.99] text-sm sm:text-base font-medium text-[#f4f7fa] flex items-center justify-center gap-3 transition duration-300 cursor-pointer"
          >
            {/* Google Colorful G Icon */}
            <svg width="20" height="20" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
              />
            </svg>
            Continue with Google
          </button>

          {/* Footer link to create account */}
          <p className="mt-[clamp(0.85rem,2.2vh,2rem)] text-xs sm:text-sm font-normal text-[#99a5b2] text-center">
            New to LoopChat?{' '}
            <Link href="/create-account" className="text-sm font-medium text-[#1297ff] hover:underline">
              Create account
            </Link>
          </p>
        </div>
      </main>
    </>
  );
}
