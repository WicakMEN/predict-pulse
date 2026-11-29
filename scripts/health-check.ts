/**
 * health-check.ts – hits the oracle-resolver API endpoints and prints a summary table.
 *
 * Usage: npm run health-check
 */
const BASE_URL = (
  process.env.RESOLVER_URL ?? `http://localhost:${process.env.PORT ?? "8787"}`
)
  .trim()
  .replace(/\/+$/, "");

interface HealthResult {
  ok: boolean;
  cluster?: string;
  rpcUrl?: string;
  resolverPubkey?: string;
  balances?: { sol: number; collateral: number } | null;
  keeperEnabled?: boolean;
  pythHermesConfigured?: boolean;
  resolutionCount?: number;
}

interface Row {
  endpoint: string;
  status: number | string;
  ok: string;
  summary: string;
}

async function fetchJson<T>(url: string): Promise<{ status: number; body: T | null }> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const body = await res.json().catch(() => null) as T | null;
    return { status: res.status, body };
  } catch {
    return { status: 0, body: null };
  }
}

function pad(str: string, width: number): string {
  return str.length >= width ? str : str + " ".repeat(width - str.length);
}

async function main(): Promise<void> {
  console.log(`\n=== PredictPulse Oracle Resolver Health Check ===`);
  console.log(`Target: ${BASE_URL}\n`);

  const rows: Row[] = [];

  // /health
  {
    const { status, body } = await fetchJson<HealthResult>(`${BASE_URL}/health`);
    const ok = status === 200 && body?.ok === true;
    let summary = status === 0 ? "Connection refused" : "";
    if (body) {
      summary = [
        `cluster=${body.cluster ?? "?"}`,
        `resolver=${body.resolverPubkey?.slice(0, 8) ?? "?"}...`,
        `sol=${body.balances?.sol?.toFixed(3) ?? "?"}`,
        `mUSDC=${body.balances?.collateral?.toFixed(1) ?? "?"}`,
        `keeper=${body.keeperEnabled ? "on" : "off"}`,
        `resolutions=${body.resolutionCount ?? 0}`,
      ].join("  ");
    }
    rows.push({ endpoint: "/health", status, ok: ok ? "✅" : "❌", summary });
  }

  // /api/prices
  {
    const { status, body } = await fetchJson<{ ok: boolean; prices: Record<string, unknown> }>(`${BASE_URL}/api/prices`);
    const ok = status === 200 && body?.ok === true;
    const count = body?.prices ? Object.keys(body.prices).length : 0;
    rows.push({
      endpoint: "/api/prices",
      status,
      ok: ok ? "✅" : "❌",
      summary: ok ? `${count} assets` : "failed",
    });
  }

  // /api/markets?includeOracle=true
  {
    const { status, body } = await fetchJson<{ ok: boolean; markets: unknown[] }>(`${BASE_URL}/api/markets?includeOracle=true`);
    const ok = status === 200 && body?.ok === true;
    const count = Array.isArray(body?.markets) ? body.markets.length : 0;
    rows.push({
      endpoint: "/api/markets?includeOracle=true",
      status,
      ok: ok ? "✅" : "❌",
      summary: ok ? `${count} markets` : "failed",
    });
  }

  // /api/vaults
  {
    const { status, body } = await fetchJson<{ ok: boolean; vaults: unknown[] }>(`${BASE_URL}/api/vaults`);
    const ok = status === 200 && body?.ok === true;
    const count = Array.isArray(body?.vaults) ? body.vaults.length : 0;
    rows.push({
      endpoint: "/api/vaults",
      status,
      ok: ok ? "✅" : "❌",
      summary: ok ? `${count} vaults` : "failed",
    });
  }

  // Print table
  const colWidths = [38, 7, 5, 60];
  const headers = ["Endpoint", "Status", "OK", "Summary"];
  const separator = colWidths.map((w) => "-".repeat(w)).join("-+-");

  console.log(headers.map((h, i) => pad(h, colWidths[i])).join(" | "));
  console.log(separator);
  for (const row of rows) {
    const cols = [row.endpoint, String(row.status || "ERR"), row.ok, row.summary];
    console.log(cols.map((c, i) => pad(c, colWidths[i])).join(" | "));
  }

  const allOk = rows.every((r) => r.ok === "✅");
  console.log(`\n${allOk ? "✅ All endpoints healthy." : "❌ Some endpoints are not healthy — is the resolver running?"}`);
  if (!allOk) {
    console.log(`  Start it with: npm run dev:resolver`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("health-check failed:", err);
  process.exit(1);
});
