import { describe, expect, it } from "vitest";
import { score, type XrayInput } from "../shared/rules";

const clean: XrayInput = {
	mintRevoked: true,
	freezeRevoked: true,
	liquidityUsd: 900_000,
	volume24hUsd: 120_000,
	buys24h: 4_000,
	sells24h: 3_500,
	gtScore: 72,
	overheadPct: 0.4,
	poolAgeHours: 200,
	priceImpactPct: 0.2,
	top10SharePct: 18,
	holdersExpected: true,
	amountUsd: 500,
};

const levelOf = (input: Partial<XrayInput>, id: string) => score({ ...clean, ...input }).checks.find((check) => check.id === id)?.level;
const checkOf = (input: Partial<XrayInput>, id: string) => score({ ...clean, ...input }).checks.find((check) => check.id === id)!;

describe("SwapXray 的規則", () => {
	it("全部正常的代幣是綠燈", () => {
		const result = score(clean);
		expect(result.verdict).toBe("green");
		expect(result.checks.every((check) => check.level === "green")).toBe(true);
		expect(result.passed).toBe(result.checks.length);
	});

	it("發行權還在是紅燈；凍結權還在是黃燈", () => {
		expect(levelOf({ mintRevoked: false }, "mint-authority")).toBe("red");
		expect(score({ ...clean, mintRevoked: false }).verdict).toBe("red");
		expect(levelOf({ freezeRevoked: false }, "freeze-authority")).toBe("amber");
		expect(score({ ...clean, freezeRevoked: false }).verdict).toBe("amber");
	});

	it("流動性：一萬以下紅、五萬以下黃、以上綠（含界線）", () => {
		expect(levelOf({ liquidityUsd: 4_500 }, "liquidity")).toBe("red");
		expect(levelOf({ liquidityUsd: 9_999.99 }, "liquidity")).toBe("red");
		expect(levelOf({ liquidityUsd: 10_000 }, "liquidity")).toBe("amber");
		expect(levelOf({ liquidityUsd: 20_000 }, "liquidity")).toBe("amber");
		expect(levelOf({ liquidityUsd: 49_999 }, "liquidity")).toBe("amber");
		expect(levelOf({ liquidityUsd: 50_000 }, "liquidity")).toBe("green");
	});

	it("你這一筆的成本：Jupiter 對你的量估的價格衝擊，百分之十以上紅、百分之三以上黃（含界線）", () => {
		expect(levelOf({ overheadPct: 0.4, priceImpactPct: 0.2 }, "cost")).toBe("green");
		expect(levelOf({ priceImpactPct: 10 }, "cost")).toBe("red");
		expect(levelOf({ priceImpactPct: 9.99 }, "cost")).toBe("amber");
		expect(levelOf({ priceImpactPct: 3 }, "cost")).toBe("amber");
		expect(levelOf({ priceImpactPct: 2.99 }, "cost")).toBe("green");
	});

	it("成本是 Jupiter 的價格衝擊，不是拿報價去比上市的價格；兩個差很多的時候，說明裡講清楚差多少、往哪邊差", () => {
		// 上市的價格落後：報價只比上市價貴 9.1%，自己的量卻把池子推動了 26.2%。卡上寫 26.2%
		const check = checkOf({ overheadPct: 9.1, priceImpactPct: 26.2 }, "cost");
		expect(check.level).toBe("red");
		expect(check.title).toBe("Buying $500 costs ~26.2% over the market price");
		expect(check.detail).toBe("Your own size moves the pool by 26.2% (Jupiter's estimate); the route is 9.1% above the listed price.");

		// 上市的價格過期（路線比它便宜很多）：一樣寫明
		const stale = checkOf({ overheadPct: -15.3, priceImpactPct: 3.6 }, "cost");
		expect(stale.level).toBe("amber");
		expect(stale.detail).toBe("Your own size moves the pool by 3.6% (Jupiter's estimate); the quote lands 15.3% below the listed price, so that listing may be stale.");
	});

	it("路線比上市的價格貴百分之三以上、自己的量卻沒推動那麼多：單獨一條，黃燈或紅燈", () => {
		expect(levelOf({ overheadPct: 12, priceImpactPct: 0.5 }, "listed-price")).toBe("red");
		expect(levelOf({ overheadPct: 4, priceImpactPct: 0.5 }, "listed-price")).toBe("amber");
		expect(levelOf({ overheadPct: 4, priceImpactPct: 0.5 }, "cost")).toBe("green");
		expect(score({ ...clean, overheadPct: 4, priceImpactPct: 0.5 }).verdict).toBe("amber");
		expect(levelOf({ overheadPct: 4, priceImpactPct: 5 }, "listed-price")).toBeUndefined();
		expect(levelOf({ overheadPct: 2.9, priceImpactPct: 0.5 }, "listed-price")).toBeUndefined();
	});

	it("Jupiter 沒給價格衝擊的時候，才拿報價去比上市的價格，並且寫明", () => {
		const check = checkOf({ overheadPct: 12.4, priceImpactPct: null }, "cost");
		expect(check.level).toBe("red");
		expect(check.title).toBe("Buying $500 costs ~12.4% over the market price");
		expect(check.detail).toBe("Compared with the listed price; Jupiter gave no price-impact estimate.");
	});

	it("路線比上市場價還便宜的時候不寫負數，也不硬說是自己的量推動的", () => {
		const check = checkOf({ overheadPct: -0.3, priceImpactPct: -0.06 }, "cost");
		expect(check.level).toBe("green");
		expect(check.title).toBe("Buying $500 costs ~0.00% over the market price");
		expect(check.detail).toBe("Close to the market price.");
	});

	it("沒有回的來源不發綠燈也不發紅燈：寧可說不知道", () => {
		const blind = score({ ...clean, mintRevoked: null, freezeRevoked: null, liquidityUsd: null, overheadPct: null, priceImpactPct: null });
		expect(blind.verdict).toBe("unknown");
		expect(blind.checks.some((check) => check.id === "mint-authority")).toBe(false);
		expect(blind.checks.some((check) => check.id === "liquidity")).toBe(false);
		// 成本算不出來的時候，卡上要有一條「不知道」，不是什麼都不寫
		expect(checkOf({ overheadPct: null, priceImpactPct: null }, "cost").level).toBe("unknown");
	});

	it("綠燈要關鍵的每一條都在而且都綠：少任何一條，就算其他都綠，也是 NOT SURE", () => {
		const missing: Partial<XrayInput>[] = [
			{ mintRevoked: null },
			{ freezeRevoked: null },
			{ liquidityUsd: null },
			{ overheadPct: null, priceImpactPct: null },
			{ top10SharePct: null },
		];
		for (const patch of missing) {
			const result = score({ ...clean, ...patch });
			expect(result.verdict, JSON.stringify(patch)).toBe("unknown");
			expect(result.checks.some((check) => check.level === "red" || check.level === "amber"), JSON.stringify(patch)).toBe(false);
		}
		// 沒有跟 Analyst 要持有集中（免費方案），就不要求那一條
		expect(score({ ...clean, top10SharePct: null, holdersExpected: false }).verdict).toBe("green");
	});

	it("有 Jupiter 的價格衝擊、卻沒有市場價可以比：成本還是算得出來，可以發綠燈", () => {
		const result = score({ ...clean, overheadPct: null, priceImpactPct: 0.2 });
		expect(checkOf({ overheadPct: null, priceImpactPct: 0.2 }, "cost").level).toBe("green");
		expect(result.verdict).toBe("green");
	});

	it("上市的價格看起來過期、Jupiter 又沒給價格衝擊：成本是不知道", () => {
		expect(checkOf({ overheadPct: -15.3, priceImpactPct: null }, "cost").level).toBe("unknown");
		expect(score({ ...clean, overheadPct: -15.3, priceImpactPct: null }).verdict).toBe("unknown");
	});

	it("Analyst 才有的那一條：持有集中（含界線）", () => {
		expect(levelOf({ top10SharePct: 85 }, "concentration")).toBe("red");
		expect(levelOf({ top10SharePct: 80 }, "concentration")).toBe("red");
		expect(levelOf({ top10SharePct: 79.99 }, "concentration")).toBe("amber");
		expect(levelOf({ top10SharePct: 55 }, "concentration")).toBe("amber");
		expect(levelOf({ top10SharePct: 50 }, "concentration")).toBe("amber");
		expect(levelOf({ top10SharePct: 49.99 }, "concentration")).toBe("green");
		expect(score({ ...clean, top10SharePct: null }).checks.some((check) => check.id === "concentration")).toBe(false);
	});

	it("成交量太低、賣壓太重、池子太新、分數太低，都是黃燈", () => {
		expect(levelOf({ volume24hUsd: 1_200 }, "volume")).toBe("amber");
		expect(levelOf({ volume24hUsd: 4_999.99 }, "volume")).toBe("amber");
		expect(levelOf({ volume24hUsd: 5_000 }, "volume")).toBeUndefined();
		expect(levelOf({ buys24h: 3, sells24h: 400 }, "pressure")).toBe("amber");
		// 賣得再多，不到 20 筆也不算賣壓
		expect(levelOf({ buys24h: 0, sells24h: 19 }, "pressure")).toBeUndefined();
		expect(levelOf({ buys24h: 50, sells24h: 60 }, "pressure")).toBeUndefined();
		expect(levelOf({ poolAgeHours: 3 }, "age")).toBe("amber");
		const title = (hours: number): string => score({ ...clean, poolAgeHours: hours }).checks.find((check) => check.id === "age")!.title;
		expect(title(1)).toBe("Pool is 1 hour old");
		expect(title(3)).toBe("Pool is 3 hours old");
		expect(title(0.1)).toBe("Pool is 6 minutes old");
		expect(levelOf({ gtScore: 20 }, "gt-score")).toBe("amber");
	});

	it("同一組數字永遠得到同一張卡，每一條都寫著來源；來源是實際回數字的那一個", () => {
		const first = score({ ...clean, mintRevoked: false, liquidityUsd: 300 });
		const second = score({ ...clean, mintRevoked: false, liquidityUsd: 300 });
		expect(first).toEqual(second);
		expect(first.checks.every((check) => check.source.length > 0 && check.title.length > 0 && check.detail.length > 0)).toBe(true);
		expect(score({ ...clean, gtScore: 20 }, "GeckoTerminal API").checks.find((check) => check.id === "gt-score")!.source).toBe("GeckoTerminal API");
	});
});
