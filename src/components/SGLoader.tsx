import { useEffect, useRef, useState, useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabaseSG } from '@/lib/supabase';
import { format, subDays } from 'date-fns';

interface SGLoaderProps {
  onComplete: () => void;
}

const STEPS = [
  { label: 'Carregando', at: 0 },
  { label: 'Autenticando', at: 20 },
  { label: 'Buscando dados', at: 45 },
  { label: 'Preparando dashboard', at: 75 },
  { label: 'Pronto', at: 100 },
];

function getLabelForProgress(pct: number): string {
  for (let i = STEPS.length - 1; i >= 0; i--) {
    if (pct >= STEPS[i].at) return STEPS[i].label;
  }
  return STEPS[0].label;
}

export default function SGLoader({ onComplete }: SGLoaderProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);
  const [contentVisible, setContentVisible] = useState(false);
  const [lineHeight, setLineHeight] = useState(0);
  const [dataReady, setDataReady] = useState(false);
  const [minTimerDone, setMinTimerDone] = useState(false);
  const exitingRef = useRef(false);
  const queryClient = useQueryClient();

  const onCompleteStable = useCallback(onComplete, [onComplete]);

  // Prefetch SG data
  useEffect(() => {
    const startDate = format(subDays(new Date(), 29), 'yyyy-MM-dd');
    const endDate = format(new Date(), 'yyyy-MM-dd');

    const fetches = [
      queryClient.prefetchQuery({
        queryKey: ['sg-ml-sales-summary', startDate, endDate],
        queryFn: () => supabaseSG.rpc('get_ml_sales_summary', { p_start: startDate, p_end: endDate }).then(r => r.data),
        staleTime: 60_000,
      }),
      queryClient.prefetchQuery({
        queryKey: ['sg-ns-sales-summary', startDate, endDate],
        queryFn: () => supabaseSG.rpc('get_ns_sales_summary', { p_start: startDate, p_end: endDate }).then(r => r.data),
        staleTime: 60_000,
      }),
      queryClient.prefetchQuery({
        queryKey: ['sg-shopee-sales-summary', startDate, endDate],
        queryFn: () => supabaseSG.rpc('get_shopee_sales_summary', { p_start: startDate, p_end: endDate }).then(r => r.data),
        staleTime: 60_000,
      }),
      queryClient.prefetchQuery({
        queryKey: ['sg-tiktok-sales-summary', startDate, endDate],
        queryFn: () => supabaseSG.rpc('get_tiktok_sales_summary', { p_start: startDate, p_end: endDate }).then(r => r.data),
        staleTime: 60_000,
      }),
      queryClient.prefetchQuery({
        queryKey: ['sg-ml-stock'],
        queryFn: () => supabaseSG.from('mercadolivre_stock_full').select('item_id, variation_id, sku, title, available_quantity, updated_at').then(r => r.data),
        staleTime: 60_000,
      }),
      queryClient.prefetchQuery({
        queryKey: ['sg-bling-stock'],
        queryFn: () => supabaseSG.from('bling_stock').select('*').then(r => r.data),
        staleTime: 60_000,
      }),
    ];

    Promise.allSettled(fetches).then(() => setDataReady(true));
  }, [queryClient]);

  // Canvas blobs — render at half resolution for performance
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    let animId: number;
    let w: number, h: number;
    const DPR = 0.5; // half resolution — blobs are soft, no visible difference

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = Math.round(rect.width * DPR);
      h = Math.round(rect.height * DPR);
      canvas.width = w;
      canvas.height = h;
    };
    resize();
    window.addEventListener('resize', resize);

    const blobs = [
      { gx: 0.25, gy: 0.30, r: 0.52, spd: 0.18, ph: 0.0, lum: 42 },
      { gx: 0.75, gy: 0.25, r: 0.38, spd: 0.13, ph: 2.1, lum: 22 },
      { gx: 0.55, gy: 0.72, r: 0.45, spd: 0.22, ph: 4.2, lum: 32 },
      { gx: 0.15, gy: 0.78, r: 0.32, spd: 0.15, ph: 1.1, lum: 18 },
      { gx: 0.85, gy: 0.65, r: 0.28, spd: 0.19, ph: 3.3, lum: 26 },
    ];

    const t0 = performance.now();

    function draw(now: number) {
      const t = (now - t0) / 1000;
      ctx.fillStyle = '#090909';
      ctx.fillRect(0, 0, w, h);

      for (let i = 0; i < blobs.length; i++) {
        const b = blobs[i];
        const cx = b.gx * w + Math.sin(t * b.spd + b.ph) * 0.12 * w;
        const cy = b.gy * h + Math.cos(t * b.spd * 0.7 + b.ph) * 0.10 * h;
        const sc = 1 + Math.sin(t * b.spd * 0.5 + b.ph) * 0.14;
        const r = Math.min(w, h) * b.r * sc;
        const v = b.lum;

        const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        gr.addColorStop(0, `rgba(${v},${v},${v},0.88)`);
        gr.addColorStop(0.45, `rgba(${v},${v},${v},0.30)`);
        gr.addColorStop(1, `rgba(${v},${v},${v},0)`);

        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      animId = requestAnimationFrame(draw);
    }

    animId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  // Content fade in
  useEffect(() => {
    const t = setTimeout(() => setContentVisible(true), 100);
    return () => clearTimeout(t);
  }, []);

  // Line grow
  useEffect(() => {
    const t = setTimeout(() => setLineHeight(48), 400);
    return () => clearTimeout(t);
  }, []);

  // Smooth progress animation — goes to 85% over ~2.5s, then waits for data
  useEffect(() => {
    let cancelled = false;
    let current = 0;
    const target = 85;
    const duration = 2500;
    const start = performance.now();

    function tick() {
      if (cancelled) return;
      const elapsed = performance.now() - start;
      const t = Math.min(elapsed / duration, 1);
      // ease out cubic
      const eased = 1 - Math.pow(1 - t, 3);
      current = eased * target;
      setProgress(current);

      if (t < 1) {
        requestAnimationFrame(tick);
      } else {
        setMinTimerDone(true);
      }
    }

    requestAnimationFrame(tick);
    return () => { cancelled = true; };
  }, []);

  // When both data and min timer are done, go to 100% and exit
  useEffect(() => {
    if (!dataReady || !minTimerDone || exitingRef.current) return;
    exitingRef.current = true;

    // Animate to 100%
    setProgress(100);

    // Wait a beat, then fade out content and navigate
    const t = setTimeout(() => {
      const content = containerRef.current?.querySelectorAll('[data-sg-content]');
      content?.forEach((el) => {
        (el as HTMLElement).style.transition = 'opacity 0.6s ease, transform 0.6s ease';
        (el as HTMLElement).style.opacity = '0';
        (el as HTMLElement).style.transform = 'scale(1.03)';
      });
      setTimeout(() => onCompleteStable(), 650);
    }, 400);

    return () => clearTimeout(t);
  }, [dataReady, minTimerDone, onCompleteStable]);

  const cornerStyle = (pos: Record<string, number>): React.CSSProperties => ({
    position: 'absolute',
    width: 16,
    height: 16,
    ...pos,
    pointerEvents: 'none',
    zIndex: 3,
  });

  const label = getLabelForProgress(progress);

  return (
    <div
      ref={containerRef}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: '#090909',
      }}
    >
      {/* Canvas blobs */}
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          imageRendering: 'auto',
        }}
      />

      {/* Grain overlay — static, no animation for performance */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          zIndex: 1,
          opacity: 0.04,
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
        }}
      />

      {/* Vignette */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 2,
          pointerEvents: 'none',
          background: 'radial-gradient(ellipse at center, transparent 30%, rgba(0,0,0,0.65) 100%)',
        }}
      />

      {/* Corner decorations */}
      <svg style={cornerStyle({ top: 20, left: 20 })} viewBox="0 0 16 16">
        <path d="M0 16 L0 0 L16 0" fill="none" stroke="rgba(245,244,240,0.18)" strokeWidth="1" />
      </svg>
      <svg style={cornerStyle({ top: 20, right: 20 })} viewBox="0 0 16 16">
        <path d="M16 16 L16 0 L0 0" fill="none" stroke="rgba(245,244,240,0.18)" strokeWidth="1" />
      </svg>
      <svg style={cornerStyle({ bottom: 20, left: 20 })} viewBox="0 0 16 16">
        <path d="M0 0 L0 16 L16 16" fill="none" stroke="rgba(245,244,240,0.18)" strokeWidth="1" />
      </svg>
      <svg style={cornerStyle({ bottom: 20, right: 20 })} viewBox="0 0 16 16">
        <path d="M16 0 L16 16 L0 16" fill="none" stroke="rgba(245,244,240,0.18)" strokeWidth="1" />
      </svg>

      {/* Center content */}
      <div
        data-sg-content
        style={{
          position: 'relative',
          zIndex: 10,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          opacity: contentVisible ? 1 : 0,
          transform: contentVisible ? 'translateY(0)' : 'translateY(18px)',
          transition: 'opacity 0.8s ease, transform 0.8s ease',
        }}
      >
        {/* SG Monogram */}
        <span
          style={{
            fontFamily: "'Cormorant Garamond', Georgia, serif",
            fontSize: 100,
            fontWeight: 300,
            color: '#f5f4f0',
            lineHeight: 1,
            letterSpacing: '-0.02em',
          }}
        >
          SG
        </span>

        {/* Growing vertical line */}
        <div
          style={{
            width: 1,
            height: lineHeight,
            background: 'rgba(245,244,240,0.20)',
            transition: 'height 0.8s cubic-bezier(0.16, 1, 0.3, 1)',
            marginTop: 16,
            marginBottom: 16,
          }}
        />

        {/* SAINT GERMAIN text */}
        <p
          style={{
            fontFamily: "'Poppins', sans-serif",
            fontWeight: 500,
            fontSize: 10,
            letterSpacing: '0.36em',
            textTransform: 'uppercase',
            color: 'rgba(245,244,240,0.50)',
            margin: 0,
          }}
        >
          SAINT GERMAIN
        </p>

        {/* Subtitle */}
        <p
          style={{
            fontFamily: "'Poppins', sans-serif",
            fontWeight: 300,
            fontSize: 9,
            letterSpacing: '0.20em',
            color: 'rgba(245,244,240,0.22)',
            marginTop: 8,
          }}
        >
          Portal Interno &middot; N-HUB &middot; Grupo Next &middot; 2026
        </p>
      </div>

      {/* Progress bar at bottom */}
      <div
        data-sg-content
        style={{
          position: 'absolute',
          bottom: 40,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 10,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
          opacity: contentVisible ? 1 : 0,
          transition: 'opacity 0.8s ease 0.3s',
        }}
      >
        {/* Track */}
        <div
          style={{
            width: 120,
            height: 1,
            background: 'rgba(245,244,240,0.08)',
            borderRadius: 1,
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${progress}%`,
              height: '100%',
              background: 'rgba(245,244,240,0.35)',
              transition: 'width 0.4s ease-out',
            }}
          />
        </div>

        {/* Label */}
        <p
          style={{
            fontFamily: "'Poppins', sans-serif",
            fontSize: 8,
            fontWeight: 400,
            letterSpacing: '0.18em',
            textTransform: 'uppercase',
            color: 'rgba(245,244,240,0.28)',
            margin: 0,
          }}
        >
          {label}
        </p>
      </div>
    </div>
  );
}
