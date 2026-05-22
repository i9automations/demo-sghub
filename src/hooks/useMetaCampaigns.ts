import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import type { MetaCampaign, MetaAdset, MetaAd, MetaAdAccount, MetaCreative } from "@/lib/sg-types";

const PAGE_SIZE = 1000;

async function fetchAllFromTable<T>(table: string, select: string, filters?: Record<string, any>): Promise<T[]> {
  const rows: T[] = [];
  let from = 0;

  while (true) {
    let query = supabaseSG.from(table).select(select).range(from, from + PAGE_SIZE - 1);

    if (filters) {
      for (const [key, value] of Object.entries(filters)) {
        query = query.eq(key, value);
      }
    }

    const { data, error } = await query;
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return rows;
}

export function useMetaAdAccounts() {
  return useQuery<MetaAdAccount[]>({
    queryKey: ["sg-meta-ad-accounts"],
    queryFn: () =>
      fetchAllFromTable<MetaAdAccount>(
        "meta_ad_accounts",
        "id, name, account_status, currency, timezone_name, is_active"
      ),
    staleTime: 30 * 60 * 1000,
  });
}

export function useMetaCampaigns(accountId?: string) {
  return useQuery<MetaCampaign[]>({
    queryKey: ["sg-meta-campaigns", accountId || "all"],
    queryFn: async () => {
      const select =
        "id, account_id, name, status, effective_status, objective, daily_budget, lifetime_budget, created_time, product_category";
      if (accountId) {
        return fetchAllFromTable<MetaCampaign>("meta_campaigns", select, { account_id: accountId });
      }
      return fetchAllFromTable<MetaCampaign>("meta_campaigns", select);
    },
    staleTime: 15 * 60 * 1000,
  });
}

export function useUpdateCampaignCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      campaignId,
      category,
      accountId,
    }: {
      campaignId: string;
      category: string | null;
      /**
       * Required when the campaign may not yet exist in meta_campaigns
       * (NOT NULL column). Pass from the caller — the uncategorized banner
       * reads it from meta_daily_insights.
       */
      accountId?: string;
    }) => {
      // Upsert so categorization works even when the structural sync hasn't
      // imported the campaign yet (recently-created campaigns that appear in
      // insights before /campaigns listing catches them). When accountId is
      // omitted we assume the row already exists and fall back to update.
      if (accountId) {
        const { error } = await supabaseSG
          .from("meta_campaigns")
          .upsert(
            { id: campaignId, account_id: accountId, product_category: category },
            { onConflict: "id" },
          );
        if (error) throw error;
      } else {
        const { error } = await supabaseSG
          .from("meta_campaigns")
          .update({ product_category: category })
          .eq("id", campaignId);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-meta-campaigns"] });
      // Insights pulls meta_campaigns to resolve the campaign-level fallback,
      // so changing a campaign's category must refresh insights too.
      queryClient.invalidateQueries({ queryKey: ["sg-meta-insights"], exact: false });
    },
  });
}

export function useUpdateCreativeCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ creativeId, category }: { creativeId: string; category: string | null }) => {
      const { error } = await supabaseSG
        .from("meta_creatives")
        .update({ product_category: category })
        .eq("id", creativeId);
      if (error) throw error;
    },
    onMutate: async ({ creativeId, category }) => {
      await queryClient.cancelQueries({ queryKey: ["sg-meta-creatives"] });
      const previous = queryClient.getQueryData<MetaCreative[]>(["sg-meta-creatives"]);
      queryClient.setQueryData<MetaCreative[]>(["sg-meta-creatives"], (old) =>
        old?.map((c) => c.id === creativeId ? { ...c, product_category: category } : c) ?? []
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(["sg-meta-creatives"], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["sg-meta-creatives"] });
      queryClient.invalidateQueries({ queryKey: ["sg-meta-insights"], exact: false });
    },
  });
}

export function useMetaAdsets(campaignId?: string) {
  return useQuery<MetaAdset[]>({
    queryKey: ["sg-meta-adsets", campaignId || "all"],
    queryFn: async () => {
      const select =
        "id, campaign_id, account_id, name, status, effective_status, optimization_goal, daily_budget, lifetime_budget";
      if (campaignId) {
        return fetchAllFromTable<MetaAdset>("meta_adsets", select, { campaign_id: campaignId });
      }
      return fetchAllFromTable<MetaAdset>("meta_adsets", select);
    },
    enabled: !!campaignId,
    staleTime: 15 * 60 * 1000,
  });
}

/** Lightweight fetch of ALL ads (id, name, campaign_id, adset_id, creative_id) for categorization stats + banner */
export function useMetaAllAdsLight() {
  return useQuery<{ id: string; name: string; campaign_id: string; adset_id: string; creative_id: string | null }[]>({
    queryKey: ["sg-meta-all-ads-light"],
    queryFn: () =>
      fetchAllFromTable<{ id: string; name: string; campaign_id: string; adset_id: string; creative_id: string | null }>(
        "meta_ads",
        "id, name, campaign_id, adset_id, creative_id"
      ),
    staleTime: 15 * 60 * 1000,
  });
}

export function useMetaAds(adsetId?: string) {
  return useQuery<MetaAd[]>({
    queryKey: ["sg-meta-ads", adsetId || "all"],
    queryFn: async () => {
      const select =
        "id, adset_id, campaign_id, account_id, name, status, effective_status, creative_id";
      if (adsetId) {
        return fetchAllFromTable<MetaAd>("meta_ads", select, { adset_id: adsetId });
      }
      return fetchAllFromTable<MetaAd>("meta_ads", select);
    },
    enabled: !!adsetId,
    staleTime: 15 * 60 * 1000,
  });
}
