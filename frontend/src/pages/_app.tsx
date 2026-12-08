import '@/styles/globals.css';
import type { AppProps } from 'next/app';
import Head from 'next/head';
import { Inter } from 'next/font/google';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { GoogleOAuthProvider } from '@react-oauth/google';
import FetchInitialData from '@/components/FetchInitialData';
import CallModal from '@/components/CallModal';
import { Toaster } from 'sonner';
import { useAuthStore } from '@/store/useAuthStore';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
});

const googleClientId =
  process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
  '669421239780-8aipdivq7eqdh9qif6ffn14om3f2ttkj.apps.googleusercontent.com';

export default function App({ Component, pageProps }: AppProps) {
  const user = useAuthStore((s) => s.user);
  const isStaff = user?.is_staff === true;
  const [privacyBlur, setPrivacyBlur] = useState(false);

  useEffect(() => {
    if (isStaff) return;

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    const handleDragStart = (e: DragEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'IMG') {
        e.preventDefault();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (
        e.key === 'F12' ||
        e.key === 'PrintScreen' ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c'].includes(key)) ||
        ((e.ctrlKey || e.metaKey) && ['u', 'p'].includes(key))
      ) {
        e.preventDefault();
        if (e.key === 'PrintScreen') {
          setPrivacyBlur(true);
          setTimeout(() => setPrivacyBlur(false), 1500);
        }
      }
    };

    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('dragstart', handleDragStart);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('dragstart', handleDragStart);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isStaff]);

  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      })
  );

  return (
    <GoogleOAuthProvider clientId={googleClientId}>
      <Head>
        <link rel="preconnect" href="https://api-ap.cloudinary.com" crossOrigin="anonymous" />
        <link rel="dns-prefetch" href="https://api-ap.cloudinary.com" />
      </Head>
      <QueryClientProvider client={queryClient}>
        <FetchInitialData>
          <div className={`${inter.className} ${inter.variable} font-sans ${privacyBlur ? 'blur-xl select-none' : ''}`}>
            <Component {...pageProps} />
            <CallModal />
            <Toaster richColors position="top-right" duration={2000} />
          </div>
        </FetchInitialData>
      </QueryClientProvider>
    </GoogleOAuthProvider>
  );
}
