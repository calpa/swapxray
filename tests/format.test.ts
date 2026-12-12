import { describe, expect, it } from "vitest";
import { costFigure } from "../shared/rules";
import { effectiveCostPct } from "../src/format";

describe("你這一筆真正的成本", () => {
	it("是實際付的單價比上市場價貴多少：只看溢價，不拿 Jupiter 的價格衝擊來墊高", () => {
		const cost = { amountUsd: 500, expectedTokens: 167, quotedTokens: 149, overheadPct: 11.1, priceImpactPct: 25 };
		expect(effectiveCostPct(cost)).toBe(11.1);
		expect(effectiveCostPct({ ...cost, overheadPct: 30, priceImpactPct: 2 })).toBe(30);
	});

	it("路線比上市場價便宜的時候不顯示負數；沒有衝擊的數字就只看溢價", () => {
		expect(effectiveCostPct({ amountUsd: 500, expectedTokens: 1, quotedTokens: 2, overheadPct: -0.4, priceImpactPct: 0.06 })).toBe(0);
		expect(effectiveCostPct({ amountUsd: 500, expectedTokens: 1, quotedTokens: 1, overheadPct: 1.4, priceImpactPct: null })).toBe(1.4);
	});

	it("Worker 算好的那個數字優先；有 Jupiter 的價格衝擊就用它，沒有才拿報價去比上市的價格", () => {
		expect(effectiveCostPct({ amountUsd: 500, expectedTokens: 1, quotedTokens: 2, overheadPct: -15.3, priceImpactPct: 3.6, effectivePct: 3.6 })).toBe(3.6);
		expect(costFigure(11.1, 25)).toEqual({ pct: 25, basis: "impact" });
		expect(costFigure(12.4, null)).toEqual({ pct: 12.4, basis: "listed" });
		expect(costFigure(-15.3, null)).toBeNull();
		expect(costFigure(null, null)).toBeNull();
	});
});
