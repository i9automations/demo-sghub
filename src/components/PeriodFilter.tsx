import { useState } from "react";
import { createPortal } from "react-dom";
import { format, subDays } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { DayPicker, type DateRange } from "react-day-picker";
import { SG_COLORS } from "@/lib/sg-utils";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";

interface PeriodFilterProps {
  value: { startDate: string; endDate: string };
  onChange: (range: { startDate: string; endDate: string }) => void;
}

const today = () => format(new Date(), "yyyy-MM-dd");
const yesterday = () => format(subDays(new Date(), 1), "yyyy-MM-dd");

const presets = [
  { label: "Hoje",    get: () => ({ startDate: today(),                                    endDate: today()     }) },
  { label: "Ontem",   get: () => ({ startDate: yesterday(),                                endDate: yesterday() }) },
  { label: "7 dias",  get: () => ({ startDate: format(subDays(new Date(), 6),  "yyyy-MM-dd"), endDate: today() }) },
  { label: "14 dias", get: () => ({ startDate: format(subDays(new Date(), 13), "yyyy-MM-dd"), endDate: today() }) },
  { label: "30 dias", get: () => ({ startDate: format(subDays(new Date(), 29), "yyyy-MM-dd"), endDate: today() }) },
] as const;

function parseISODate(s: string): Date {
  return new Date(s + "T12:00:00");
}

export default function PeriodFilter({ value, onChange }: PeriodFilterProps) {
  const [open, setOpen]           = useState(false);
  const [showCustom, setShowCustom] = useState(false);
  const [range, setRange]         = useState<DateRange>({
    from: parseISODate(value.startDate),
    to:   parseISODate(value.endDate),
  });
  const isMobile = useIsMobile();

  const activeLabel =
    presets.find((p) => {
      const r = p.get();
      return r.startDate === value.startDate && r.endDate === value.endDate;
    })?.label ?? "Personalizado";

  const handleOpen = () => {
    setRange({ from: parseISODate(value.startDate), to: parseISODate(value.endDate) });
    setShowCustom(false);
    setOpen((v) => !v);
  };

  const handleClose = () => { setOpen(false); setShowCustom(false); };

  const handleApply = () => {
    if (range.from && range.to) {
      onChange({
        startDate: format(range.from, "yyyy-MM-dd"),
        endDate:   format(range.to,   "yyyy-MM-dd"),
      });
      handleClose();
    }
  };

  const dropdownContent = (
    <>
      {/* Backdrop */}
      <div
        className={cn(
          "fixed inset-0 z-[55]",
          isMobile && "bg-black/50"
        )}
        onClick={handleClose}
      />

      {/* Dropdown panel -- top dropdown on mobile, absolute dropdown on desktop */}
      <div
        className={cn(
          "z-[60] rounded-xl border shadow-lg overflow-hidden bg-sg-surface/95 border-white/[0.08] backdrop-blur-sm",
          isMobile
            ? "fixed top-2 left-3 right-3 max-h-[85vh] overflow-y-auto"
            : "absolute right-0 top-full mt-1"
        )}
        style={!isMobile ? { minWidth: showCustom ? 296 : 200 } : undefined}
      >

        {/* Preset list */}
        {presets.map((p) => {
          const isActive = p.label === activeLabel && !showCustom;
          return (
            <button
              key={p.label}
              onClick={() => { onChange(p.get()); handleClose(); }}
              className={cn(
                "w-full text-left px-4 py-2.5 min-h-[44px] text-sm transition-colors",
                isActive ? "bg-sg-active-bg text-sg-text-primary font-semibold" : "text-sg-text-secondary font-normal"
              )}
            >
              {p.label}
            </button>
          );
        })}

        {/* Personalizado toggle */}
        <button
          onClick={() => setShowCustom((v) => !v)}
          className={cn(
            "w-full text-left px-4 py-2.5 min-h-[44px] text-sm transition-colors",
            activeLabel === "Personalizado" || showCustom
              ? "bg-sg-active-bg text-sg-text-primary font-semibold"
              : "text-sg-text-secondary font-normal"
          )}
        >
          Personalizado
        </button>

        {/* Calendar range picker */}
        {showCustom && (
          <div className="border-t border-sg-border-subtle">
            <div className={cn("px-2.5 pt-2.5", isMobile && "flex justify-center")}>
              <DayPicker
                mode="range"
                selected={range}
                onSelect={(r) => setRange(r ?? { from: undefined, to: undefined })}
                locale={ptBR}
                disabled={{ after: new Date() }}
                showOutsideDays={false}
                classNames={{
                  months:              "flex flex-col",
                  month:               "space-y-1",
                  caption:             "flex justify-center relative items-center pb-2",
                  caption_label:       "text-xs font-semibold",
                  nav:                 "flex items-center",
                  nav_button_previous: "absolute left-0",
                  nav_button_next:     "absolute right-0",
                  nav_button:          "h-6 w-6 rounded flex items-center justify-center opacity-50 hover:opacity-100 transition-opacity",
                  table:               "w-full border-collapse",
                  head_row:            "flex",
                  head_cell:           "w-9 h-7 text-center flex items-center justify-center",
                  row:                 "flex w-full",
                  cell:                "w-9 h-8 text-center p-0 relative [&:has([aria-selected])]:bg-[rgba(96,165,250,0.12)] first:[&:has([aria-selected])]:rounded-l-md last:[&:has([aria-selected])]:rounded-r-md",
                  day:                 "h-8 w-9 flex items-center justify-center text-[11px] rounded cursor-pointer transition-colors hover:bg-white/[0.07]",
                  day_range_start:     "rounded-l-md rounded-r-none",
                  day_range_end:       "rounded-r-md rounded-l-none",
                  day_range_middle:    "rounded-none",
                  day_selected:        "",
                  day_today:           "",
                  day_outside:         "opacity-20 pointer-events-none",
                  day_disabled:        "opacity-20 cursor-not-allowed",
                  day_hidden:          "invisible",
                }}
                modifiersStyles={{
                  selected: {
                    backgroundColor: SG_COLORS.info,
                    color:           "#fff",
                    fontWeight:      600,
                  },
                  range_middle: {
                    backgroundColor: `${SG_COLORS.info}22`,
                    color:           SG_COLORS.textPrimary,
                    borderRadius:    0,
                    fontWeight:      400,
                  },
                  today: {
                    color:      SG_COLORS.info,
                    fontWeight: 700,
                  },
                }}
                styles={{
                  caption_label: { color: SG_COLORS.textPrimary, fontSize: 12 },
                  head_cell:     { color: SG_COLORS.textTertiary, fontSize: 11 },
                  nav_button:    { color: SG_COLORS.textSecondary },
                }}
                components={{
                  IconLeft:  () => <ChevronLeft  className="h-3 w-3" />,
                  IconRight: () => <ChevronRight className="h-3 w-3" />,
                }}
              />
            </div>

            {/* Range label */}
            <div className="px-3 pt-1 pb-2 text-[11px] text-center text-sg-text-tertiary">
              {range.from ? format(range.from, "dd/MM/yyyy", { locale: ptBR }) : "\u2014"}
              {" \u2192 "}
              {range.to   ? format(range.to,   "dd/MM/yyyy", { locale: ptBR }) : "..."}
            </div>

            {/* Apply button */}
            <div className="px-3 pb-3">
              <button
                onClick={handleApply}
                disabled={!range.from || !range.to}
                className="w-full py-2 min-h-[44px] rounded-lg text-xs font-semibold transition-all disabled:opacity-40 bg-sg-info text-white"
              >
                Aplicar
              </button>
            </div>
          </div>
        )}
      </div>
    </>
  );

  return (
    <div className="relative">
      {/* Trigger button */}
      <button
        onClick={handleOpen}
        className="flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors border bg-white/[0.04] border-white/[0.10] text-sg-text-secondary hover:bg-white/[0.07]"
      >
        <Calendar className="w-4 h-4 text-sg-text-tertiary" />
        {activeLabel}
        <ChevronDown className="w-3 h-3" />
      </button>

      {open && (isMobile ? createPortal(dropdownContent, document.body) : dropdownContent)}
    </div>
  );
}
