import { channelConfig, type Channel } from "@/lib/sg-utils";

interface ChannelBadgeProps {
  channel: Channel;
  size?: "sm" | "md";
}

export default function ChannelBadge({ channel, size = "sm" }: ChannelBadgeProps) {
  const cfg = channelConfig[channel];
  const labels: Record<Channel, string> = { ml: "ML", site: "SITE", atacado: "ATA", shopee: "SP", tiktok: "TK" };

  return (
    <span
      className={`inline-flex items-center font-semibold rounded-full ${
        size === "sm" ? "text-[10px] px-2 py-0.5" : "text-xs px-2.5 py-1"
      }`}
      style={{
        backgroundColor: `${cfg.color}15`,
        color: cfg.color,
      }}
    >
      {labels[channel]}
    </span>
  );
}
