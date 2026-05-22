// src/components/sg/SGBadge.tsx
type BadgeVariant = 'default' | 'success' | 'danger' | 'warning' | 'info' | 'channel';

interface SGBadgeProps {
  label: string;
  variant?: BadgeVariant;
  color?: string; // para channel badges com cor dinamica
}

export function SGBadge({ label, variant = 'default', color }: SGBadgeProps) {
  const styles = {
    default: 'bg-white/[0.06] text-white/30 border-white/[0.08]',
    success: 'bg-emerald-300/[0.08] text-emerald-300 border-emerald-300/20',
    danger:  'bg-red-300/[0.08] text-red-300 border-red-300/20',
    warning: 'bg-yellow-300/[0.08] text-yellow-300 border-yellow-300/20',
    info:    'bg-blue-300/[0.08] text-blue-300 border-blue-300/20',
    channel: '',
  }[variant];

  const channelStyle = variant === 'channel' && color
    ? { backgroundColor: `${color}18`, color, borderColor: `${color}30` }
    : {};

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[8px] font-bold tracking-widest uppercase ${styles}`}
      style={channelStyle}
    >
      {label}
    </span>
  );
}
