import { cn } from "@/lib/utils";

function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-md bg-gradient-to-r from-white/[0.06] via-white/[0.10] to-white/[0.06] bg-[length:200%_100%] animate-shimmer", className)} {...props} />;
}

export { Skeleton };
