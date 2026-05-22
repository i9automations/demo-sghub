import { useQuery } from "@tanstack/react-query";
import { supabaseSG } from "@/lib/supabase";
import type { DateRange } from "@/lib/sg-types";

interface NSCustomerMetrics {
  newCustomers: number;
  returningCustomers: number;
  totalUniqueCustomers: number;
  repurchaseRate: number;
}

interface QueryOptions {
  enabled?: boolean;
}

export function useNSCustomerMetrics(range: DateRange, storeId: string | null = "1116055", options: QueryOptions = {}) {
  const endTime = range.endTime ?? "23:59:59";
  return useQuery<NSCustomerMetrics>({
    queryKey: ["sg-ns-customer-metrics", range.startDate, range.endDate, range.endTime ?? "", storeId ?? "all"],
    queryFn: async () => {
      const { data, error } = await supabaseSG.rpc("get_ns_customer_metrics", {
        p_start: `${range.startDate}T00:00:00-03:00`,
        p_end: `${range.endDate}T${endTime}-03:00`,
        p_store_id: storeId,
      });
      if (error) throw error;
      return (data ?? {
        newCustomers: 0,
        returningCustomers: 0,
        totalUniqueCustomers: 0,
        repurchaseRate: 0,
      }) as NSCustomerMetrics;
    },
    enabled: options.enabled ?? true,
    staleTime: 30 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
  });
}
