import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/router";
import { toast } from "sonner";
import LoopLogo from "./LoopLogo";
import SearchBar from "./SearchBar";
import NotificationBell from "./NotificationBell";
import { Menu, Search, UserPen, Users, LogOut, KeyRound, Settings } from 'lucide-react';
import { useAuthStore } from "@/store/useAuthStore";

const Header = () => {
  const router = useRouter();
  const { user, logout } = useAuthStore();
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const toggleMobileSearch = () => {
    setIsMobileSearchOpen((prev) => !prev);
  };

  // Close hamburger menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsMenuOpen(false);
      }
    };
    if (isMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isMenuOpen]);

  return (
    <header className="py-4 border-b border-[#27303a] bg-[#17191C] px-0 flex items-center justify-between relative">
      <div className="w-full  flex flex-row justify-between items-center px-3.5 relative">
        {/* Hamburger Menu with Dropdown */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setIsMenuOpen((prev) => !prev)}
            className="p-1 rounded-lg hover:bg-[#202731] text-[#f4f7fa] hover:text-[#087cff] transition cursor-pointer flex items-center justify-center"
            title="Main menu"
            aria-label="Open main menu"
          >
            <Menu className="w-6 h-6 shrink-0" />
          </button>

          {isMenuOpen && (
            <div className="absolute left-0 top-full mt-2 w-72 bg-[#151a20] border border-[#27303a] rounded-2xl shadow-2xl p-3 z-50 animate-in fade-in zoom-in-95 duration-150">
              {/* 1. Big Circle in the Center with Image or Initials, and Name below */}
              <div
                onClick={() => {
                  setIsMenuOpen(false);
                  router.push('/profile/me');
                }}
                className="flex flex-col items-center justify-center pt-3 pb-4 px-2 border-b border-[#27303a]/70 mb-2 cursor-pointer hover:bg-[#1c222b]/60 rounded-xl transition"
                title="View your profile"
              >
                {user?.avatar_url ? (
                  <img
                    src={user.avatar_url}
                    alt={user.profile_name}
                    className="w-20 h-20 rounded-full object-cover border-2 border-[#27303a] shadow-lg"
                  />
                ) : (
                  <div className="w-20 h-20 rounded-full bg-[#1c2734] border-2 border-[#27303a] flex items-center justify-center text-2xl font-bold text-[#087cff] shadow-lg">
                    {user?.profile_name?.slice(0, 1).toUpperCase() || 'U'}
                  </div>
                )}
                <h4 className="mt-3 text-base font-semibold text-[#f4f7fa] text-center truncate max-w-full">
                  {user?.profile_name || 'My Profile'}
                </h4>
                <p className="text-xs text-[#99a5b2] text-center truncate max-w-full mt-0.5">
                  @{user?.username || 'username'}
                </p>
              </div>

              {/* 2. Options */}
              <div className="space-y-1">
                {/* Option 1: Edit profile */}
                <button
                  type="button"
                  onClick={() => {
                    setIsMenuOpen(false);
                    router.push('/edit-profile');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                >
                  <UserPen className="w-4 h-4 text-[#99a5b2]" />
                  <span>Edit profile</span>
                </button>

                {/* Option 2: Create a group */}
                <button
                  type="button"
                  onClick={() => {
                    setIsMenuOpen(false);
                    router.push('/chats?createGroup=1');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                >
                  <Users className="w-4 h-4 text-[#99a5b2]" />
                  <span>Create a group</span>
                </button>

                {/* Option 3: Reset password */}
                <button
                  type="button"
                  onClick={() => {
                    setIsMenuOpen(false);
                    router.push('/resetPassword');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                >
                  <KeyRound className="w-4 h-4 text-[#99a5b2]" />
                  <span>Reset password</span>
                </button>

                {/* Option 4: Settings */}
                <button
                  type="button"
                  onClick={() => {
                    setIsMenuOpen(false);
                    router.push('/settings');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-[#f4f7fa] hover:bg-[#202731] transition cursor-pointer"
                >
                  <Settings className="w-4 h-4 text-[#99a5b2]" />
                  <span>Settings</span>
                </button>

                {/* Option 5: Sign out */}
                <button
                  type="button"
                  onClick={() => {
                    setIsMenuOpen(false);
                    logout();
                    router.push('/login');
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm text-rose-400 hover:bg-rose-500/10 transition cursor-pointer"
                >
                  <LogOut className="w-4 h-4 text-rose-400" />
                  <span>Sign out</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* LoopChat Logo: Disappears on mobile when search is open! */}
        <div
          className={`transition-all duration-300 ease-in-out ${
            isMobileSearchOpen ? "hidden lg:flex" : "flex"
          }`}
        >
          <LoopLogo size={28} className="shrink-0"/>
        </div>

        {/* Mobile Search Bar: Opens from right to left, closes left to right */}
        <div
          className={`lg:hidden transition-all duration-300 ease-in-out ${
            isMobileSearchOpen
              ? "flex-1 ml-3 max-w-full opacity-100 translate-x-0"
              : "w-0 opacity-0 translate-x-full overflow-hidden pointer-events-none"
          }`}
        >
          <div className="flex items-center gap-2 w-full">
            <SearchBar
              className="w-full"
              autoFocus={true}
              isMobile={true}
              onClose={() => setIsMobileSearchOpen(false)}
            />
            {/* Clicking search icon again minimizes it */}
            <button
              type="button"
              onClick={toggleMobileSearch}
              className="p-1 text-[#087cff] hover:text-[#3894ff] shrink-0 cursor-pointer"
              title="Close Search"
            >
              <Search className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Desktop Search Bar (Always visible on large screens) */}
        <SearchBar className="hidden lg:block w-74" />

        {/* Action Area: Single Bell Mount (Never duplicates in DOM!) */}
        <div className="flex items-center gap-2 shrink-0">
          {!isMobileSearchOpen && (
            <button
              type="button"
              onClick={toggleMobileSearch}
              className="p-1 text-[#f4f7fa] lg:hidden hover:text-[#087cff] transition cursor-pointer"
              aria-label="Open Search"
            >
              <Search className="w-5 h-5" />
            </button>
          )}

          {/* Mounted exactly once */}
          <NotificationBell />
        </div>
      </div>
    </header>
  );
};

export default Header;


