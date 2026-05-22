import { Suspense } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { AnimatePresence, motion, MotionConfig } from "framer-motion";
import SGSidebar from "./SGSidebar";
import SGMobileNav from "./SGMobileNav";
import SGChatPanel from "./SGChatPanel";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import MobileBlocker from "./MobileBlocker";
import { useIsMobile } from "@/hooks/use-mobile";
import { isMobileBlocked, blockedScreenLabel } from "@/lib/mobile-blocked-routes";

const RouteFallback = () => (
  <div className="flex-1 flex items-center justify-center text-sg-text-tertiary text-sm">
    Carregando...
  </div>
);

export default function SGLayout() {
  useRealtimeSync();
  const location = useLocation();
  const isMobile = useIsMobile();
  const blocked = isMobile && isMobileBlocked(location.pathname);
  const blockedLabel = blocked
    ? blockedScreenLabel(`${location.pathname}${location.search}`)
    : "";

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex h-screen w-full overflow-hidden" style={{ maxWidth: "100vw" }}>
        {/* Sidebar — hidden on mobile, visible on lg+ */}
        <div className="hidden lg:block shrink-0">
          <SGSidebar />
        </div>

        <main className="flex-1 min-w-0 overflow-x-hidden overflow-y-auto sg-scroll sg-bg relative flex flex-col pb-16 lg:pb-0">
          {/* Brand watermark — faint logo behind glass surfaces */}
          <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
            <img
              src="/brand/logo-mark-gray.png"
              alt=""
              className="sg-brand-watermark absolute"
              style={{
                width: 720,
                right: -120,
                bottom: -160,
                opacity: 0.05,
              }}
            />
            <div
              className="absolute"
              style={{
                width: 760,
                height: 760,
                top: -160,
                left: -200,
                background: "radial-gradient(circle, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0) 70%)",
              }}
            />
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={location.pathname}
              className="flex-1 flex flex-col min-h-0 min-w-0"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12, ease: [0.25, 0.1, 0.25, 1] }}
            >
              <Suspense fallback={<RouteFallback />}>
                {blocked ? <MobileBlocker label={blockedLabel} /> : <Outlet />}
              </Suspense>
            </motion.div>
          </AnimatePresence>
        </main>

        {/* Mobile bottom navigation */}
        <SGMobileNav />

        {/* AI Chat Panel — floating button + drawer */}
        <SGChatPanel />
      </div>
    </MotionConfig>
  );
}
