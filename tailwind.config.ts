import type { Config } from "tailwindcss";

export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        sg: {
          bg:               "rgb(var(--sg-bg) / <alpha-value>)",
          surface:          "rgb(var(--sg-surface) / <alpha-value>)",
          "surface-alt":    "rgb(var(--sg-surface-alt) / <alpha-value>)",
          "surface-header": "rgb(var(--sg-surface-header) / <alpha-value>)",
          border:           "var(--sg-border)",
          "border-subtle":  "var(--sg-border-subtle)",
          "text-primary":   "rgb(var(--sg-text-primary) / <alpha-value>)",
          "text-secondary": "var(--sg-text-secondary)",
          "text-tertiary":  "var(--sg-text-tertiary)",
          "hover-bg":       "var(--sg-hover-bg)",
          "active-bg":      "var(--sg-active-bg)",
          ml:               "rgb(var(--sg-ml) / <alpha-value>)",
          ns:               "rgb(var(--sg-ns) / <alpha-value>)",
          shopee:           "rgb(var(--sg-shopee) / <alpha-value>)",
          tiktok:           "rgb(var(--sg-tiktok) / <alpha-value>)",
          success:          "rgb(var(--sg-success) / <alpha-value>)",
          "success-bg":     "var(--sg-success-bg)",
          danger:           "rgb(var(--sg-danger) / <alpha-value>)",
          "danger-bg":      "var(--sg-danger-bg)",
          warning:          "rgb(var(--sg-warning) / <alpha-value>)",
          "warning-bg":     "var(--sg-warning-bg)",
          info:             "rgb(var(--sg-info) / <alpha-value>)",
          "info-bg":        "var(--sg-info-bg)",
        },
      },
      fontFamily: {
        display: ["'Outfit'", "sans-serif"],
        poppins: ["'Poppins'", "sans-serif"],
      },
      fontSize: {
        "sg-2xl":  "var(--sg-text-2xl)",
        "sg-xl":   "var(--sg-text-xl)",
        "sg-lg":   "var(--sg-text-lg)",
        "sg-base": "var(--sg-text-base)",
        "sg-sm":   "var(--sg-text-sm)",
        "sg-xs":   "var(--sg-text-xs)",
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        sg:    "var(--sg-radius-lg)",
        "sg-sm": "var(--sg-radius-sm)",
      },
      keyframes: {
        shimmer: {
          "0%": { backgroundPosition: "-200% 0" },
          "100%": { backgroundPosition: "200% 0" },
        },
      },
      animation: {
        shimmer: "shimmer 2s linear infinite",
      },
    },
  },
  plugins: [require("tailwindcss-animate"), require("@tailwindcss/typography")],
} satisfies Config;
