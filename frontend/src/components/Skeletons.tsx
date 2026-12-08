import React from 'react';

export function ChatListRowsSkeleton({ count = 7 }: { count?: number }) {
  return (
    <div className="divide-y divide-[#27303a]/40 animate-pulse">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-3.5 px-4 py-3.5">
          <div className="w-12 h-12 rounded-full bg-[#202731] shrink-0" />
          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="h-3.5 w-32 rounded-full bg-[#202731]" />
              <div className="h-2.5 w-10 rounded-full bg-[#1a2028]" />
            </div>
            <div className="h-3 w-44 rounded-full bg-[#1a2028]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ChatMessagesSkeleton() {
  const rows = [
    { out: false, w: 'w-52' },
    { out: false, w: 'w-36' },
    { out: true, w: 'w-48' },
    { out: false, w: 'w-60' },
    { out: true, w: 'w-40' },
    { out: true, w: 'w-56' },
    { out: false, w: 'w-44' },
  ];

  return (
    <div className="space-y-3 py-2 animate-pulse">
      <div className="flex justify-center py-1">
        <div className="h-5 w-16 rounded-full bg-[#151a20] border border-[#27303a]" />
      </div>
      {rows.map((r, i) => (
        <div
          key={i}
          className={`flex items-end gap-2.5 ${r.out ? 'justify-end' : 'justify-start'}`}
        >
          {!r.out && <div className="w-9 h-9 rounded-full bg-[#1c222b] shrink-0" />}
          <div
            className={`h-10 ${r.w} rounded-2xl ${
              r.out ? 'bg-[#0b2342] rounded-br-xs' : 'bg-[#1c1e22] rounded-bl-xs'
            }`}
          />
        </div>
      ))}
    </div>
  );
}

export function ChatsPageSkeleton() {
  return (
    <div className="h-dvh w-full bg-[#090c0f] flex overflow-hidden font-sans">
      {/* Left Sidebar Skeleton */}
      <aside className="w-full md:w-[384px] lg:w-[524px] flex flex-col border-r border-[#27303a] bg-[#17191C] shrink-0">
        <div className="h-16 px-4 border-b border-[#27303a] flex items-center justify-between animate-pulse">
          <div className="h-5 w-28 rounded-full bg-[#202731]" />
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-[#202731]" />
            <div className="w-8 h-8 rounded-full bg-[#202731]" />
          </div>
        </div>
        <div className="p-3 border-b border-[#27303a] animate-pulse">
          <div className="h-10 w-full rounded-xl bg-[#151a20] border border-[#27303a]" />
        </div>
        <div className="flex-1 overflow-hidden">
          <ChatListRowsSkeleton count={8} />
        </div>
      </aside>

      {/* Right Chat Panel Skeleton */}
      <main className="hidden md:flex flex-1 flex-col bg-black">
        <div className="h-16 px-6 border-b border-[#27303a] bg-[#17191C] flex items-center justify-between animate-pulse">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#202731]" />
            <div className="space-y-1.5">
              <div className="h-3.5 w-32 rounded-full bg-[#202731]" />
              <div className="h-2.5 w-16 rounded-full bg-[#1a2028]" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#202731]" />
            <div className="w-8 h-8 rounded-lg bg-[#202731]" />
          </div>
        </div>
        <div className="flex-1 p-6 overflow-hidden">
          <ChatMessagesSkeleton />
        </div>
        <div className="p-4 bg-[#17191C] border-t border-[#27303a] flex items-center gap-3 animate-pulse">
          <div className="w-8 h-8 rounded-full bg-[#202731] shrink-0" />
          <div className="h-11 flex-1 rounded-full bg-[#151a20] border border-[#27303a]" />
          <div className="w-10 h-10 rounded-full bg-[#202731] shrink-0" />
        </div>
      </main>
    </div>
  );
}

export function ProfileDetailsSkeleton() {
  return (
    <div className="max-w-2xl mx-auto space-y-8 animate-pulse">
      <div className="flex flex-col sm:flex-row sm:items-center gap-6">
        <div className="w-28 h-28 rounded-full bg-[#1c222b] border border-[#27303a] shrink-0" />
        <div className="flex-1 space-y-3">
          <div className="h-6 w-48 rounded-full bg-[#202731]" />
          <div className="h-4 w-32 rounded-full bg-[#1a2028]" />
          <div className="h-4 w-64 rounded-full bg-[#1a2028]" />
        </div>
      </div>

      <div className="rounded-2xl bg-[#151a20] border border-[#27303a] p-6 space-y-4">
        <div className="h-4 w-28 rounded-full bg-[#202731]" />
        <div className="h-11 w-full rounded-xl bg-[#1c222b]" />
        <div className="h-11 w-full rounded-xl bg-[#1c222b]" />
      </div>
    </div>
  );
}

export function ProfilePageSkeleton() {
  return (
    <div className="h-dvh w-full bg-[#090c0f] flex overflow-hidden font-sans">
      <aside className="hidden md:flex md:w-[384px] lg:w-[524px] flex-col border-r border-[#27303a] bg-[#17191C] shrink-0">
        <div className="h-16 px-4 border-b border-[#27303a] animate-pulse" />
        <ChatListRowsSkeleton count={7} />
      </aside>
      <main className="flex-1 flex flex-col bg-[#090c0f]">
        <div className="h-16 px-6 border-b border-[#27303a] bg-[#17191C] flex items-center gap-3 animate-pulse">
          <div className="w-8 h-8 rounded-full bg-[#202731]" />
          <div className="h-4 w-36 rounded-full bg-[#202731]" />
        </div>
        <div className="flex-1 p-6 md:p-12 lg:p-16">
          <ProfileDetailsSkeleton />
        </div>
      </main>
    </div>
  );
}

export function EditProfilePageSkeleton() {
  return (
    <div className="h-dvh w-full bg-[#090c0f] flex overflow-hidden font-sans">
      <aside className="hidden md:flex md:w-[384px] lg:w-[524px] flex-col border-r border-[#27303a] bg-[#17191C] shrink-0">
        <div className="h-16 px-4 border-b border-[#27303a] animate-pulse" />
        <ChatListRowsSkeleton count={7} />
      </aside>
      <main className="flex-1 flex flex-col bg-[#090c0f]">
        <div className="h-16 px-6 border-b border-[#27303a] bg-[#17191C] flex items-center gap-3 animate-pulse">
          <div className="w-8 h-8 rounded-full bg-[#202731]" />
          <div className="h-4 w-32 rounded-full bg-[#202731]" />
        </div>
        <div className="flex-1 p-6 md:p-12 max-w-2xl w-full mx-auto space-y-6 animate-pulse">
          <div className="flex items-center gap-5">
            <div className="w-24 h-24 rounded-full bg-[#1c222b]" />
            <div className="h-9 w-36 rounded-xl bg-[#202731]" />
          </div>
          <div className="space-y-4">
            <div className="h-12 w-full rounded-xl bg-[#151a20] border border-[#27303a]" />
            <div className="h-12 w-full rounded-xl bg-[#151a20] border border-[#27303a]" />
            <div className="h-24 w-full rounded-xl bg-[#151a20] border border-[#27303a]" />
            <div className="h-11 w-32 rounded-xl bg-[#202731]" />
          </div>
        </div>
      </main>
    </div>
  );
}

export function SearchDropdownSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="p-2 space-y-2 animate-pulse">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-2.5 py-2">
          <div className="w-9 h-9 rounded-full bg-[#202731] shrink-0" />
          <div className="flex-1 space-y-1.5">
            <div className="h-3.5 w-28 rounded-full bg-[#202731]" />
            <div className="h-2.5 w-20 rounded-full bg-[#1a2028]" />
          </div>
        </div>
      ))}
    </div>
  );
}
