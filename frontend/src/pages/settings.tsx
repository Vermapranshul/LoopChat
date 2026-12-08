import React, { useEffect, useRef, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import {
  ArrowLeft,
  Shield,
  Eye,
  CheckCheck,
  Image as ImageIcon,
  FileText,
  Scale,
  ChevronRight,
  ChevronDown,
  Loader2,
  Check,
} from 'lucide-react';
import { toast } from 'sonner';
import ChatsSidebar from '@/components/ChatsSidebar';
import MobileBottomNav from '@/components/MobileBottomNav';
import { ProfilePageSkeleton } from '@/components/Skeletons';
import { apiSend } from '@/lib/api';
import { useAuthStore } from '@/store/useAuthStore';

interface PrivacyState {
  show_last_seen: boolean;
  show_online_status: boolean;
  send_read_receipts: boolean;
  avatar_visibility: 'everyone' | 'friends' | 'nobody';
}

export default function SettingsPage() {
  const router = useRouter();
  const { user, isLoading: isAuthLoading, updateUser } = useAuthStore();

  const [privacy, setPrivacy] = useState<PrivacyState>({
    show_last_seen: user?.show_last_seen ?? true,
    show_online_status: user?.show_online_status ?? true,
    send_read_receipts: user?.send_read_receipts ?? true,
    avatar_visibility: user?.avatar_visibility ?? 'everyone',
  });
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [isAvatarMenuOpen, setIsAvatarMenuOpen] = useState(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!isAuthLoading && !user) {
      router.push('/login');
    }
  }, [isAuthLoading, user, router]);

  useEffect(() => {
    if (user) {
      setPrivacy({
        show_last_seen: user.show_last_seen ?? true,
        show_online_status: user.show_online_status ?? true,
        send_read_receipts: user.send_read_receipts ?? true,
        avatar_visibility: user.avatar_visibility ?? 'everyone',
      });
    }
  }, [user?.id]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, []);

  if (isAuthLoading || !user) {
    return <ProfilePageSkeleton />;
  }

  const updatePrivacySetting = <K extends keyof PrivacyState>(key: K, value: PrivacyState[K]) => {
    const nextState: PrivacyState = { ...privacy, [key]: value };
    setPrivacy(nextState);
    setSaveStatus('saving');

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(async () => {
      try {
        const res = await apiSend('PATCH', '/api/auth/privacy', nextState);
        updateUser({ ...user, ...res });
        setSaveStatus('saved');
        setTimeout(() => setSaveStatus('idle'), 1500);
      } catch {
        setSaveStatus('idle');
        toast.error('Failed to save privacy settings');
      }
    }, 500);
  };

  return (
    <>
      <Head>
        <title>Settings — LoopChat</title>
      </Head>

      <div className="h-dvh w-full bg-[#090c0f] text-[#f4f7fa] flex overflow-hidden font-sans">
        <aside className="hidden md:flex md:w-[384px] lg:w-[524px] flex-col border-r border-[#27303a] bg-[#17191C] shrink-0">
          <ChatsSidebar hideOnMobileIfSelected={false} />
        </aside>

        <main className="flex-1 flex flex-col bg-[#090c0f] min-w-0">
          <header className="h-[73px] px-4 md:px-6 border-b border-[#27303a] bg-[#17191C] flex items-center justify-between shrink-0">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => router.push('/chats')}
                className="p-2 rounded-lg text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#151a20] transition cursor-pointer"
                title="Back to chats"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <h1 className="text-lg font-semibold">Settings</h1>
            </div>

            {saveStatus === 'saving' && (
              <span className="inline-flex items-center gap-1.5 text-xs text-[#99a5b2]">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#087cff]" />
                Saving...
              </span>
            )}
            {saveStatus === 'saved' && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                <Check className="w-3.5 h-3.5" />
                Saved
              </span>
            )}
          </header>

          <div className="flex-1 overflow-y-auto p-4 pb-24 md:p-8">
            <div className="max-w-2xl mx-auto space-y-6">
              {/* Privacy Settings Section */}
              <section className="bg-[#151a20] border border-[#27303a] rounded-2xl divide-y divide-[#27303a]">
                <div className="p-5 flex items-center gap-2.5">
                  <Shield className="w-4 h-4 text-[#087cff]" />
                  <h2 className="text-sm font-semibold text-[#f4f7fa]">Privacy</h2>
                </div>

                {/* Show Last Seen */}
                <div className="p-5 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <Eye className="w-4 h-4 text-[#99a5b2] mt-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-medium text-[#f4f7fa]">Show Last Seen</p>
                      <p className="text-xs text-[#99a5b2] mt-0.5">
                        Let others see when you were last active
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={privacy.show_last_seen}
                    onClick={() => updatePrivacySetting('show_last_seen', !privacy.show_last_seen)}
                    className={`w-11 h-6 rounded-full transition relative cursor-pointer shrink-0 ${
                      privacy.show_last_seen ? 'bg-[#087cff]' : 'bg-[#2a3340]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
                        privacy.show_last_seen ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Show Online Status */}
                <div className="p-5 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 mt-1.5 ml-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-medium text-[#f4f7fa]">Show Online Status</p>
                      <p className="text-xs text-[#99a5b2] mt-0.5">
                        Display your live green online indicator to friends
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={privacy.show_online_status}
                    onClick={() =>
                      updatePrivacySetting('show_online_status', !privacy.show_online_status)
                    }
                    className={`w-11 h-6 rounded-full transition relative cursor-pointer shrink-0 ${
                      privacy.show_online_status ? 'bg-[#087cff]' : 'bg-[#2a3340]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
                        privacy.show_online_status ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Read Receipts */}
                <div className="p-5 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <CheckCheck className="w-4 h-4 text-[#087cff] mt-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-medium text-[#f4f7fa]">Read Receipts</p>
                      <p className="text-xs text-[#99a5b2] mt-0.5">
                        Send blue ticks when you read messages
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={privacy.send_read_receipts}
                    onClick={() =>
                      updatePrivacySetting('send_read_receipts', !privacy.send_read_receipts)
                    }
                    className={`w-11 h-6 rounded-full transition relative cursor-pointer shrink-0 ${
                      privacy.send_read_receipts ? 'bg-[#087cff]' : 'bg-[#2a3340]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
                        privacy.send_read_receipts ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Profile Photo Visibility */}
                <div className="p-5 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <ImageIcon className="w-4 h-4 text-[#99a5b2] mt-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-medium text-[#f4f7fa]">Profile Photo Visibility</p>
                      <p className="text-xs text-[#99a5b2] mt-0.5">
                        Control who can view your avatar
                      </p>
                    </div>
                  </div>
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => setIsAvatarMenuOpen((p) => !p)}
                      className="inline-flex items-center gap-2.5 bg-[#0e1116] hover:bg-[#1a2029] border border-[#27303a] rounded-xl px-3.5 py-2 text-xs font-medium text-[#f4f7fa] transition cursor-pointer"
                    >
                      <span>
                        {privacy.avatar_visibility === 'everyone'
                          ? 'Everyone'
                          : privacy.avatar_visibility === 'friends'
                          ? 'Friends only'
                          : 'Nobody'}
                      </span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-[#99a5b2] transition-transform ${
                          isAvatarMenuOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {isAvatarMenuOpen && (
                      <>
                        <div
                          className="fixed inset-0 z-20"
                          onClick={() => setIsAvatarMenuOpen(false)}
                        />
                        <div className="absolute right-0 top-full mt-1.5 w-40 bg-[#151a20] border border-[#27303a] rounded-xl shadow-2xl py-1 z-30">
                          {(
                            [
                              { value: 'everyone', label: 'Everyone' },
                              { value: 'friends', label: 'Friends only' },
                              { value: 'nobody', label: 'Nobody' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => {
                                setIsAvatarMenuOpen(false);
                                updatePrivacySetting('avatar_visibility', opt.value);
                              }}
                              className="w-full flex items-center justify-between px-3.5 py-2 text-left text-xs text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                            >
                              <span>{opt.label}</span>
                              {privacy.avatar_visibility === opt.value && (
                                <Check className="w-3.5 h-3.5 text-[#087cff]" />
                              )}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </section>

              {/* Legal Section */}
              <section className="bg-[#151a20] border border-[#27303a] rounded-2xl divide-y divide-[#27303a]">
                <div className="p-5 flex items-center gap-2.5">
                  <Scale className="w-4 h-4 text-[#087cff]" />
                  <h2 className="text-sm font-semibold text-[#f4f7fa]">Legal</h2>
                </div>

                <Link
                  href="/terms"
                  className="p-5 flex items-center justify-between hover:bg-[#1a2029] transition"
                >
                  <div className="flex items-center gap-3">
                    <FileText className="w-4 h-4 text-[#99a5b2]" />
                    <span className="text-sm font-medium text-[#f4f7fa]">Terms &amp; Conditions</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#64748b]" />
                </Link>

                <Link
                  href="/privacy-policy"
                  className="p-5 flex items-center justify-between hover:bg-[#1a2029] transition"
                >
                  <div className="flex items-center gap-3">
                    <Shield className="w-4 h-4 text-[#99a5b2]" />
                    <span className="text-sm font-medium text-[#f4f7fa]">Privacy Policy</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#64748b]" />
                </Link>
              </section>
            </div>
          </div>
        </main>
      </div>
      <MobileBottomNav />
    </>
  );
}
