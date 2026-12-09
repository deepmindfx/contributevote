import { createClient } from 'jsr:@supabase/supabase-js@2';

export const FLUTTERWAVE_BASE_URL = 'https://api.flutterwave.com/v3';

export interface FlutterwaveRuntimeConfig {
  mode: 'live' | 'test';
  publicKey: string;
  secretKey: string;
  encryptionKey: string;
  webhookHash: string;
  webhookUrl: string;
  staticIpProxyUrl: string;
  staticIpProxySecret: string;
  staticIpAddress: string;
  transfersEnabled: boolean;
  source: 'database' | 'env';
}

const CACHE_TTL_MS = 15_000;
let cachedConfig: FlutterwaveRuntimeConfig | null = null;
let cachedAt = 0;

/**
 * Resolves live Flutterwave credentials & Static-IP Relay settings dynamically:
 *   1. Reads `public.platform_payment_settings` (configured in Super Admin -> Settings)
 *   2. Falls back to Supabase Edge Function environment secrets
 */
export async function getFlutterwaveConfig(options?: {
  supabaseAdmin?: any;
  forceRefresh?: boolean;
}): Promise<FlutterwaveRuntimeConfig> {
  const now = Date.now();
  if (!options?.forceRefresh && cachedConfig && now - cachedAt < CACHE_TTL_MS) {
    return cachedConfig;
  }

  const envSecretKey = Deno.env.get('FLUTTERWAVE_SECRET_KEY') || '';
  const envPublicKey = Deno.env.get('FLUTTERWAVE_PUBLIC_KEY') || '';
  const envEncryptionKey = Deno.env.get('FLUTTERWAVE_ENCRYPTION_KEY') || '';
  const envWebhookHash =
    Deno.env.get('FLW_SECRET_HASH') ||
    Deno.env.get('FLUTTERWAVE_WEBHOOK_HASH') ||
    '';
  const envProxyUrl = Deno.env.get('FLW_STATIC_IP_PROXY_URL') || '';
  const envProxySecret = Deno.env.get('FLW_STATIC_IP_PROXY_SECRET') || '';

  const defaultWebhookUrl = `${Deno.env.get('SUPABASE_URL') || 'https://sivvjwffekhfabgxhbcd.supabase.co'}/functions/v1/webhook-contribution`;

  let dbRow: any = null;
  try {
    const adminClient =
      options?.supabaseAdmin ||
      createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
      );

    const { data, error } = await adminClient
      .from('platform_payment_settings')
      .select(
        'flutterwave_mode, flutterwave_public_key, flutterwave_secret_key, flutterwave_encryption_key, flutterwave_webhook_hash, webhook_url, static_ip_proxy_url, static_ip_proxy_secret, static_ip_address, transfers_enabled'
      )
      .eq('id', 'default')
      .maybeSingle();

    if (!error && data) {
      dbRow = data;
    }
  } catch (err) {
    console.warn('Could not read platform_payment_settings, falling back to env:', err);
  }

  const secretKey = String(dbRow?.flutterwave_secret_key || '').trim() || envSecretKey;
  const publicKey = String(dbRow?.flutterwave_public_key || '').trim() || envPublicKey;
  const encryptionKey = String(dbRow?.flutterwave_encryption_key || '').trim() || envEncryptionKey;
  const webhookHash = String(dbRow?.flutterwave_webhook_hash || '').trim() || envWebhookHash;
  const webhookUrl = String(dbRow?.webhook_url || '').trim() || defaultWebhookUrl;
  const staticIpProxyUrl = (envProxyUrl || String(dbRow?.static_ip_proxy_url || '').trim()).replace(/\/+$/, '');
  const staticIpProxySecret = String(dbRow?.static_ip_proxy_secret || '').trim() || envProxySecret;
  const staticIpAddress = String(dbRow?.static_ip_address || '').trim() || '2.25.15.1';
  const transfersEnabled = dbRow?.transfers_enabled !== false;
  const mode: 'live' | 'test' = dbRow?.flutterwave_mode === 'test' ? 'test' : 'live';
  const source: 'database' | 'env' =
    String(dbRow?.flutterwave_secret_key || '').trim().length > 0 ? 'database' : 'env';

  cachedConfig = {
    mode,
    publicKey,
    secretKey,
    encryptionKey,
    webhookHash,
    webhookUrl,
    staticIpProxyUrl,
    staticIpProxySecret,
    staticIpAddress,
    transfersEnabled,
    source,
  };
  cachedAt = now;
  return cachedConfig;
}

/**
 * Calls Flutterwave v3 API, routing through the configured Static-IP VPS Relay
 * (with X-Relay-Secret authentication) whenever `staticIpProxyUrl` & `staticIpProxySecret`
 * are active so Flutterwave IP-whitelisted payouts succeed seamlessly.
 *
 * @param v3Path Path starting with `/` relative to `/v3`, e.g. `/transfers`, `/banks/NG`
 */
export async function flutterwaveFetch(
  v3Path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
  config: FlutterwaveRuntimeConfig
): Promise<{ response: Response; routedViaStaticIp: boolean }> {
  const cleanPath = v3Path.startsWith('/') ? v3Path : `/${v3Path}`;
  const useRelay = Boolean(config.staticIpProxyUrl && config.staticIpProxySecret);
  const url = useRelay
    ? `${config.staticIpProxyUrl}/v3${cleanPath}`
    : `${FLUTTERWAVE_BASE_URL}${cleanPath}`;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.secretKey}`,
    'Content-Type': 'application/json',
  };
  if (useRelay) {
    headers['X-Relay-Secret'] = config.staticIpProxySecret;
  }

  const response = await fetch(url, {
    method: init.method || 'GET',
    headers,
    redirect: 'error',
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: init.signal,
  });

  return { response, routedViaStaticIp: useRelay };
}

export interface ListFlutterwaveTransfersOptions {
  from?: string;
  to?: string;
  page?: number;
  size?: number;
  batchId?: string;
}

// The payout relay can reject transfer-list queries. Discovery is read-only and
// can use Flutterwave directly without sending any payout or relay credential.
export function listFlutterwaveTransfers(
  queryOrOptions: URLSearchParams | ListFlutterwaveTransfersOptions,
  signal: AbortSignal,
  config: FlutterwaveRuntimeConfig
) {
  let params: URLSearchParams;
  if (queryOrOptions instanceof URLSearchParams) {
    params = new URLSearchParams(queryOrOptions);
  } else {
    params = new URLSearchParams();
    if (queryOrOptions.from) params.set('from', queryOrOptions.from);
    if (queryOrOptions.to) params.set('to', queryOrOptions.to);
    if (queryOrOptions.batchId) params.set('batch_id', queryOrOptions.batchId);
    params.set('page', String(Math.max(1, Math.trunc(queryOrOptions.page ?? 1))));
    params.set('size', String(Math.max(1, Math.min(100, Math.trunc(queryOrOptions.size ?? 50)))));
  }
  return directTransferLookup(`/transfers?${params}`, signal, config);
}

export async function getFlutterwaveTransfer(id: string, config: FlutterwaveRuntimeConfig) {
  const path = "/transfers/" + encodeURIComponent(id);
  const viaRelay = Boolean(config.staticIpProxyUrl && config.staticIpProxySecret);
  const read = async (request: ReturnType<typeof flutterwaveFetch>, label: string) => {
    const remote = await request.catch(() => null);
    if (!remote?.response.ok) {
      const status = remote?.response.status ?? 0;
      await remote?.response.body?.cancel().catch(() => {});
      throw new Error(`${label}:${status}`);
    }
    const payload = await remote.response.json().catch(() => null);
    if (payload?.status !== "success") {
      throw new Error(`${label}:non_success`);
    }
    return payload;
  };
  if (!viaRelay) {
    return read(flutterwaveFetch(path, { method: "GET", signal: AbortSignal.timeout(6000) }, config), "direct").catch(
      (err) => {
        console.warn("getFlutterwaveTransfer unavailable", { id, reason: String(err?.message || err) });
        return null;
      }
    );
  }
  // Read-only lookup: race static-IP relay and direct Flutterwave API in parallel so the fastest healthy path wins (~300ms).
  try {
    return await Promise.any([
      read(flutterwaveFetch(path, { method: "GET", signal: AbortSignal.timeout(4000) }, config), "relay"),
      read(directTransferLookup(path, AbortSignal.timeout(4500), config), "direct"),
    ]);
  } catch (agg) {
    const reasons = agg instanceof AggregateError ? agg.errors.map((e) => String(e?.message || e)) : [String(agg)];
    console.warn("getFlutterwaveTransfer unavailable on both paths", { id, reasons });
    return null;
  }
}

export async function getFlutterwaveNgnBalance(config: FlutterwaveRuntimeConfig): Promise<number | null> {
  if (!config.secretKey) return null;
  const viaRelay = Boolean(config.staticIpProxyUrl && config.staticIpProxySecret);
  const read = async (request: ReturnType<typeof flutterwaveFetch>): Promise<number | null> => {
    const remote = await request.catch(() => null);
    if (!remote?.response.ok) {
      await remote?.response.body?.cancel().catch(() => {});
      return null;
    }
    const payload = await remote.response.json().catch(() => null);
    if (payload?.status !== 'success') return null;
    const raw = payload?.data?.available_balance;
    const numeric = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(numeric) ? numeric : null;
  };
  const balance = await read(
    flutterwaveFetch('/balances/NGN', { method: 'GET', signal: AbortSignal.timeout(viaRelay ? 3000 : 3500) }, config)
  );
  if (balance !== null || !viaRelay) return balance;
  return read(directTransferLookup('/balances/NGN', AbortSignal.timeout(3000), config));
}

function directTransferLookup(path: string, signal: AbortSignal, config: FlutterwaveRuntimeConfig) {
  return flutterwaveFetch(path, { method: "GET", signal }, {
    ...config, staticIpProxyUrl: "", staticIpProxySecret: "",
  });
}
