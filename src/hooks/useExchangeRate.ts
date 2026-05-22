import { useQuery } from "@tanstack/react-query";

interface ExchangeRateData {
  rate: number;
  timestamp: string;
}

async function fetchUsdBrl(): Promise<ExchangeRateData> {
  const res = await fetch("https://economia.awesomeapi.com.br/json/last/USD-BRL");
  const data = await res.json();
  const usd = data.USDBRL;
  return {
    rate: parseFloat(usd.bid),
    timestamp: usd.create_date,
  };
}

/**
 * Fetches the current USD/BRL exchange rate.
 * Refreshes every 30 minutes, cached across components.
 */
export function useExchangeRate() {
  return useQuery<ExchangeRateData>({
    queryKey: ["exchange-rate-usd-brl"],
    queryFn: fetchUsdBrl,
    staleTime: 30 * 60 * 1000,
    retry: 2,
  });
}
