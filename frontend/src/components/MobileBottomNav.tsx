import React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { MessageSquare, Phone, Settings } from 'lucide-react';
import { useCallStore } from '@/store/useCallStore';

export default function MobileBottomNav() {
  const router = useRouter();
  const path = router.pathname;
  const hasMissedCallBadge = useCallStore((s) => s.hasMissedCallBadge);

  const items = [
    { href: '/chats', label: 'Chats', icon: MessageSquare, active: path.startsWith('/chats') },
    { href: '/history', label: 'Calls', icon: Phone, active: path === '/history' },
    { href: '/settings', label: 'Settings', icon: Settings, active: path === '/settings' },
  ];

  return (
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#17191C]/95 backdrop-blur border-t border-[#27303a] flex items-center justify-around py-2 px-2">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`flex flex-col items-center gap-0.5 px-4 py-1 rounded-xl transition ${
              item.active ? 'text-[#087cff]' : 'text-[#99a5b2] hover:text-[#f4f7fa]'
            }`}
          >
            <div className="relative">
              <Icon className="w-5 h-5" />
              {item.href === '/history' && hasMissedCallBadge && (
                <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-red-500" />
              )}
            </div>
            <span className="text-[11px] font-medium">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
