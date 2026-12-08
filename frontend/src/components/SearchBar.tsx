import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/router";
import { Search, UserPlus, Check, X, MessageSquare } from "lucide-react";
import { toast } from "sonner";
import { apiGet, apiSend } from "@/lib/api";
import { useFriendStore } from "@/store/useFriendStore";
import { SearchDropdownSkeleton } from "@/components/Skeletons";
import {
  playFriendRequestSentSound,
  playFriendRequestAcceptedSound,
} from "@/lib/sounds";

export interface UserSearchResult {
  id: string;
  username: string;
  profile_name: string;
  email: string | null;
  phone_number: string | null;
  avatar_url: string | null;
  friendship_status: "none" | "pending_sent" | "pending_received" | "accepted";
  friendship_id: string | null;
}

interface SearchBarProps {
  className?: string;
  autoFocus?: boolean;
  onClose?: () => void;
  isMobile?: boolean;
}

const SearchBar: React.FC<SearchBarProps> = ({
  className = "",
  autoFocus = false,
  onClose,
  isMobile = false,
}) => {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<UserSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-focus on mobile when opened
  useEffect(() => {
    if (autoFocus && inputRef.current) {
      inputRef.current.focus();
    }
  }, [autoFocus]);

  // Click outside listener to close dropdown and clear search text
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
        setSearch("");
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // 300ms Debounced Search
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setIsOpen(false);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        setLoading(true);
        const res = await apiGet<{ users: UserSearchResult[] }>(
          `/api/users/search?q=${encodeURIComponent(trimmed)}`
        );
        setResults(res?.users || []);
        setIsOpen(true);
      } catch (err) {
        console.error("Search failed:", err);
      } finally {
        setLoading(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [search]);

  // Send Friend Request
  const handleSendRequest = async (receiverId: string) => {
    try {
      await apiSend("POST", "/api/friends/request", {
        receiver_id: receiverId,
      });
      // toast.success("Friend request sent!");
      playFriendRequestSentSound();

      // Update state locally so the icon changes to pending immediately
      setResults((prev) =>
        prev.map((u) =>
          u.id === receiverId ? { ...u, friendship_status: "pending_sent" } : u
        )
      );
    } catch (err: any) {
      toast.error(err.response?.data?.error || "Failed to send friend request");
    }
  };

  // Cancel Sent Friend Request
  const handleCancelRequest = async (receiverId: string) => {
    try {
      await apiSend("DELETE", `/api/friends/request/${receiverId}`);
      setResults((prev) =>
        prev.map((u) =>
          u.id === receiverId ? { ...u, friendship_status: "none" } : u
        )
      );
      toast.success("Friend request cancelled");
    } catch (err: any) {
      toast.error(err.response?.data?.error || "Failed to cancel friend request");
    }
  };

  // Accept Friend Request
  const handleAcceptRequest = async (friendshipId: string, userId: string) => {
    try {
      await apiSend("POST", "/api/friends/accept", {
        friendship_id: friendshipId,
      });
      // toast.success("Friend request accepted!");
      playFriendRequestAcceptedSound();

      // Update state locally to accepted
      setResults((prev) =>
        prev.map((u) =>
          u.id === userId ? { ...u, friendship_status: "accepted" } : u
        )
      );
    } catch (err: any) {
      toast.error(err.response?.data?.error || "Failed to accept request");
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center w-full">
        <span className="absolute left-3.5 text-[#576472]">
          <Search className="w-4 h-4" />
        </span>

        <input
          ref={inputRef}
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onFocus={() => {
            if (results.length > 0) setIsOpen(true);
          }}
          placeholder="Search by username, email, phone"
          className="w-full py-2 pl-8 pr-7 rounded-[20px] border border-[#333d47] bg-[#151a20] text-sm font-normal text-[#f4f7fa] placeholder-[#576472] outline-none focus:border-[#087cff] focus:ring-1 focus:ring-[#087cff] transition"
        />

        {/* Clear or Close Icon */}
        {search ? (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setResults([]);
              setIsOpen(false);
            }}
            className="absolute right-3 text-[#576472] hover:text-[#f4f7fa] transition cursor-pointer"
            title="Clear"
          >
            <X className="w-4 h-4" />
          </button>
        ) : null}
      </div>

      {/* Floating Results Dropdown */}
      {isOpen && (
        <div className="absolute top-full left-0 mt-2 w-full max-h-80 overflow-y-auto rounded-2xl border border-[#27303a] bg-[#17191C] shadow-2xl z-50 p-2 space-y-1">
          {loading ? (
            <SearchDropdownSkeleton count={3} />
          ) : results.length === 0 ? (
            <div className="p-4 text-center text-xs text-[#99a5b2]">
              No users found matching &quot;{search}&quot;
            </div>
          ) : (
            results.map((u) => (
              <div
                key={u.id}
                onClick={() => {
                  setIsOpen(false);
                  setSearch("");
                  onClose?.();
                  router.push(`/profile/${u.username}`);
                }}
                className="flex items-center justify-between p-2.5 rounded-xl hover:bg-[#151a20] transition group cursor-pointer"
                title={`View @${u.username}'s profile`}
              >
                {/* User Details */}
                <div className="flex items-center gap-3 min-w-0 pr-2">
                  <div className="w-9 h-9 shrink-0 rounded-full bg-[#1c232d] border border-[#27303a] flex items-center justify-center text-xs font-semibold text-[#f4f7fa] uppercase overflow-hidden">
                    {u.avatar_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={u.avatar_url}
                        alt={u.username}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      u.profile_name?.[0] || u.username[0]
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#f4f7fa] group-hover:text-[#087cff] transition truncate">
                      {u.profile_name}
                    </p>
                    <p className="text-xs text-[#99a5b2] truncate">
                      @{u.username}
                    </p>
                  </div>
                </div>

                {/* Friendship Action Icon — stopPropagation prevents opening profile when clicking action button */}
                <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                  {u.friendship_status === "none" && (
                    <button
                      type="button"
                      onClick={() => handleSendRequest(u.id)}
                      className="p-2 rounded-lg text-[#087cff] hover:bg-[#087cff]/10 active:scale-95 transition cursor-pointer"
                      title="Send Friend Request"
                    >
                      <UserPlus className="w-4 h-4" />
                    </button>
                  )}

                  {u.friendship_status === "pending_sent" && (
                    <button
                      type="button"
                      onClick={() => handleCancelRequest(u.id)}
                      className="px-2.5 py-1 rounded-lg border border-[#333d47] bg-transparent hover:bg-[#202731] hover:border-red-500/40 text-[#f4f7fa] flex items-center gap-1.5 text-xs font-normal transition cursor-pointer"
                      title="Click to cancel friend request"
                    >
                      <Check className="w-3.5 h-3.5 text-[#f4f7fa]" />
                      Requested
                    </button>
                  )}

                  {u.friendship_status === "pending_received" && (
                    <button
                      type="button"
                      onClick={() =>
                        u.friendship_id &&
                        handleAcceptRequest(u.friendship_id, u.id)
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#10b981] hover:bg-[#0da06f] active:scale-95 text-white flex items-center gap-1 text-xs font-medium transition shadow-sm cursor-pointer"
                      title="Accept Friend Request"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Accept
                    </button>
                  )}

                  {u.friendship_status === "accepted" && (
                    <button
                      type="button"
                      onClick={() => {
                        useFriendStore.getState().selectFriendById(u.id);
                        setIsOpen(false);
                        setSearch("");
                        onClose?.();
                        if (router.pathname !== "/chats") {
                          router.push("/chats");
                        }
                      }}
                      className="p-2 rounded-lg text-[#f4f7fa] hover:text-[#087cff] hover:bg-[#151a20] transition cursor-pointer"
                      title="Chat with user"
                    >
                      <MessageSquare className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

export default SearchBar;
