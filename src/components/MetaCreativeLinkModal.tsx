import { useState } from "react";
import { X, Plus, Trash2, Image, Video } from "lucide-react";
import { toast } from "sonner";
import { useLinkCreativeSku, useUnlinkCreativeSku } from "@/hooks/useMetaCreatives";
import type { MetaCreative } from "@/lib/sg-types";

const META_BLUE = "#0081FB";

interface Props {
  creative: MetaCreative;
  existingLinks: { sku: string; weight: number }[];
  onClose: () => void;
}

export default function MetaCreativeLinkModal({ creative, existingLinks, onClose }: Props) {
  const [newSku, setNewSku] = useState("");
  const [newWeight, setNewWeight] = useState("1");
  const linkMutation = useLinkCreativeSku();
  const unlinkMutation = useUnlinkCreativeSku();

  const handleAdd = async () => {
    const sku = newSku.trim();
    if (!sku) return;

    try {
      await linkMutation.mutateAsync({
        creative_id: creative.id,
        sku,
        weight: parseFloat(newWeight) || 1.0,
      });
      setNewSku("");
      setNewWeight("1");
      toast.success(`SKU ${sku} vinculado ao criativo`);
    } catch (e: any) {
      toast.error("Erro ao vincular: " + (e.message || e));
    }
  };

  const handleRemove = async (sku: string) => {
    try {
      await unlinkMutation.mutateAsync({ creative_id: creative.id, sku });
      toast.success(`SKU ${sku} desvinculado`);
    } catch (e: any) {
      toast.error("Erro ao desvincular: " + (e.message || e));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div
        className="bg-sg-surface border border-sg-border rounded-2xl w-full max-w-lg mx-4 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-sg-border">
          <h3 className="text-sg-sm font-semibold text-sg-text-primary">Vincular SKUs ao Criativo</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-white/5 transition-colors">
            <X className="w-4 h-4 text-sg-text-tertiary" />
          </button>
        </div>

        {/* Creative preview */}
        <div className="px-6 py-4 border-b border-sg-border/50">
          <div className="flex items-start gap-3">
            {creative.thumbnail_url || creative.image_url ? (
              <img
                src={creative.thumbnail_url || creative.image_url || ""}
                alt=""
                className="w-20 h-20 rounded-lg object-cover shrink-0"
              />
            ) : (
              <div className="w-20 h-20 rounded-lg bg-white/5 flex items-center justify-center shrink-0">
                {creative.video_url ? (
                  <Video className="w-8 h-8 text-sg-text-tertiary" />
                ) : (
                  <Image className="w-8 h-8 text-sg-text-tertiary" />
                )}
              </div>
            )}
            <div className="min-w-0">
              {creative.title && (
                <p className="text-sg-xs font-medium text-sg-text-primary truncate">{creative.title}</p>
              )}
              {creative.body && (
                <p className="text-sg-xs text-sg-text-secondary mt-0.5 line-clamp-2">{creative.body}</p>
              )}
              {creative.link_url && (
                <p className="text-sg-xs text-sg-text-tertiary mt-1 truncate">{creative.link_url}</p>
              )}
              <p className="text-sg-xs text-sg-text-tertiary mt-1">ID: {creative.id}</p>
            </div>
          </div>
        </div>

        {/* Existing links */}
        <div className="px-6 py-4">
          <p className="text-sg-xs font-medium text-sg-text-secondary mb-3">SKUs vinculados</p>

          {existingLinks.length === 0 ? (
            <p className="text-sg-xs text-sg-text-tertiary mb-4">Nenhum SKU vinculado ainda.</p>
          ) : (
            <div className="space-y-2 mb-4">
              {existingLinks.map((link) => (
                <div key={link.sku} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-white/5">
                  <span className="text-sg-xs text-sg-text-primary font-medium flex-1">{link.sku}</span>
                  <span className="text-sg-xs text-sg-text-tertiary">peso: {link.weight}</span>
                  <button
                    onClick={() => handleRemove(link.sku)}
                    disabled={unlinkMutation.isPending}
                    className="p-1 rounded hover:bg-white/10 transition-colors text-sg-text-tertiary hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Add new SKU */}
          <div className="flex gap-2">
            <input
              type="text"
              value={newSku}
              onChange={(e) => setNewSku(e.target.value)}
              placeholder="SKU do produto"
              className="flex-1 px-3 py-2 rounded-lg bg-white/5 border border-sg-border text-sg-xs text-sg-text-primary placeholder:text-sg-text-tertiary focus:outline-none focus:border-white/20"
              onKeyDown={(e) => e.key === "Enter" && handleAdd()}
            />
            <input
              type="number"
              value={newWeight}
              onChange={(e) => setNewWeight(e.target.value)}
              placeholder="Peso"
              min="0.1"
              step="0.1"
              className="w-16 px-2 py-2 rounded-lg bg-white/5 border border-sg-border text-sg-xs text-sg-text-primary text-center focus:outline-none focus:border-white/20"
            />
            <button
              onClick={handleAdd}
              disabled={!newSku.trim() || linkMutation.isPending}
              className="px-3 py-2 rounded-lg text-sg-xs font-medium transition-colors disabled:opacity-40"
              style={{ backgroundColor: `${META_BLUE}20`, color: META_BLUE }}
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
          <p className="text-sg-xs text-sg-text-tertiary mt-2">
            O peso distribui o investimento proporcionalmente entre os SKUs do mesmo criativo.
          </p>
        </div>
      </div>
    </div>
  );
}
