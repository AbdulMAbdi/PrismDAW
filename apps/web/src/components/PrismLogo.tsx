"use client";

import { useId } from "react";

export interface PrismLogoProps {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  className?: string;
}

const MARK_SIZES: Record<NonNullable<PrismLogoProps["size"]>, number> = {
  sm: 24,
  md: 30,
  lg: 36,
};

const WORDMARK_CLASSES: Record<NonNullable<PrismLogoProps["size"]>, string> = {
  sm: "text-sm",
  md: "text-base",
  lg: "text-lg",
};

export function PrismLogo({
  size = "md",
  showWordmark = true,
  className = "",
}: PrismLogoProps) {
  const uid = useId().replace(/:/g, "");
  const gradId = `prism-stroke-${uid}`;
  const fillId = `prism-fill-${uid}`;
  const px = MARK_SIZES[size];

  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width={px}
        height={px}
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label={showWordmark ? undefined : "Prism"}
        aria-hidden={showWordmark ? true : undefined}
        className="shrink-0"
      >
        <defs>
          <linearGradient id={gradId} x1="6" y1="5" x2="30" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#22D3EE" />
            <stop offset="52%" stopColor="#818CF8" />
            <stop offset="100%" stopColor="#F59E0B" />
          </linearGradient>
          <linearGradient id={fillId} x1="18" y1="5" x2="18" y2="28" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.18" />
            <stop offset="55%" stopColor="#818CF8" stopOpacity="0.1" />
            <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.14" />
          </linearGradient>
        </defs>

        {/* Incoming dry beam */}
        <path
          d="M2 21L13.5 17.5"
          stroke="currentColor"
          strokeOpacity="0.78"
          strokeWidth="1.75"
          strokeLinecap="round"
        />

        {/* Refracted spectrum rays */}
        <path
          d="M22.5 15.5L34 11.5"
          stroke="#22D3EE"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <path
          d="M23.5 18L34 18"
          stroke="#A78BFA"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <path
          d="M22.5 20.5L34 24.5"
          stroke="#F59E0B"
          strokeWidth="1.75"
          strokeLinecap="round"
        />

        {/* Sharp glass prism triangle */}
        <path
          d="M18 5L30 28H6L18 5Z"
          fill={`url(#${fillId})`}
          stroke={`url(#${gradId})`}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>

      {showWordmark ? (
        <span
          className={`font-display font-semibold tracking-tight text-[var(--text-primary)] ${WORDMARK_CLASSES[size]}`}
        >
          PRISM
        </span>
      ) : null}
    </span>
  );
}
