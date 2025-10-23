type DepositEntry = {
  wallet: string;
  signature: string;
  amount: number;
  decimals: number;
  tokenType: string;
  mint?: string | null;
  recordedAt: string;
};

type LeaderboardEntry = {
  wallet: string;
  score: number;
  updatedAt: string;
  tokenType: string;
  mint?: string | null;
  amount: number;
};

type PoolTotal = {
  tokenKey: string;
  tokenType: string;
  mint?: string | null;
  amount: number;
};

const MIN_STAKE = 100;
const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const ASSOCIATED_TOKEN_PROGRAM_ID = "ATokenGPvR93d9h9sWo4rShpzb7Rk59DyXj3gTZRkz";
const DEFAULT_POOL_AUTHORITY = "7yYUvPmpFunP00lAddr35555555555555555555555";

const state: {
  deposits: Map<string, Map<string, DepositEntry>>;
  leaderboard: Map<string, Map<string, LeaderboardEntry>>;
} = {
  deposits: new Map(),
  leaderboard: new Map(),
};

export default {
  async fetch(request: Request, env: any) {
    const url = new URL(request.url);
    const day = normalizeDay(url.searchParams.get("day") || "");
    const poolAuthority = (env && env.GAME_POOL_AUTHORITY) || DEFAULT_POOL_AUTHORITY;

    if (url.pathname === "/markets") {
      const token = url.searchParams.get("token") || "";
      const markets = getDummyMarkets(token);
      return jsonResponse({ markets });
    }

    if (url.pathname === "/bet" && request.method === "POST") {
      const body = await request.json();
      const memo = `PREDICT|${body.marketId}|${body.side}|${body.amount}`;
      return jsonResponse({ memo });
    }

    if (url.pathname === "/webhook" && request.method === "POST") {
      const payload = await request.json();
      const received = payload.proposals ? payload.proposals.length : 0;
      return jsonResponse({ ok: true, received });
    }

    if (url.pathname === "/game/config") {
      return jsonResponse({
        minStake: MIN_STAKE,
        poolAuthority,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        cluster: "mainnet-beta",
      });
    }

    if (url.pathname === "/game/deposit" && request.method === "POST") {
      const body = await request.json();
      const wallet = sanitizeKey(body.wallet);
      const signature = typeof body.signature === "string" ? body.signature : "";
      const amount = parseFloat(body.amount);
      const decimals = Number.isFinite(Number(body.decimals)) ? Number(body.decimals) : 0;
      const tokenType = sanitizeTokenType(body.tokenType);
      const mint = body.mintAddress ? sanitizeKey(body.mintAddress) : null;
      const targetDay = normalizeDay(body.day);

      if (!wallet) {
        return jsonResponse({ error: "wallet is required" }, 400);
      }
      if (!signature) {
        return jsonResponse({ error: "signature is required" }, 400);
      }
      if (!Number.isFinite(amount) || amount < MIN_STAKE) {
        return jsonResponse({ error: `amount must be at least ${MIN_STAKE}` }, 400);
      }
      if (!tokenType) {
        return jsonResponse({ error: "tokenType is required" }, 400);
      }
      if (tokenType !== "SOL" && !mint) {
        return jsonResponse({ error: "mintAddress is required for SPL tokens" }, 400);
      }

      const deposits = ensureDailyMap(state.deposits, targetDay);
      const deposit: DepositEntry = {
        wallet,
        signature,
        amount,
        decimals,
        tokenType,
        mint,
        recordedAt: new Date().toISOString(),
      };
      deposits.set(wallet, deposit);
      cleanupOldDays(targetDay);

      return jsonResponse({
        ok: true,
        day: targetDay,
        deposit,
        poolTotals: computePoolTotals(deposits),
      });
    }

    if (url.pathname === "/game/submit-score" && request.method === "POST") {
      const body = await request.json();
      const wallet = sanitizeKey(body.wallet);
      const score = Number(body.score);
      const signature = typeof body.signature === "string" ? body.signature : "";
      const targetDay = normalizeDay(body.day);

      if (!wallet) {
        return jsonResponse({ error: "wallet is required" }, 400);
      }
      if (!Number.isFinite(score) || score <= 0) {
        return jsonResponse({ error: "score must be positive" }, 400);
      }

      const deposits = ensureDailyMap(state.deposits, targetDay);
      const deposit = deposits.get(wallet);
      if (!deposit) {
        return jsonResponse({ error: "stake required" }, 403);
      }

      const leaderboard = ensureDailyMap(state.leaderboard, targetDay);
      const existing = leaderboard.get(wallet);
      if (!existing || score > existing.score) {
        leaderboard.set(wallet, {
          wallet,
          score,
          updatedAt: new Date().toISOString(),
          tokenType: deposit.tokenType,
          mint: deposit.mint || null,
          amount: deposit.amount,
        });
      }
      cleanupOldDays(targetDay);

      return jsonResponse({
        ok: true,
        day: targetDay,
        leaderboard: buildLeaderboardResponse(leaderboard),
        poolTotals: computePoolTotals(deposits),
        resolvesAt: resolveIsoForDay(targetDay),
      });
    }

    if (url.pathname === "/game/leaderboard") {
      const deposits = ensureDailyMap(state.deposits, day);
      const leaderboard = ensureDailyMap(state.leaderboard, day);
      return jsonResponse({
        day,
        leaderboard: buildLeaderboardResponse(leaderboard),
        poolTotals: computePoolTotals(deposits),
        minStake: MIN_STAKE,
        resolvesAt: resolveIsoForDay(day),
      });
    }

    if (url.pathname === "/game/status") {
      const wallet = sanitizeKey(url.searchParams.get("wallet") || "");
      const deposits = ensureDailyMap(state.deposits, day);
      const leaderboard = ensureDailyMap(state.leaderboard, day);
      return jsonResponse({
        day,
        deposit: wallet ? deposits.get(wallet) || null : null,
        score: wallet ? leaderboard.get(wallet) || null : null,
        poolTotals: computePoolTotals(deposits),
        minStake: MIN_STAKE,
        resolvesAt: resolveIsoForDay(day),
      });
    }

    return new Response("Not Found", { status: 404 });
  },
};

function getDummyMarkets(token: string) {
  const t = token.toUpperCase() || "TOKEN";
  return [
    {
      id: `mk_${t}_bond`,
      title: `Will $${t} bond on Pump.fun by Dec 31, 2025?`,
      yes_prob: 0.5,
      no_prob: 0.5,
      volume_sol: 0,
      deadline_utc: "2025-12-31T23:59:59Z",
      traders_count: 0,
    },
    {
      id: `mk_${t}_mc`,
      title: `$${t} market cap at Dec 31, 2025`,
      yes_prob: 0.5,
      no_prob: 0.5,
      volume_sol: 0,
      deadline_utc: "2025-12-31T23:59:59Z",
      traders_count: 0,
    },
  ];
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

function normalizeDay(value: string | null | undefined) {
  if (!value) {
    return currentUtcDay();
  }
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(value);
  if (!match) {
    return currentUtcDay();
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function currentUtcDay() {
  return new Date().toISOString().slice(0, 10);
}

function sanitizeKey(value: string | null | undefined) {
  if (!value) return "";
  const trimmed = value.trim();
  if (trimmed.length < 32 || trimmed.length > 44) {
    return "";
  }
  return trimmed;
}

function sanitizeTokenType(value: string | null | undefined) {
  if (!value) return "";
  return value.replace(/[^A-Za-z0-9_\-]/g, "").toUpperCase();
}

function ensureDailyMap<T>(map: Map<string, Map<string, T>>, day: string) {
  if (!map.has(day)) {
    map.set(day, new Map());
  }
  return map.get(day)!;
}

function buildLeaderboardResponse(map: Map<string, LeaderboardEntry>) {
  const entries = Array.from(map.values());
  entries.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.updatedAt.localeCompare(b.updatedAt);
  });
  return entries.map((entry, index) => ({
    rank: index + 1,
    wallet: entry.wallet,
    score: entry.score,
    updatedAt: entry.updatedAt,
    tokenType: entry.tokenType,
    mint: entry.mint || null,
    amount: entry.amount,
  }));
}

function computePoolTotals(deposits: Map<string, DepositEntry>): PoolTotal[] {
  const totals = new Map<string, PoolTotal>();
  for (const deposit of deposits.values()) {
    const tokenKey = deposit.tokenType === "SOL" ? "SOL" : deposit.mint || deposit.tokenType;
    const existing = totals.get(tokenKey) || {
      tokenKey,
      tokenType: deposit.tokenType,
      mint: deposit.mint || null,
      amount: 0,
    };
    existing.amount += deposit.amount;
    totals.set(tokenKey, existing);
  }
  return Array.from(totals.values()).sort((a, b) => b.amount - a.amount);
}

function cleanupOldDays(currentDay: string) {
  const keep = new Set([currentDay]);
  const currentDate = new Date(`${currentDay}T00:00:00Z`).getTime();
  for (const [day, collection] of state.deposits.entries()) {
    const time = new Date(`${day}T00:00:00Z`).getTime();
    if (currentDate - time > 5 * 24 * 60 * 60 * 1000) {
      state.deposits.delete(day);
    } else if (!keep.has(day)) {
      keep.add(day);
    }
  }
  for (const [day] of state.leaderboard.entries()) {
    const time = new Date(`${day}T00:00:00Z`).getTime();
    if (currentDate - time > 5 * 24 * 60 * 60 * 1000) {
      state.leaderboard.delete(day);
    }
  }
}

function resolveIsoForDay(day: string) {
  const [year, month, date] = day.split("-").map((part) => parseInt(part, 10));
  const end = new Date(Date.UTC(year, month - 1, date, 23, 59, 59, 999));
  return end.toISOString();
}
