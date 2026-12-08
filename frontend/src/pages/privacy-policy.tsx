import React from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { ArrowLeft, Shield } from 'lucide-react';
import ChatsSidebar from '@/components/ChatsSidebar';
import MobileBottomNav from '@/components/MobileBottomNav';
import { useAuthStore } from '@/store/useAuthStore';

export default function PrivacyPolicyPage() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);

  return (
    <>
      <Head>
        <title>Privacy Policy — LoopChat</title>
      </Head>

      <div className="h-dvh w-full bg-[#090c0f] text-[#f4f7fa] flex overflow-hidden font-sans">
        {user && (
          <aside className="hidden md:flex md:w-[384px] lg:w-[524px] flex-col border-r border-[#27303a] bg-[#17191C] shrink-0">
            <ChatsSidebar hideOnMobileIfSelected={false} />
          </aside>
        )}

        <main className="flex-1 flex flex-col bg-[#090c0f] min-w-0">
          <header className="h-[73px] px-4 md:px-6 border-b border-[#27303a] bg-[#17191C] flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => router.back()}
              className="p-2 rounded-lg text-[#99a5b2] hover:text-[#f4f7fa] hover:bg-[#151a20] transition cursor-pointer"
              title="Go back"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-[#087cff]" />
              <h1 className="text-lg font-semibold">Privacy Policy</h1>
            </div>
          </header>

          <div className="flex-1 overflow-y-auto p-4 pb-24 md:p-8">
            <div className="max-w-3xl mx-auto bg-[#17191C] border border-[#27303a] rounded-2xl p-6 sm:p-8 space-y-5 text-sm leading-relaxed text-[#c5ccd3]">
              <p className="text-xs text-[#64748b]">Last updated: December 2026</p>

              <section className="space-y-2">
                <h2 className="text-base font-semibold text-[#f4f7fa]">1. Information We Collect</h2>
                <p>
                  LoopChat collects the account information you provide (such as username, email address,
                  profile name, optional bio, and avatar) along with messages, group memberships, and call
                  logs needed to operate real-time messaging and calls.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-semibold text-[#f4f7fa]">2. Privacy Controls</h2>
                <p>
                  You can control your Last Seen, Online Status, Read Receipts (Blue Ticks), and Profile
                  Photo Visibility at any time from your Settings page.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-semibold text-[#f4f7fa]">3. Media &amp; Calls</h2>
                <p>
                  Uploaded images, videos, voice notes, and documents are stored via Cloudinary solely for
                  delivery to your conversation participants. Voice and video calls use peer-to-peer
                  WebRTC connections.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-semibold text-[#f4f7fa]">4. Data Retention &amp; Security</h2>
                <p>
                  Passwords are salted and hashed with Argon2id. We never sell your personal data to third
                  parties. You may clear or delete conversations from your view at any time.
                </p>
              </section>
            </div>
          </div>
        </main>
      </div>
      {user && <MobileBottomNav />}
    </>
  );
}
