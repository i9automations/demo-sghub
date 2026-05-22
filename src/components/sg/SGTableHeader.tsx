// src/components/sg/SGTableHeader.tsx
// Usar como className no <thead> ou linha de cabecalho:
// className={sgTableHeaderClass}

export const sgTableHeaderClass = `
  bg-[#222222] border-b border-white/[0.08]
`;

export const sgTableHeaderCellClass = `
  px-3.5 py-2.5
  text-[8px] font-semibold text-white/30
  uppercase tracking-[0.10em]
  text-left
`;

// Badge de status semantico para tabelas
type StatusType = 'RUPTURA' | 'CRITICO' | 'BAIXO' | 'SAUDAVEL' | 'OK' | 'CONFIRMADO' | 'PENDENTE' | 'CANCELADO';

export function SGStatusBadge({ status }: { status: StatusType | string }) {
  const map: Record<string, { bg: string; color: string }> = {
    RUPTURA:    { bg: 'rgba(252,165,165,0.10)', color: '#fca5a5' },
    CRITICO:    { bg: 'rgba(252,211,77,0.10)',  color: '#fcd34d' },
    BAIXO:      { bg: 'rgba(147,197,253,0.10)', color: '#93c5fd' },
    SAUDAVEL:   { bg: 'rgba(110,231,183,0.10)', color: '#6ee7b7' },
    OK:         { bg: 'rgba(110,231,183,0.10)', color: '#6ee7b7' },
    CONFIRMADO: { bg: 'rgba(110,231,183,0.10)', color: '#6ee7b7' },
    PENDENTE:   { bg: 'rgba(252,211,77,0.10)',  color: '#fcd34d' },
    CANCELADO:  { bg: 'rgba(252,165,165,0.10)', color: '#fca5a5' },
  };

  const s = map[status] || { bg: 'rgba(255,255,255,0.06)', color: 'rgba(245,244,240,0.30)' };

  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded-full text-[8px] font-bold uppercase tracking-[0.08em]"
      style={{ background: s.bg, color: s.color, border: `1px solid ${s.color}30` }}
    >
      {status}
    </span>
  );
}
