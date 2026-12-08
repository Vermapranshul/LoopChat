import { useEffect } from 'react';
import { useRouter } from 'next/router';
import { ProfilePageSkeleton } from '@/components/Skeletons';

export default function LegacyYourProfileRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/profile/me');
  }, [router]);

  return <ProfilePageSkeleton />;
}
