// CoinGecko 跟 Solana RPC 回的是字串數字，形狀跟文件上寫的不完全一樣：真實成本、持有集中、權限都靠這幾支轉接才算得出來。
// 讀不懂的一律回 null（不知道），不可以當作 0 或「已經撤銷」。
import { afterEach, describe, expect, it, vi } from "vitest";
import { TOKEN_PROGRAMS, coinGeckoInfo, coinGeckoPools, coinGeckoTopHolders, decimalsOf, dexScreener, jupiterQuote, mintState, tokenAccounts } from "../worker/sources";

const ANALYST = { base: "https://pro-api.coingecko.com/api/v3", headers: { "x-cg-pro-api-key": "test-key" }, plan: "analyst" } as const;
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const OTHER = "So11111111111111111111111111111111111111112";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const stubJson = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => json(body, status)));

describe("coinGeckoPools", () => {
	afterEach(() => vi.unstubAllGlobals());

	const pool = (address: string, base: string, quote: string, reserve: string, basePrice: string, quotePrice: string, volume: string) => ({
		type: "pool",
		attributes: { address, name: "Bonk / USDC", reserve_in_usd: reserve, base_token_price_usd: basePrice, quote_token_price_usd: quotePrice, volume_usd: { h24: volume }, transactions: { h24: { buys: 398, sells: 501 } }, pool_created_at: "2026-05-01T01:08:20Z" },
		relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } } },
	});

	it("回報最大的那一個池，價格跟流動性都從同一個池來；代幣是 base 就取 base 的價格", async () => {
		stubJson({ data: [pool("Small", MINT, OTHER, "57,707", "0.0000019", "150", "33328.98"), pool("Big", MINT, OTHER, "192824.7735", "0.000001919293601", "150.2", "83238.2959"), pool("Tiny", MINT, OTHER, "1625.697", "0.0000020", "149", "12")] });

		const facts = await coinGeckoPools(ANALYST, MINT);

		expect(facts).toEqual({ liquidityUsd: 192824.7735, volume24hUsd: 83238.2959, buys24h: 398, sells24h: 501, createdAt: "2026-05-01T01:08:20Z", priceUsd: 0.000001919293601 });
		const [, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
		expect((init as RequestInit).headers).toMatchObject({ "x-cg-pro-api-key": "test-key" });
		expect((init as RequestInit).redirect).toBe("manual");
	});

	it("代幣是池子的 quote 時，取 quote 那一邊的價格", async () => {
		stubJson({ data: [pool("Only", OTHER, MINT, "40000", "150", "0.0000022", "900")] });

		const facts = await coinGeckoPools(ANALYST, MINT);

		expect(facts).toMatchObject({ liquidityUsd: 40000, priceUsd: 0.0000022 });
	});

	it("不含這個代幣的池不看：別的代幣更大的池不可以冒充它的價格", async () => {
		stubJson({ data: [pool("OtherBig", OTHER, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "9000000", "1", "1", "500000"), pool("Mine", MINT, OTHER, "25000", "0.0000019", "150", "8000")] });

		const facts = await coinGeckoPools(ANALYST, MINT);

		expect(facts).toMatchObject({ liquidityUsd: 25000, priceUsd: 0.0000019 });
	});

	it("沒有這個代幣的池、池子沒有可用數字、或端點壞掉：回 null 或 null 欄位", async () => {
		stubJson({ data: [pool("OtherBig", OTHER, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "9000000", "1", "1", "5")] });
		expect(await coinGeckoPools(ANALYST, MINT)).toBeNull();

		stubJson({ data: [] });
		expect(await coinGeckoPools(ANALYST, MINT)).toBeNull();

		stubJson({ data: [{ attributes: { reserve_in_usd: "not-a-number" }, relationships: { base_token: { data: { id: `solana_${MINT}` } } } }] });
		expect(await coinGeckoPools(ANALYST, MINT)).toMatchObject({ liquidityUsd: null, priceUsd: null, volume24hUsd: null });

		vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
		await expect(coinGeckoPools(ANALYST, MINT)).rejects.toThrow("HTTP 500");
	});
});

describe("coinGeckoTopHolders", () => {
	afterEach(() => vi.unstubAllGlobals());

	const holdersOf = (shares: unknown[]) => ({ data: { id: `solana_${MINT}`, type: "top_holder", attributes: { last_updated_at: "2026-12-12T05:40:34.596Z", holders: shares.map((percentage, i) => ({ rank: i + 1, address: `wallet-${i}`, amount: 1000 - i, percentage })) } } });

	it("把 data.attributes.holders 前十名的占比加起來", async () => {
		stubJson(holdersOf([10.6207, 9.4858, 6.0996, 3.0554, 2.9581, 2.2244, 1.7768, 1.485, 1.4427, 1.2432, 1.1]));
		expect(await coinGeckoTopHolders(ANALYST, MINT)).toBeCloseTo(40.3917, 4);
		const [url] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
		expect(String(url)).toContain("/top_holders?holders=10");
	});

	it("任何一筆占比讀不到或是負的，就不算：缺的不可以當成 0 變成綠燈", async () => {
		stubJson(holdersOf([10.6207, "not-a-number", 6.0996]));
		expect(await coinGeckoTopHolders(ANALYST, MINT)).toBeNull();
		stubJson(holdersOf([10.6207, -4, 6.0996]));
		expect(await coinGeckoTopHolders(ANALYST, MINT)).toBeNull();
		stubJson({ data: { attributes: { holders: [{ rank: 1 }, { rank: 2 }] } } });
		expect(await coinGeckoTopHolders(ANALYST, MINT)).toBeNull();
	});

	it("不是 Analyst、沒有資料或端點壞掉時不算", async () => {
		expect(await coinGeckoTopHolders({ ...ANALYST, plan: "demo" }, MINT)).toBeNull();
		stubJson({ data: { attributes: { holders: [] } } });
		expect(await coinGeckoTopHolders(ANALYST, MINT)).toBeNull();
		vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 429 })));
		await expect(coinGeckoTopHolders(ANALYST, MINT)).rejects.toThrow("HTTP 429");
	});
});

describe("帶金鑰的請求", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("上游要重新導向的時候不跟過去：帶金鑰的標頭不可以被送到別的網域", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302, headers: { Location: "https://example.evil/" } })));
		await expect(coinGeckoInfo(ANALYST, MINT)).rejects.toThrow("HTTP 302");
		expect(fetch).toHaveBeenCalledTimes(1);
	});
});

describe("mintState", () => {
	afterEach(() => vi.unstubAllGlobals());

	const account = (parsed: unknown, owner = TOKEN) => ({ context: { slot: 1 }, value: { owner, data: { parsed } } });
	const mintInfo = (info: Record<string, unknown>) => account({ type: "mint", info });
	const RPCS = ["https://rpc-a.example", "https://rpc-b.example"];

	it("明寫 null 的權限是已經撤銷；是位址就還在；Token-2022 的 mint 一樣讀", async () => {
		stubJson({ jsonrpc: "2.0", result: mintInfo({ mintAuthority: null, freezeAuthority: null, decimals: 6 }) });
		expect(await mintState(RPCS, MINT)).toEqual({ mintRevoked: true, freezeRevoked: true, decimals: 6, found: true });

		stubJson({ jsonrpc: "2.0", result: account({ type: "mint", info: { mintAuthority: "11111111111111111111111111111111", freezeAuthority: "11111111111111111111111111111111", decimals: 9 } }, TOKEN_2022) });
		expect(await mintState(RPCS, MINT)).toEqual({ mintRevoked: false, freezeRevoked: false, decimals: 9, found: true });
	});

	it("欄位不見了、形狀不對、或小位數不是整數：那一欄是不知道，不是「已經撤銷」", async () => {
		stubJson({ jsonrpc: "2.0", result: mintInfo({ freezeAuthority: null, decimals: 6 }) });
		expect(await mintState(RPCS, MINT)).toEqual({ mintRevoked: null, freezeRevoked: true, decimals: 6, found: true });

		stubJson({ jsonrpc: "2.0", result: mintInfo({ mintAuthority: 42, freezeAuthority: null, decimals: "six" }) });
		expect(await mintState(RPCS, MINT)).toEqual({ mintRevoked: null, freezeRevoked: true, decimals: null, found: true });

		stubJson({ jsonrpc: "2.0", result: account({ program: "spl-token", parsed: { type: "mint", info: { mintAuthority: null } } }) });
		expect(await mintState(RPCS, MINT)).toMatchObject({ mintRevoked: null, freezeRevoked: null, found: null });
	});

	it("地址不存在、不是代幣程式的帳戶、或根本是某個人的代幣帳戶：都不是代幣", async () => {
		stubJson({ jsonrpc: "2.0", result: { context: { slot: 1 }, value: null } });
		expect((await mintState(RPCS, MINT)).found).toBe(false);

		stubJson({ jsonrpc: "2.0", result: account({ type: "mint", info: {} }, "11111111111111111111111111111111") });
		expect((await mintState(RPCS, MINT)).found).toBe(false);

		stubJson({ jsonrpc: "2.0", result: account({ type: "account", info: { mint: MINT, owner: "x", state: "initialized" } }) });
		expect((await mintState(RPCS, MINT)).found).toBe(false);
	});

	it("第一個 RPC 回了錯誤就換下一個；全部沒回就是不知道，不是「已經撤銷」也不是「不是代幣」", async () => {
		vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) => (String(url).includes("rpc-a") ? json({ jsonrpc: "2.0", error: { code: -32005, message: "rate limited" } }, 200) : json({ jsonrpc: "2.0", result: mintInfo({ mintAuthority: null, freezeAuthority: null, decimals: 5 }) }))));
		expect(await mintState(RPCS, MINT)).toMatchObject({ mintRevoked: true, freezeRevoked: true });
		expect(fetch).toHaveBeenCalledTimes(2);

		vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
		expect(await mintState(RPCS, MINT)).toEqual({ mintRevoked: null, freezeRevoked: null, decimals: null, found: null });
	});
});

describe("jupiterQuote", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("零或負的數量不是報價", async () => {
		stubJson({ outAmount: "0", priceImpactPct: "0.01" });
		expect(await jupiterQuote(MINT, 100, 5)).toBeNull();
		stubJson({ outAmount: "-5", priceImpactPct: "0.01" });
		expect(await jupiterQuote(MINT, 100, 5)).toBeNull();
		stubJson({ outAmount: "52102502", priceImpactPct: "0.0012" });
		expect(await jupiterQuote(MINT, 100, 5)).toEqual({ quotedTokens: 521.02502, priceImpactPct: 0.12 });
	});
});

describe("tokenAccounts", () => {
	afterEach(() => vi.unstubAllGlobals());

	const owned = (mint: string, amount: number, decimals: number) => ({ account: { data: { parsed: { type: "account", info: { mint, tokenAmount: { uiAmount: amount, decimals } } } } } });

	it("兩個程式的帳戶都沒讀到是失敗（missing 兩個），不是空錢包；讀到一個就標明少了一半", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => json({ jsonrpc: "2.0", error: { code: -32602, message: "bad" } }, 200)));
		const failed = await tokenAccounts(["https://rpc.example"], "owner");
		expect(failed.tokens).toEqual([]);
		expect(failed.missing).toEqual([...TOKEN_PROGRAMS]);

		vi.stubGlobal("fetch", vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
			const body = JSON.parse(String((init as RequestInit).body)) as { params: unknown[] };
			const program = (body.params[1] as { programId: string }).programId;
			return program === TOKEN ? json({ jsonrpc: "2.0", result: { value: [owned(MINT, 12.5, 5)] } }) : json({ jsonrpc: "2.0", error: { code: 1 } }, 200);
		}));
		const partial = await tokenAccounts(["https://rpc.example"], "owner");
		expect(partial.tokens).toEqual([{ mint: MINT, amount: 12.5, decimals: 5 }]);
		expect(partial.missing).toEqual([TOKEN_2022]);
	});
});

describe("dexScreener", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("priceUsd 是 base token 的價格：代幣只當 quote 的時候沒有價格，也不冒用別的代幣的名字", async () => {
		stubJson({ pairs: [{ chainId: "solana", baseToken: { address: OTHER, name: "Wrapped SOL", symbol: "SOL" }, quoteToken: { address: MINT }, priceUsd: "150", liquidity: { usd: 40000 }, volume: { h24: 900 }, txns: { h24: { buys: 10, sells: 12 } } }] });
		const facts = await dexScreener(MINT);
		expect(facts).toMatchObject({ name: "", symbol: "", priceUsd: null, liquidityUsd: 40000, buys24h: 10, sells24h: 12 });
	});
});

describe("decimalsOf", () => {
	it("只收 0 到 255 的整數", () => {
		expect(decimalsOf("6")).toBe(6);
		expect(decimalsOf(0)).toBe(0);
		expect(decimalsOf("six")).toBeNull();
		expect(decimalsOf(2.5)).toBeNull();
		expect(decimalsOf(-1)).toBeNull();
		expect(decimalsOf(256)).toBeNull();
	});
});
