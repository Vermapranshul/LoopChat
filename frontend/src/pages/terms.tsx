import React from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import { ArrowLeft, FileText } from 'lucide-react';
import ChatsSidebar from '@/components/ChatsSidebar';
import MobileBottomNav from '@/components/MobileBottomNav';
import { useAuthStore } from '@/store/useAuthStore';

export default function TermsPage() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);

  return (
    <>
      <Head>
        <title>Terms &amp; Conditions — LoopChat</title>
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
              <FileText className="w-5 h-5 text-[#087cff]" />
              <h1 className="text-lg font-semibold">Terms &amp; Conditions</h1>
            </div>
          </header>

          <div className="flex-1 overflow-y-auto p-4 pb-24 md:p-8">
            <div className="max-w-3xl mx-auto bg-[#17191C] border border-[#27303a] rounded-2xl p-6 sm:p-8 space-y-5 text-sm leading-relaxed text-[#c5ccd3]">
              <p className="text-xs text-[#64748b]">Last updated: December 2026</p>

              <section className="space-y-2">
                <h2 className="text-base font-semibold text-[#f4f7fa]">1. Acceptance of Terms</h2>
                <p>
                  By creating an account or using LoopChat, you agree to comply with these Terms &amp;
                  Conditions and all applicable laws. If you do not agree, please discontinue use of the
                  service.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-semibold text-[#f4f7fa]">2. Account &amp; Verification</h2>
                <p>
                  You are responsible for maintaining the confidentiality of your account credentials and
                  for all activities under your account. Email verification is required to activate new
                  accounts and prevent abuse.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-semibold text-[#f4f7fa]">3. Acceptable Use</h2>
                <p>
                  You agree not to use LoopChat for spam, harassment, distribution of malware, unlawful
                  content, or unauthorized scraping/probing of our APIs and WebSocket infrastructure.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-semibold text-[#f4f7fa]">4. Media &amp; Content</h2>
                <p>
                  You retain ownership of messages and media you share. By uploading media, you grant
                  LoopChat permission to store and deliver that content solely to participants in your
                  conversations.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-semibold text-[#f4f7fa]">5. Termination</h2>
                <p>
                  We reserve the right to suspend or terminate accounts that violate these terms or
                  compromise platform security.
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
