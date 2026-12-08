import React from 'react';

interface LoopLogoProps {
  className?: string;
  size?: number;
  showText?: boolean;
}

export default function LoopLogo({ className = '', size = 36, showText = true }: LoopLogoProps) {
  if (showText) {
    return (
      <div className={`flex items-center justify-center select-none ${className}`}>
        <img
          src="/logo.png"
          alt="LoopChat"
          className="h-10 w-auto object-contain"
        />
      </div>
    );
  }

  return (
    <div className={`flex items-center justify-center select-none ${className}`}>
      <img
        src="/favicon.png"
        alt="LoopChat Logo"
        style={{ height: size, width: size }}
        className="object-contain"
      />
    </div>
  );
}
