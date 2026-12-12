// 資料來源：Solana RPC、CoinGecko、GeckoTerminal、Jupiter。
// 每一個都有逾時；失敗就回 null，不讓一個來源拖垮整張卡。金鑰只在這裡用，永遠不回給前端。

export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
// SPL Token 的兩個程式：舊的 Token，跟 Token-2022（pump.fun 發的代幣都是這一個）。
// 位址是 2026-12-12 從 RPC 的回應逐字抄來的（getAccountInfo 的 owner）。
export const TOKEN_PROGRAMS = new Set(["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]);
const GEOCKO = "https://api.geckoterminal.com/api/v2";
const JUPITER = "https://lite-api.jup.ag/swap/v1";
const AGENT = "swapxray/0.1 (+https://swapxray.calpa.me)";

// ---------- 讀外部 JSON 的小工具（外面來的一律當 unknown，逐欄檢查） ----------

type Obj = { [key: string]: unknown };

const isObj = (value: unknown): value is Obj => typeof value === "object" && value !== null && !Array.isArray(value);
const at = (value: unknown, ...path: string[]): unknown => path.reduce<unknown>((cur, key) => (isObj(cur) ? cur[key] : undefined), value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const num = (value: unknown): number | null => {
	const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
	return Number.isFinite(n) ? n : null;
};

// 不跟著重新導向走：帶金鑰的標頭不該被送到別的網域，所以重新導向一律當作失敗。
async function getJson(url: string, headers: Record<string, string> = {}, ms = 6000): Promise<unknown> {
	const res = await fetch(url, { headers: { Accept: "application/json", "User-Agent": AGENT, ...headers }, redirect: "manual", signal: AbortSignal.timeout(ms) });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json();
}

async function postJson(url: string, body: unknown, ms = 6000): Promise<unknown> {
	const res = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json", "User-Agent": AGENT },
		body: JSON.stringify(body),
		redirect: "manual",
		signal: AbortSignal.timeout(ms),
	});
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json();
}

const memory = new Map<string, { at: number; value: unknown }>();
const failed = new Map<string, number>();
// 這版的型別沒有寫 caches.default，執行環境有（測試環境沒有 caches）
const edge: Cache | undefined = typeof caches === "undefined" ? undefined : (caches as unknown as { default: Cache }).default;

/**
 * 快取：同一個代幣在 ttl 秒內只打一次外部 API（免費方案是看 IP 限速的，很緊）。
 * 先問這個 Worker 的記憶體，再問 Cloudflare 邊緣的快取（別的 isolate 也看得到）。失敗記 20 秒，不要一直去撞限速。
 */
export async function cached<T>(key: string, ttl: number, load: () => Promise<T | null>): Promise<T | null> {
	const hit = memory.get(key);
	if (hit && Date.now() - hit.at < ttl * 1000) return hit.value as T; // 存進去的時候就是 T，Map 只是把它記成 unknown
	const bad = failed.get(key);
	if (bad && Date.now() - bad < 20_000) return null;
	const req = new Request(`https://cache.swapxray.internal/${encodeURIComponent(key)}`);
	const stored = await edge?.match(req).catch(() => undefined);
	if (stored) return (await stored.json()) as T; // 邊緣快取裡放的就是當初存進去的 T
	const value = await load();
	if (value === null) failed.set(key, Date.now());
	else {
		memory.set(key, { at: Date.now(), value });
		await edge?.put(req, new Response(JSON.stringify(value), { headers: { "Cache-Control": `max-age=${ttl}` } })).catch(() => undefined);
	}
	if (memory.size > 2000) memory.clear();
	if (failed.size > 2000) failed.clear();
	return value;
}

/** 失敗就回 null：呼叫端不用一個一個 try */
export async function soft<T>(load: () => Promise<T | null>): Promise<T | null> {
	try {
		return await load();
	} catch {
		return null;
	}
}

// ---------- Solana ----------

export interface MintState {
	mintRevoked: boolean | null;
	freezeRevoked: boolean | null;
	decimals: number | null;
	/** false：RPC 回了，但這個地址不是 Token 或 Token-2022 的 mint（或根本不存在）；null：RPC 沒回 */
	found: boolean | null;
}

const UNKNOWN_MINT: MintState = { mintRevoked: null, freezeRevoked: null, decimals: null, found: null };
const NOT_A_TOKEN: MintState = { mintRevoked: null, freezeRevoked: null, decimals: null, found: false };

/** 依序試每一個 RPC：公開的端點會擋某些來源（api.mainnet-beta.solana.com 從 Worker 打過去回 403），哪一個先回就用它。 */
async function anyRpc(rpcs: string[], call: (rpc: string) => Promise<unknown>): Promise<unknown> {
	for (const rpc of rpcs) {
		try {
			return await call(rpc);
		} catch {
			// 這一個不行，換下一個
		}
	}
	return null;
}

/** 打 JSON-RPC。回了錯誤（或沒有 result）就當作這個 RPC 沒回，讓 anyRpc 換下一個。 */
async function rpc(url: string, method: string, params: unknown[]): Promise<unknown> {
	const data = await postJson(url, { jsonrpc: "2.0", id: 1, method, params });
	if (!isObj(data) || at(data, "error") != null || !("result" in data)) throw new Error("rpc error");
	return data;
}

/** 權限欄位：明寫 null 是已經撤銷，是位址就還在；欄位不見了或形狀不對，就當作不知道 */
const authorityRevoked = (info: Obj, key: "mintAuthority" | "freezeAuthority"): boolean | null => {
	if (!(key in info)) return null;
	return info[key] === null ? true : str(info[key]) ? false : null;
};

/** 小位數要是 0 到 255 的整數，別的值當作沒記 */
export const decimalsOf = (value: unknown): number | null => {
	const n = num(value);
	return n !== null && Number.isInteger(n) && n >= 0 && n <= 255 ? n : null;
};

/** 自己讀 mint 帳戶：兩個權限還在不在（舊的 Token 跟 Token-2022 都讀）。 */
export async function mintState(rpcs: string[], mint: string): Promise<MintState> {
	const data = await anyRpc(rpcs, (url) => rpc(url, "getAccountInfo", [mint, { encoding: "jsonParsed" }]));
	if (data === null) return UNKNOWN_MINT;
	const value = at(data, "result", "value");
	if (value === null) return NOT_A_TOKEN; // 這個地址在鏈上沒有帳戶
	if (!TOKEN_PROGRAMS.has(str(at(value, "owner")) ?? "")) return NOT_A_TOKEN; // 有帳戶，但不是代幣
	// 回了但是讀不懂形狀：當作不知道，不當作「已經撤銷」
	const parsed = at(value, "data", "parsed");
	const info = at(parsed, "info");
	const type = str(at(parsed, "type"));
	if (type === "account") return NOT_A_TOKEN; // 這是某個人的代幣帳戶，不是 mint
	if (type !== "mint" || !isObj(info)) return UNKNOWN_MINT;
	return {
		mintRevoked: authorityRevoked(info, "mintAuthority"),
		freezeRevoked: authorityRevoked(info, "freezeAuthority"),
		decimals: decimalsOf(at(info, "decimals")),
		found: true,
	};
}

export async function latestBlockhash(rpcs: string[]): Promise<string | null> {
	const data = await anyRpc(rpcs, (rpc) => postJson(rpc, { jsonrpc: "2.0", id: 1, method: "getLatestBlockhash" }));
	return data === null ? null : str(at(data, "result", "value", "blockhash"));
}

// ---------- CoinGecko ----------

export interface CoinGecko {
	base: string;
	headers: Record<string, string>;
	plan: "analyst" | "demo" | "public";
}

/** 有 Analyst 的 key 就用 pro-api；沒有就退回免費的公開端點。 */
export function coinGecko(env: { CG_API_KEY?: string; CG_DEMO_KEY?: string }): CoinGecko {
	if (env.CG_API_KEY) return { base: "https://pro-api.coingecko.com/api/v3", headers: { "x-cg-pro-api-key": env.CG_API_KEY }, plan: "analyst" };
	if (env.CG_DEMO_KEY) return { base: "https://api.coingecko.com/api/v3", headers: { "x-cg-demo-api-key": env.CG_DEMO_KEY }, plan: "demo" };
	return { base: "https://api.coingecko.com/api/v3", headers: {}, plan: "public" };
}

export interface TokenFacts {
	name: string;
	symbol: string;
	decimals: number | null;
	imageUrl: string | null;
	priceUsd: number | null;
	liquidityUsd: number | null;
	volume24hUsd: number | null;
	gtScore: number | null;
	/** 發行權跟凍結權還在不在。只有 CoinGecko 的 info 記了這兩個欄位，別的來源回 null */
	mintRevoked: boolean | null;
	freezeRevoked: boolean | null;
}

export interface PoolFacts {
	liquidityUsd: number | null;
	volume24hUsd: number | null;
	buys24h: number | null;
	sells24h: number | null;
	createdAt: string | null;
	/** 最大那一個池報的代幣價格（美元）。info 端點不一定帶價格，所以從池子拿 */
	priceUsd: number | null;
}
/** CoinGecko 把兩個權限記成 yes 或 no；別的值當作沒記 */
const revoked = (value: unknown): boolean | null => (value === "no" ? true : value === "yes" ? false : null);

export async function coinGeckoInfo(cg: CoinGecko, mint: string): Promise<TokenFacts | null> {
	const a = at(await getJson(`${cg.base}/onchain/networks/solana/tokens/${mint}/info`, cg.headers), "data", "attributes");
	if (!isObj(a)) return null;
	return {
		name: str(at(a, "name")) ?? "", symbol: str(at(a, "symbol")) ?? "", decimals: num(at(a, "decimals")), imageUrl: str(at(a, "image_url")),
		priceUsd: num(at(a, "price_usd")), liquidityUsd: num(at(a, "total_reserve_in_usd")), volume24hUsd: num(at(a, "total_volume_usd", "h24")), gtScore: num(at(a, "gt_score")),
		mintRevoked: revoked(at(a, "mint_authority")), freezeRevoked: revoked(at(a, "freeze_authority")),
	};
}
/** 最大的那一個池。這個代幣可能是池子的 base，也可能是 quote，價格要取對邊那一個。 */
export async function coinGeckoPools(cg: CoinGecko, mint: string): Promise<PoolFacts | null> {
	const id = `solana_${mint}`;
	const pools = list(at(await getJson(`${cg.base}/onchain/networks/solana/tokens/${mint}/pools`, cg.headers), "data"))
		.map((item) => ({
			attributes: at(item, "attributes"),
			base: str(at(item, "relationships", "base_token", "data", "id")),
			quote: str(at(item, "relationships", "quote_token", "data", "id")),
		}))
		.filter((pool) => isObj(pool.attributes) && (pool.base === id || pool.quote === id));
	if (!pools.length) return null;
	const best = pools.reduce((a, b) => ((num(at(b.attributes, "reserve_in_usd")) ?? 0) > (num(at(a.attributes, "reserve_in_usd")) ?? 0) ? b : a));
	return {
		liquidityUsd: num(at(best.attributes, "reserve_in_usd")), volume24hUsd: num(at(best.attributes, "volume_usd", "h24")),
		buys24h: num(at(best.attributes, "transactions", "h24", "buys")), sells24h: num(at(best.attributes, "transactions", "h24", "sells")), createdAt: str(at(best.attributes, "pool_created_at")),
		priceUsd: num(at(best.attributes, best.base === id ? "base_token_price_usd" : "quote_token_price_usd")),
	};
}

/** 前十名持有人的占比（Analyst 才有）。任何一筆的占比讀不到就不算，不把缺的當成 0。 */
export async function coinGeckoTopHolders(cg: CoinGecko, mint: string): Promise<number | null> {
	if (cg.plan !== "analyst") return null;
	// 回的是 data.attributes.holders，照排名排好；holders=10 所以最多十個
	const holders = list(at(await getJson(`${cg.base}/onchain/networks/solana/tokens/${mint}/top_holders?holders=10`, cg.headers), "data", "attributes", "holders"));
	if (!holders.length) return null;
	const shares = holders.slice(0, 10).map((item) => num(at(item, "percentage")));
	if (shares.some((share) => share === null || share < 0)) return null;
	return shares.reduce<number>((sum, share) => sum + (share ?? 0), 0);
}

// ---------- GeckoTerminal（免費、不用 key；CoinGecko 沒回的時候用） ----------

export interface GeckoFacts extends TokenFacts {
	buys24h: number | null;
	sells24h: number | null;
	poolCreatedAt: string | null;
}

export async function geckoTerminal(mint: string): Promise<GeckoFacts | null> {
	const a = at(await getJson(`${GEOCKO}/networks/solana/tokens/${mint}`), "data", "attributes");
	if (!isObj(a)) return null;
	const info = await soft(() => getJson(`${GEOCKO}/networks/solana/tokens/${mint}/info`));
	const pools = await soft(() => getJson(`${GEOCKO}/networks/solana/tokens/${mint}/pools`));
	const poolList = list(at(pools, "data"))
		.map((item) => at(item, "attributes"))
		.filter(isObj);
	const created = poolList
		.map((pool) => str(at(pool, "pool_created_at")))
		.filter((item): item is string => item !== null)
		.sort();
	// 買賣筆數只有池子才有：把每一個池加起來
	const add = (left: number | null, right: number | null): number | null => (left === null ? right : right === null ? left : left + right);
	const buys = poolList.reduce<number | null>((sum, pool) => add(sum, num(at(pool, "transactions", "h24", "buys"))), null);
	const sells = poolList.reduce<number | null>((sum, pool) => add(sum, num(at(pool, "transactions", "h24", "sells"))), null);
	return {
		name: str(at(a, "name")) ?? "", symbol: str(at(a, "symbol")) ?? "", decimals: num(at(a, "decimals")), imageUrl: str(at(a, "image_url")),
		priceUsd: num(at(a, "price_usd")), liquidityUsd: num(at(a, "total_reserve_in_usd")), volume24hUsd: num(at(a, "volume_usd", "h24")),
		gtScore: num(at(info, "data", "attributes", "gt_score")),
		buys24h: buys, sells24h: sells, poolCreatedAt: created[0] ?? null,
		mintRevoked: null, freezeRevoked: null,
	};
}

// ---------- Jupiter ----------

export interface Quote {
	quotedTokens: number;
	priceImpactPct: number | null;
}

/** 用 USDC 買這個代幣 amountUsd 這麼多，Jupiter 說會拿到幾個代幣 */
export async function jupiterQuote(mint: string, amountUsd: number, decimals: number): Promise<Quote | null> {
	const url = `${JUPITER}/quote?inputMint=${USDC}&outputMint=${mint}&amount=${Math.round(amountUsd * 1e6)}&slippageBps=300&restrictIntermediateTokens=true`;
	const data = await getJson(url, {}, 8000);
	const out = num(at(data, "outAmount"));
	if (out === null || out <= 0) return null; // 零或負的數量不是報價
	const impact = num(at(data, "priceImpactPct"));
	return { quotedTokens: out / 10 ** decimals, priceImpactPct: impact === null ? null : impact * 100 };
}

// ---------- DexScreener（免費、不用 key；CoinGecko 跟 GeckoTerminal 都沒回的時候用） ----------

export interface ScreenerFacts {
	name: string;
	symbol: string;
	priceUsd: number | null;
	liquidityUsd: number | null;
	volume24hUsd: number | null;
	buys24h: number | null;
	sells24h: number | null;
	createdAt: string | null;
}

/** 把回傳的 Solana 交易對加起來。API 只回前幾個，所以流動量是下限。 */
export async function dexScreener(mint: string): Promise<ScreenerFacts | null> {
	const pairs = list(at(await getJson(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, {}, 8000), "pairs")).filter((pair) => isObj(pair) && at(pair, "chainId") === "solana");
	if (!pairs.length) return null;
	const add = (left: number | null, right: number | null): number | null => (left === null ? right : right === null ? left : left + right);
	const sum = (path: string[]): number | null => pairs.reduce<number | null>((total, pair) => add(total, num(at(pair, ...path))), null);
	// priceUsd 是 base token 的價格：這個代幣要是這個交易對的 base 才能用
	const mine = pairs.filter((pair) => at(pair, "baseToken", "address") === mint);
	const main = mine.length ? mine.reduce((a, b) => ((num(at(b, "liquidity", "usd")) ?? 0) > (num(at(a, "liquidity", "usd")) ?? 0) ? b : a)) : null;
	const created = Math.min(...pairs.map((pair) => num(at(pair, "pairCreatedAt")) ?? Number.MAX_SAFE_INTEGER));
	return {
		name: main ? str(at(main, "baseToken", "name")) ?? "" : "",
		symbol: main ? str(at(main, "baseToken", "symbol")) ?? "" : "",
		priceUsd: main ? num(at(main, "priceUsd")) : null,
		liquidityUsd: sum(["liquidity", "usd"]),
		volume24hUsd: sum(["volume", "h24"]),
		buys24h: sum(["txns", "h24", "buys"]),
		sells24h: sum(["txns", "h24", "sells"]),
		createdAt: created === Number.MAX_SAFE_INTEGER ? null : new Date(created).toISOString(),
	};
}

// ---------- 某個地址持有的代幣（連了錢包以後用） ----------

export interface OwnedToken {
	mint: string;
	amount: number;
	decimals: number;
}

export interface OwnedTokens {
	tokens: OwnedToken[];
	/** 沒讀到的程式。兩個都沒讀到就是失敗，不是空錢包 */
	missing: string[];
}

/** 舊的 Token 跟 Token-2022 的帳戶都列出來，同一個代幣加總 */
export async function tokenAccounts(rpcs: string[], owner: string): Promise<OwnedTokens> {
	const out = new Map<string, OwnedToken>();
	const missing: string[] = [];
	for (const program of TOKEN_PROGRAMS) {
		const data = await anyRpc(rpcs, (url) => rpc(url, "getTokenAccountsByOwner", [owner, { programId: program }, { encoding: "jsonParsed" }]));
		if (data === null || !Array.isArray(at(data, "result", "value"))) {
			missing.push(program);
			continue;
		}
		for (const item of list(at(data, "result", "value"))) {
			const info = at(item, "account", "data", "parsed", "info");
			const mint = str(at(info, "mint"));
			const amount = num(at(info, "tokenAmount", "uiAmount"));
			const decimals = decimalsOf(at(info, "tokenAmount", "decimals"));
			if (!mint || amount === null || decimals === null || amount <= 0) continue;
			out.set(mint, { mint, amount: (out.get(mint)?.amount ?? 0) + amount, decimals });
		}
	}
	return { tokens: [...out.values()].sort((a, b) => b.amount - a.amount), missing };
}

/** 用 GeckoTerminal 一次查最多 30 個代幣的名字；查不到就留空 */
export async function tokenNames(mints: string[]): Promise<Map<string, { name: string; symbol: string; imageUrl: string | null }>> {
	const out = new Map<string, { name: string; symbol: string; imageUrl: string | null }>();
	for (let i = 0; i < mints.length; i += 30) {
		const batch = mints.slice(i, i + 30);
		const data = await soft(() => getJson(`${GEOCKO}/networks/solana/tokens/multi/${batch.join(",")}`));
		for (const item of list(at(data, "data"))) {
			const id = str(at(item, "id"))?.replace(/^solana_/, "") ?? "";
			if (!id) continue;
			out.set(id, { name: str(at(item, "attributes", "name")) ?? "", symbol: str(at(item, "attributes", "symbol")) ?? "", imageUrl: str(at(item, "attributes", "image_url")) });
		}
	}
	return out;
}
