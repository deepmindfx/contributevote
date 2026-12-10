import { useQuery } from "@tanstack/react-query";
import { SupabaseApiService } from "@/services/supabase/apiService";
import type { BankOption } from "@/services/supabase/beneficiaryService";

function extractApiLogo(entry: Record<string, unknown>): string | undefined {
  for (const key of ["logo", "logo_url", "icon", "image"] as const) {
    const value = entry[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

export function useBankDirectory(enabled = true) {
  return useQuery({
    queryKey: ["nigerian-bank-directory"],
    enabled,
    staleTime: 15 * 60_000,
    retry: false,
    queryFn: async (): Promise<BankOption[]> => {
      const result = await SupabaseApiService.getBanks();
      if (!Array.isArray(result?.data)) throw new Error("Bank directory is unavailable.");
      const banks = new Map<string, BankOption>();
      for (const rawEntry of result.data) {
        if (!rawEntry || typeof rawEntry !== "object") continue;
        const entry = rawEntry as Record<string, unknown>;
        if (
          typeof entry.name !== "string" ||
          !entry.name.trim() ||
          typeof entry.code !== "string" ||
          !/^[0-9a-z]{2,12}$/i.test(entry.code)
        ) {
          continue;
        }
        const logo = extractApiLogo(entry);
        banks.set(entry.code, {
          code: entry.code,
          name: entry.name.trim(),
          ...(logo ? { logo } : {}),
        });
      }
      if (!banks.size) throw new Error("Bank directory is unavailable.");
      return [...banks.values()];
    },
  });
}
