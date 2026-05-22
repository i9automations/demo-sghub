import { cn } from "@/lib/utils";
import type { ReactNode, HTMLAttributes } from "react";

interface GlassCardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: "blur" | "solid";
  children: ReactNode;
  className?: string;
}

export default function GlassCard({
  variant = "solid",
  children,
  className,
  ...props
}: GlassCardProps) {
  void variant;
  return (
    <div
      className={cn("sg-card", className)}
      {...props}
    >
      {children}
    </div>
  );
}
