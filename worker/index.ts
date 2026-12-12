// SwapXray 的 Worker：/api/xray 給前端一張體檢卡；/api/actions/xray 是 Solana Action（Blink）。
// 金鑰只在 Worker 裡用，任何回應都不帶金鑰。
import { Hono } from "hono";
import { costFigure, score } from "../shared/rules";
import type { CostLine, Holdings, XrayError, XrayReport } from "../shared/types";
import { blockhashFor, isPublicKey, memoText, memoTransaction } from "./blink";
import { TOKEN_PROGRAMS, USDC, cached, coinGecko, coinGeckoInfo, coinGeckoPools, coinGeckoTopHolders, decimalsOf, dexScreener, geckoTerminal, jupiterQuote, mintState, soft, tokenAccounts, tokenNames, type MintState } from "./sources";

export interface Env {
	ASSETS?: Fetcher;
	CG_API_KEY?: string;
	CG_DEMO_KEY?: string;
	RPC_URL?: string;
}

// 公開的 RPC 依序試。api.mainnet-beta.solana.com 從 Worker 打過去會回 403，所以放最後。
const RPC_PUBLIC = ["https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"];
// 成功的結果在邊緣快取這麼久。免費的 API 是看 IP 限速的，快取久一點才不會一直撞牆。
const TTL = 600;
// 價格動得比名字快：池子的價格只放兩分鐘，不然上市的價格會落後路線的報價，看起來像「便宜得不合理」
const TTL_POOLS = 120;
const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const APP_URL = "https://swapxray.calpa.me";
const BLINK_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Methods": "GET,POST,OPTIONS",
	"Access-Control-Allow-Headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding",
};
const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...BLINK_HEADERS };

const app = new Hono<{ Bindings: Env }>();

const usd = (n: number): string => "$" + Math.round(n).toLocaleString("en-US");
const amountOf = (raw: string | undefined): number => {
	const n = Number(raw ?? "500");
	return Number.isFinite(n) ? Math.min(100_000, Math.max(1, Math.round(n))) : 500;
};
const blinkJson = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
const rpcsOf = (env: Env): string[] => (env.RPC_URL ? [env.RPC_URL, ...RPC_PUBLIC] : RPC_PUBLIC);
/** 只收正的有限數字：0 或負的價格、流動量不是資料 */
const positive = (n: number | null): number | null => (n !== null && Number.isFinite(n) && n > 0 ? n : null);

async function lookupMint(env: Env, mint: string): Promise<MintState | null> {
	const rpcs = rpcsOf(env);
	return cached(`mint:${mint}`, 600, async () => {
		// RPC 沒回的不快取：下一次請求再試，免得一個暫時的錯被記成十分鐘的「不知道」。「不是代幣」要快取，那是不會變的。
		const state = await soft(() => mintState(rpcs, mint));
		return state && (state.found === false || state.mintRevoked !== null || state.freezeRevoked !== null) ? state : null;
	});
}

/** 這個地址在 Solana 上不是代幣（或根本不存在）。RPC 沒回的時候是 false：照常出卡，卡上寫明沒查到。 */
async function isNotAToken(env: Env, mint: string): Promise<boolean> {
	return (await lookupMint(env, mint))?.found === false;
}

/** 一個來源回來的市場數字。null 是那個來源沒有這個數字 */
interface Market {
	source: "CoinGecko API" | "GeckoTerminal API" | "DexScreener API";
	name: string;
	symbol: string;
	decimals: number | null;
	imageUrl: string | null;
	priceUsd: number | null;
	liquidityUsd: number | null;
	volume24hUsd: number | null;
	buys24h: number | null;
	sells24h: number | null;
	createdAt: string | null;
	gtScore: number | null;
	/** 發行權跟凍結權：只有 CoinGecko 的 info 記了這兩個欄位 */
	mintRevoked: boolean | null;
	freezeRevoked: boolean | null;
}

async function buildReport(env: Env, mint: string, amountUsd: number): Promise<XrayReport> {
	const started = Date.now();
	const cg = coinGecko(env);
	const degraded: string[] = [];

	const [authorities, cgInfo, cgPools] = await Promise.all([
		lookupMint(env, mint),
		cached(`cg:${cg.plan}:info:${mint}`, TTL, () => soft(() => coinGeckoInfo(cg, mint))),
		cached(`cg:${cg.plan}:pools:${mint}`, TTL_POOLS, () => soft(() => coinGeckoPools(cg, mint))),
	]);
	// CoinGecko 要回了名字跟流動性才算「回了」。info 回了、池子沒回，一樣往下找備援。
	const cgUsable = cgInfo !== null && positive(cgPools?.liquidityUsd ?? cgInfo.liquidityUsd) !== null;
	const gecko = cgUsable ? null : await cached(`gt:${mint}`, TTL, () => soft(() => geckoTerminal(mint)));
	const screener = cgUsable || gecko ? null : await cached(`ds:${mint}`, TTL, () => soft(() => dexScreener(mint)));

	// 備援是整組換，不是一欄一欄補：卡上寫的來源，就是每一個市場數字的來源。
	const markets: Market[] = [];
	if (cgInfo) {
		markets.push({
			source: "CoinGecko API", name: cgInfo.name, symbol: cgInfo.symbol, decimals: cgInfo.decimals, imageUrl: cgInfo.imageUrl,
			priceUsd: positive(cgPools?.priceUsd ?? null) ?? positive(cgInfo.priceUsd), liquidityUsd: cgPools?.liquidityUsd ?? cgInfo.liquidityUsd,
			volume24hUsd: cgPools?.volume24hUsd ?? cgInfo.volume24hUsd, buys24h: cgPools?.buys24h ?? null, sells24h: cgPools?.sells24h ?? null,
			createdAt: cgPools?.createdAt ?? null, gtScore: cgInfo.gtScore, mintRevoked: cgInfo.mintRevoked, freezeRevoked: cgInfo.freezeRevoked,
		});
	}
	if (gecko) {
		markets.push({
			source: "GeckoTerminal API", name: gecko.name, symbol: gecko.symbol, decimals: gecko.decimals, imageUrl: gecko.imageUrl,
			priceUsd: positive(gecko.priceUsd), liquidityUsd: gecko.liquidityUsd, volume24hUsd: gecko.volume24hUsd, buys24h: gecko.buys24h, sells24h: gecko.sells24h,
			createdAt: gecko.poolCreatedAt, gtScore: gecko.gtScore, mintRevoked: null, freezeRevoked: null,
		});
	}
	if (screener) {
		markets.push({
			source: "DexScreener API", name: screener.name, symbol: screener.symbol, decimals: null, imageUrl: null,
			priceUsd: positive(screener.priceUsd), liquidityUsd: screener.liquidityUsd, volume24hUsd: screener.volume24hUsd, buys24h: screener.buys24h, sells24h: screener.sells24h,
			createdAt: screener.createdAt, gtScore: null, mintRevoked: null, freezeRevoked: null,
		});
	}
	const market: Market | null = markets.find((item) => positive(item.liquidityUsd) !== null) ?? markets[0] ?? null;
	const marketSource = market?.source ?? null;
	const priceUsd = market ? positive(market.priceUsd) : null;
	const liquidityUsd = market ? (market.liquidityUsd !== null && market.liquidityUsd >= 0 ? market.liquidityUsd : null) : null;

	// 鏈上的權限自己讀最準；RPC 沒回的時候用 CoinGecko 記的兩個欄位，並且在卡上寫明
	const mintRevoked = authorities?.mintRevoked ?? cgInfo?.mintRevoked ?? null;
	const freezeRevoked = authorities?.freezeRevoked ?? cgInfo?.freezeRevoked ?? null;
	const permissionSource = authorities && (authorities.mintRevoked !== null || authorities.freezeRevoked !== null) ? "Solana RPC" : cgInfo ? "CoinGecko API" : "no source";

	if (mintRevoked === null && freezeRevoked === null) degraded.push("mint and freeze authorities (Solana RPC did not answer)");
	else if (!authorities || (authorities.mintRevoked === null && authorities.freezeRevoked === null)) degraded.push("Solana RPC did not answer; authorities come from CoinGecko");
	else if (authorities.mintRevoked === null || authorities.freezeRevoked === null) degraded.push("one authority comes from CoinGecko (Solana RPC did not have it)");
	if (!market) degraded.push("market data (CoinGecko, GeckoTerminal and DexScreener all failed)");
	else if (marketSource !== "CoinGecko API") degraded.push(`CoinGecko did not answer; market data comes from ${marketSource}`);
	if (market && liquidityUsd === null) degraded.push("liquidity");
	if (market && priceUsd === null) degraded.push("market price (nothing to compare the quote with)");

	const analyst = cg.plan === "analyst";
	const decimals = decimalsOf(authorities?.decimals) ?? decimalsOf(market?.decimals) ?? null;
	const [top10, quote] = await Promise.all([
		analyst ? cached(`cg:top:${mint}`, TTL, () => soft(() => coinGeckoTopHolders(cg, mint))) : Promise.resolve(null),
		decimals === null ? Promise.resolve(null) : cached(`jq:${mint}:${amountUsd}:${decimals}`, 30, () => soft(() => jupiterQuote(mint, amountUsd, decimals))),
	]);
	if (!analyst) degraded.push("top-10 holder concentration (Analyst plan only)");
	else if (top10 === null) degraded.push("top-10 holder concentration (CoinGecko Analyst did not answer)");
	if (decimals === null) degraded.push("quote (the token's decimals are unknown)");
	else if (quote === null) degraded.push("quote (Jupiter)");

	// 這一筆實際付的單價，比上市的價格貴百分之幾。市場價或報價少一個就不知道。
	const expectedTokens = priceUsd ? amountUsd / priceUsd : null;
	const overheadPct = quote && expectedTokens !== null && expectedTokens > 0 && quote.quotedTokens > 0 ? (expectedTokens / quote.quotedTokens - 1) * 100 : null;
	const figure = costFigure(overheadPct, quote?.priceImpactPct ?? null);
	const cost: CostLine | null = quote && figure ? { amountUsd, expectedTokens, quotedTokens: quote.quotedTokens, overheadPct, priceImpactPct: quote.priceImpactPct, effectivePct: figure.pct, basis: figure.basis } : null;

	const { checks, verdict, passed } = score({
		mintRevoked,
		freezeRevoked,
		liquidityUsd,
		volume24hUsd: market?.volume24hUsd ?? null,
		buys24h: market?.buys24h ?? null,
		sells24h: market?.sells24h ?? null,
		gtScore: market?.gtScore ?? null,
		overheadPct,
		priceImpactPct: quote?.priceImpactPct ?? null,
		poolAgeHours: market?.createdAt ? (Date.now() - Date.parse(market.createdAt)) / 3_600_000 : null,
		top10SharePct: top10,
		holdersExpected: analyst,
		amountUsd,
	}, marketSource ?? "no source", permissionSource);

	const sources = [{ name: "CoinGecko API", url: `https://api.coingecko.com/api/v3/onchain/networks/solana/tokens/${mint}/info` }];
	if (marketSource === "GeckoTerminal API") sources.push({ name: "GeckoTerminal API", url: `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${mint}` });
	if (marketSource === "DexScreener API") sources.push({ name: "DexScreener API", url: `https://api.dexscreener.com/latest/dex/tokens/${mint}` });
	if (cost) sources.push({ name: "Jupiter Quote API", url: "https://lite-api.jup.ag/swap/v1/quote" });
	sources.push({ name: "Solana RPC", url: RPC_PUBLIC[0] });

	return {
		ok: true,
		mint,
		token: market ? { name: market.name, symbol: market.symbol, decimals, imageUrl: market.imageUrl } : null,
		amountUsd,
		market: { priceUsd, liquidityUsd, volume24hUsd: market?.volume24hUsd ?? null, buys24h: market?.buys24h ?? null, sells24h: market?.sells24h ?? null, gtScore: market?.gtScore ?? null, poolCreatedAt: market?.createdAt ?? null },
		marketSource,
		checks,
		verdict,
		passed,
		cost,
		degraded,
		sources,
		fetchedAt: new Date().toISOString(),
		timingMs: Date.now() - started,
	};
}

/** 每一個來源從這個 Worker 打過去通不通（看狀態碼）。給我們自己診斷用，一分鐘量一次。 */
async function reachability(env: Env): Promise<Record<string, number | string>> {
	const cg = coinGecko(env);
	return (await cached("reach", 60, async () => {
		const status = async (url: string, headers: Record<string, string> = {}): Promise<number | string> => {
			try {
				return (await fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(8000) })).status;
			} catch (error) {
				return error instanceof Error ? error.name : "error";
			}
		};
		return {
			coingecko: await status(`${cg.base}/onchain/networks/solana/tokens/${USDC}/info`, cg.headers),
			geckoterminal: await status(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/${USDC}`),
			dexscreener: await status(`https://api.dexscreener.com/latest/dex/tokens/${USDC}`),
			// 探針問一條真的路線（USDC 換 BONK）。同一個代幣換自己會回 400，看不出端點通不通。
			jupiter: await status(`https://lite-api.jup.ag/swap/v1/quote?inputMint=${USDC}&outputMint=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263&amount=1000000&slippageBps=300`),
			solanaRpc: (await blockhashFor(rpcsOf(env))) ? 200 : "unreachable",
		};
	})) ?? {};
}

app.get("/api/health", async (c) => c.json({ ok: true, plan: coinGecko(c.env).plan, sources: await reachability(c.env), at: new Date().toISOString() }, 200, { "Cache-Control": "no-store" }));

app.get("/api/holdings", async (c) => {
	const owner = (c.req.query("owner") ?? "").trim();
	if (!MINT.test(owner)) return c.json<XrayError>({ ok: false, error: "That does not look like a Solana address." }, 400);
	const rpcs = rpcsOf(c.env);
	const degraded: string[] = [];
	const read = await cached(`own:${owner}`, 30, async () => (await soft(() => tokenAccounts(rpcs, owner))) ?? null);
	// 兩個程式的帳戶都沒讀到，是 RPC 沒回，不是這個錢包是空的
	if (!read || read.missing.length >= TOKEN_PROGRAMS.size) return c.json<XrayError>({ ok: false, error: "Could not read that wallet on Solana right now. Paste a token address instead, or try again later." }, 502);
	const owned = read.tokens;
	if (read.missing.length > 0) degraded.push("some token accounts could not be read right now, so this list may be incomplete");
	const names = await tokenNames(owned.map((token) => token.mint));
	if (owned.length > 0 && [...names.values()].every((token) => token.name === "")) degraded.push("token names (GeckoTerminal)");
	const blank = { name: "", symbol: "", imageUrl: null };
	return c.json<Holdings>({ ok: true, owner, degraded, fetchedAt: new Date().toISOString(), tokens: owned.slice(0, 60).map((token) => ({ ...token, ...(names.get(token.mint) ?? blank) })) }, 200, { "Cache-Control": "no-store" });
});

app.get("/api/xray", async (c) => {
	const mint = (c.req.query("mint") ?? "").trim();
	if (!isPublicKey(mint)) return c.json<XrayError>({ ok: false, error: "That does not look like a Solana token address (mint)." }, 400);
	if (await isNotAToken(c.env, mint)) return c.json<XrayError>({ ok: false, error: "That address is on Solana, but it is not a token (SPL Token or Token-2022). SwapXray checks tokens." }, 400);
	// 即時的數字不可以被瀏覽器或任何快取留下來：每一次都要重新問
	return c.json(await buildReport(c.env, mint, amountOf(c.req.query("usd"))), 200, { "Cache-Control": "no-store" });
});

/** 標題裡的代幣符號只留英數，最長 16 個字 */
const safeSymbol = (symbol: string | undefined, mint: string): string => (symbol ?? "").replace(/[^A-Za-z0-9._-]/g, "").slice(0, 16) || mint.slice(0, 4);

app.get("/api/actions/xray", async (c) => {
	const mint = (c.req.query("mint") ?? "").trim();
	const amountUsd = amountOf(c.req.query("usd"));
	const icon = `${APP_URL}/icon.png`;
	if (!isPublicKey(mint)) return blinkJson({ icon, title: "Swap X-ray", description: "That link does not carry a token address.", label: "Invalid link", disabled: true, error: { message: "Missing token address" } }, 400);
	if (await isNotAToken(c.env, mint)) return blinkJson({ icon, title: "Swap X-ray", description: "That address is not a token on Solana.", label: "Not a token", disabled: true, error: { message: "Not a token" } }, 400);
	const report = await buildReport(c.env, mint, amountUsd);
	const symbol = safeSymbol(report.token?.symbol, mint);
	const worst = report.checks.find((check) => check.level === "red") ?? report.checks.find((check) => check.level === "amber");
	return blinkJson({
		icon,
		title: `Swap X-ray: ${symbol}`,
		description: worst ? `${report.verdict.toUpperCase()} LIGHT. ${worst.title}.` : `${report.verdict.toUpperCase()} LIGHT for a ${usd(amountUsd)} buy.`,
		label: `Save this X-ray (${report.verdict.toUpperCase()})`,
		links: {
			actions: [
				{ label: "Save this X-ray on-chain (a memo)", href: `${APP_URL}/api/actions/xray?mint=${mint}&usd=${amountUsd}`, type: "action" },
			],
		},
	});
});

app.options("/api/actions/xray", (c) => c.body(null, 204, BLINK_HEADERS));

app.post("/api/actions/xray", async (c) => {
	const mint = (c.req.query("mint") ?? "").trim();
	const amountUsd = amountOf(c.req.query("usd"));
	// 付款的帳戶只收文件上寫的那一個欄位（JSON 的 account），不從別的標頭猜
	const body = await c.req.json<unknown>().catch(() => null);
	const account = typeof body === "object" && body !== null && "account" in body && typeof body.account === "string" ? body.account : "";
	if (!isPublicKey(mint) || !isPublicKey(account)) return blinkJson({ error: { message: "Missing token address or wallet account" } }, 400);
	if (await isNotAToken(c.env, mint)) return blinkJson({ error: { message: "That address is not a token on Solana" } }, 400);
	const report = await buildReport(c.env, mint, amountUsd);
	const hash = await blockhashFor(rpcsOf(c.env));
	if (!hash) return blinkJson({ error: { message: "Could not reach Solana to build the transaction" } }, 502);
	const symbol = safeSymbol(report.token?.symbol, mint);
	const transaction = memoTransaction(account, hash, memoText(symbol, report.verdict, mint, amountUsd));
	if (!transaction) return blinkJson({ error: { message: "That wallet account is not a valid Solana public key" } }, 400);
	// 交易還沒簽、還沒上鏈：這裡只說「簽了就存」，不說已經存好
	return blinkJson({ transaction, message: `Sign to save this X-ray: ${symbol} is ${report.verdict.toUpperCase()} for a ${usd(amountUsd)} buy.` });
});

// 沒接到的例外：回一句固定的話，不把內容寫進回應
app.onError(() => Response.json({ ok: false, error: "Something went wrong on our side. Try again in a moment." }, { status: 500, headers: JSON_HEADERS }));

export default app;
