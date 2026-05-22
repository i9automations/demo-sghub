import type { Channel } from "@/lib/sg-utils";

/**
 * Inline SVG brand marks — simplified silhouettes, no face details.
 * Fill is controlled by parent via `.ch` class.
 */
export function ChannelLogo({ channel }: { channel: Channel }) {
  switch (channel) {
    // Site — storefront
    case "site":
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
          <path
            className="ch"
            d="M3 9L12 2L21 9V20C21 20.5304 20.7893 21.0391 20.4142 21.4142C20.0391 21.7893 19.5304 22 19 22H5C4.46957 22 3.96086 21.7893 3.58579 21.4142C3.21071 21.0391 3 20.5304 3 20V9Z"
          />
          <path className="ch" d="M9 22V12H15V22" opacity="0.5" />
        </svg>
      );

    // Atacado — warehouse / boxes
    case "atacado":
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
          <path className="ch" d="M1 10L12 2L23 10V22H1V10Z" opacity="0.4" />
          <rect className="ch" x="4" y="13" width="7" height="6" rx="0.5" />
          <rect className="ch" x="13" y="13" width="7" height="6" rx="0.5" />
          <rect className="ch" x="8" y="7" width="8" height="5" rx="0.5" opacity="0.7" />
        </svg>
      );

    // Mercado Livre — bag silhouette (no face)
    case "ml":
      return (
        <svg width="14" height="16" viewBox="0 0 36 40" fill="none">
          <path className="ch" d="M10 9Q10 3 18 3Q26 3 26 9L23 9Q23 6 18 6Q13 6 13 9Z" />
          <path className="ch" d="M4 9L2.5 34Q2.5 38 6 38L30 38Q33.5 38 33.5 34L32 9Z" />
        </svg>
      );

    // Shopee — rounded bag (no face)
    case "shopee":
      return (
        <svg width="14" height="16" viewBox="0 0 36 42" fill="none">
          <path className="ch" d="M11 9Q11 2 18 2Q25 2 25 9L22 9Q22 5.5 18 5.5Q14 5.5 14 9Z" />
          <rect className="ch" x="2" y="9" width="32" height="30" rx="6" ry="6" />
        </svg>
      );

    // TikTok — music note
    case "tiktok":
      return (
        <svg width="12" height="16" viewBox="0 0 32 42" fill="none">
          <path
            className="ch"
            d="M20 2C20 2 29 3.5 29 12C29 12 26 11 20 11L20 31.5C20 37.5 15.5 40 12 40C7.5 40 4 37 4 33.5C4 30 7.5 27 12 27C14 27 16 27.6 18 29L18 5.5Q18 2 20 2Z"
          />
        </svg>
      );
  }
}
