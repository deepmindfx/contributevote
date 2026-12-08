import { useEffect, useState } from "react";
import { useSupabaseUser } from "@/contexts/SupabaseUserContext";
import { readFileAsDataUrl } from "@/lib/imageCompression";
import { downloadGroupCover, PROTECTED_GROUP_COVER_PREFIX } from "@/services/supabase/groupImageService";

const MAX_CACHE_ENTRIES = 60;
const coverDataUrlCache = new Map<string, string>();
const inFlightDownloads = new Map<string, Promise<string | undefined>>();

function cacheKey(userId: string | undefined, reference: string) {
  return `${userId ?? "guest"}:${reference}`;
}

function setCachedCover(key: string, dataUrl: string) {
  if (coverDataUrlCache.has(key)) {
    coverDataUrlCache.delete(key);
  }
  coverDataUrlCache.set(key, dataUrl);
  if (coverDataUrlCache.size > MAX_CACHE_ENTRIES) {
    const oldest = coverDataUrlCache.keys().next().value;
    if (oldest) coverDataUrlCache.delete(oldest);
  }
}

/**
 * Pre-populates the in-memory cover cache right after upload so newly created or updated
 * group cover images render instantaneously without waiting for a storage round-trip.
 */
export function primeGroupCoverCache(
  userId: string | undefined,
  reference: string | null | undefined,
  dataUrl: string | null | undefined
) {
  if (!reference || !dataUrl || !reference.startsWith(PROTECTED_GROUP_COVER_PREFIX)) return;
  setCachedCover(cacheKey(userId, reference), dataUrl);
}

async function resolveProtectedCover(key: string, reference: string): Promise<string | undefined> {
  const cached = coverDataUrlCache.get(key);
  if (cached) return cached;

  const pending = inFlightDownloads.get(key);
  if (pending) return pending;

  const task = downloadGroupCover(reference)
    .then(async ({ data, error }) => {
      if (error || !data) return undefined;
      // Use a data: URL instead of a blob: object URL so covers render cleanly under strict
      // CSP image policies and never suffer from URL.revokeObjectURL race conditions.
      const dataUrl = await readFileAsDataUrl(data);
      setCachedCover(key, dataUrl);
      return dataUrl;
    })
    .catch(() => undefined)
    .finally(() => {
      inFlightDownloads.delete(key);
    });

  inFlightDownloads.set(key, task);
  return task;
}

export function useGroupCoverUrl(reference?: string | null) {
  const { user } = useSupabaseUser();
  const protectedCover = Boolean(reference?.startsWith(PROTECTED_GROUP_COVER_PREFIX));
  const key = protectedCover && reference ? cacheKey(user?.id, reference) : null;
  const cachedUrl = key ? coverDataUrlCache.get(key) : undefined;
  const [cover, setCover] = useState<{ key: string; url: string } | undefined>(() =>
    key && cachedUrl ? { key, url: cachedUrl } : undefined
  );

  useEffect(() => {
    if (!key || !reference) return;
    const existing = coverDataUrlCache.get(key);
    if (existing) {
      setCover((prev) => (prev?.key === key && prev.url === existing ? prev : { key, url: existing }));
      return;
    }

    let mounted = true;
    void resolveProtectedCover(key, reference).then((dataUrl) => {
      if (!mounted || !dataUrl) return;
      setCover({ key, url: dataUrl });
    });

    return () => {
      mounted = false;
    };
  }, [reference, key]);

  if (protectedCover) {
    if (cachedUrl) return cachedUrl;
    return cover?.key === key ? cover.url : undefined;
  }
  return reference ?? undefined;
}
