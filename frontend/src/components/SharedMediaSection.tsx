import React, { useEffect, useState } from 'react';
import { Image as ImageIcon, FileText, Music, Link as LinkIcon, Loader2, ExternalLink, Download } from 'lucide-react';
import { apiGet } from '@/lib/api';

type MediaTab = 'all' | 'image' | 'video' | 'document' | 'audio' | 'link';

interface MediaItem {
  id: string;
  sender_id: string;
  content?: string | null;
  media_url?: string | null;
  created_at: string;
}

export default function SharedMediaSection({ conversationId }: { conversationId: string | null }) {
  const [tab, setTab] = useState<MediaTab>('all');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!conversationId) return;
    let cancelled = false;
    setIsLoading(true);
    apiGet<{ items: MediaItem[] }>(`/api/conversations/${conversationId}/media?kind=${tab}&limit=30`)
      .then((res) => {
        if (!cancelled) setItems(res?.items || []);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, tab]);

  if (!conversationId) return null;

  const tabs: Array<{ id: MediaTab; label: string; icon: React.ReactNode }> = [
    { id: 'all', label: 'All', icon: <ImageIcon className="w-3.5 h-3.5" /> },
    { id: 'image', label: 'Photos', icon: <ImageIcon className="w-3.5 h-3.5" /> },
    { id: 'video', label: 'Videos', icon: <ImageIcon className="w-3.5 h-3.5" /> },
    { id: 'document', label: 'Docs', icon: <FileText className="w-3.5 h-3.5" /> },
    { id: 'audio', label: 'Audio', icon: <Music className="w-3.5 h-3.5" /> },
    { id: 'link', label: 'Links', icon: <LinkIcon className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="bg-[#151a20] border border-[#27303a] rounded-2xl p-5 space-y-4">
      <h2 className="text-sm font-semibold text-[#f4f7fa]">Shared Media & Links</h2>
      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
              tab === t.id
                ? 'bg-[#087cff] text-white'
                : 'bg-[#0e1116] text-[#99a5b2] hover:text-[#f4f7fa] border border-[#27303a]'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="py-8 flex justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-[#087cff]" />
        </div>
      ) : items.length === 0 ? (
        <p className="text-xs text-[#64748b] py-6 text-center">No {tab} items shared yet.</p>
      ) : tab === 'image' ? (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {items.map((item) => (
            <a
              key={item.id}
              href={item.media_url || '#'}
              target="_blank"
              rel="noreferrer"
              className="aspect-square rounded-xl overflow-hidden bg-[#0e1116] border border-[#27303a] hover:opacity-90 transition"
            >
              <img src={item.media_url || ''} alt="Shared" className="w-full h-full object-cover" />
            </a>
          ))}
        </div>
      ) : tab === 'video' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {items.map((item) => (
            <video
              key={item.id}
              src={item.media_url || ''}
              controls
              className="w-full aspect-video rounded-xl bg-black border border-[#27303a]"
            />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((item) => (
            <a
              key={item.id}
              href={item.media_url || item.content?.match(/https?:\/\/\S+/)?.[0] || '#'}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#0e1116] border border-[#27303a] hover:bg-[#1a2029] transition"
            >
              <span className="text-xs text-[#f4f7fa] truncate">
                {item.content || item.media_url || 'Attachment'}
              </span>
              {tab === 'link' ? (
                <ExternalLink className="w-3.5 h-3.5 text-[#087cff] shrink-0" />
              ) : (
                <Download className="w-3.5 h-3.5 text-[#087cff] shrink-0" />
              )}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
