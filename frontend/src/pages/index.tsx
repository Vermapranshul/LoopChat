import { useEffect } from 'react';
import { useRouter } from 'next/router';
import { useAuthStore } from '@/store/useAuthStore';

export default function Home() {
  const router = useRouter();
  const { user, isLoading } = useAuthStore();

  useEffect(() => {
    if (!isLoading) {
      if (user) {
        router.replace('/chats');
      } else {
        router.replace('/login');
      }
    }
  }, [user, isLoading, router]);

  return (
    <div className="min-h-screen w-full bg-[#090c0f] flex items-center justify-center">
      <div className="w-8 h-8 border-2 border-[#087cff] border-t-transparent rounded-full animate-spin" />
    </div>
  );
}
