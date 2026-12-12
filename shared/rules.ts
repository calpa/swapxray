import type { Check, Level } from "./types";

/** 一次體檢的輸入。null 代表那個來源沒有回，或是這個方案拿不到（Analyst 專屬）。 */
export interface XrayInput {
	mintRevoked: boolean | null;
	freezeRevoked: boolean | null;
	liquidityUsd: number | null;
	volume24hUsd: number | null;
	buys24h: number | null;
	sells24h: number | null;
	gtScore: number | null;
	/** 你這一筆自己把池子的價格推動了多少（Jupiter 估的）。只拿來說明，不拿來判定 */
	priceImpactPct: number | null;
	/**
	 * 買 amountUsd 這麼多，實際付的單價比上市場價貴百分之幾：Jupiter 的報價對照上市的價格。
	 * 要有市場價跟報價才算得出來，少一個就是 null。
	 */
	overheadPct: number | null;
	poolAgeHours: number | null;
	/** 前十名持有人的占比（Analyst 才有） */
	top10SharePct: number | null;
	/** 這一次有沒有跟 CoinGecko 要持有集中（Analyst 才要）。要了卻沒回，就不能發綠燈 */
	holdersExpected: boolean;
	amountUsd: number;
}

export interface Score {
	checks: Check[];
	verdict: Level;
	passed: number;
}

const usd = (n: number): string => "$" + Math.round(n).toLocaleString("en-US");
const num = (n: number): string => Math.round(n).toLocaleString("en-US");
const pct = (n: number): string => (Math.abs(n) < 1 ? n.toFixed(2) : n.toFixed(1)) + "%";
const age = (hours: number): string => {
	if (hours < 1) {
		const minutes = Math.max(1, Math.round(hours * 60));
		return `${minutes} minute${minutes === 1 ? "" : "s"}`;
	}
	if (hours < 24) return `${Math.floor(hours)} hour${Math.floor(hours) === 1 ? "" : "s"}`;
	const days = Math.floor(hours / 24);
	return `${days} day${days === 1 ? "" : "s"}`;
};

export interface CostFigure {
	/** 這一筆比成交前的市場價貴百分之幾（不顯示負數） */
	pct: number;
	/** impact：Jupiter 對你的量估的價格衝擊（相對於成交前池子的價格）；listed：報價去比上市的價格，Jupiter 沒給衝擊的時候才用 */
	basis: "impact" | "listed";
}

/**
 * 這一筆的成本，卡上那個大數字跟規則用同一個算式。
 * 優先用 Jupiter 對你的量估的價格衝擊：它是報價當下、對這個量算的。Jupiter 沒給的時候，才拿報價去比上市的價格。
 * 兩個都沒有就是 null（不知道）。
 */
export function costFigure(overhead: number | null, impact: number | null): CostFigure | null {
	if (impact !== null) return { pct: Math.max(0, impact), basis: "impact" };
	if (overhead !== null && overhead > -3) return { pct: Math.max(0, overhead), basis: "listed" }; // 上市的價格看起來過期的時候，不拿它來算
	return null;
}

/**
 * 規則全是固定閾值的算術，沒有語言模型：同一組數字永遠得到同一張卡。
 * 分數是我們算的，不是 CoinGecko 的欄位（畫面上會講明）。
 */
export function score(input: XrayInput, market = "CoinGecko API", permissions = "Solana RPC"): Score {
	const checks: Check[] = [];
	const add = (id: string, level: Level, title: string, detail: string, source: string): void => {
		checks.push({ id, level, title, detail, source });
	};

	// 1. 鏈上的權限：正常是自己讀 mint 帳戶；RPC 沒回的時候用 CoinGecko 記的兩個欄位（卡上寫明）
	if (input.mintRevoked === false) add("mint-authority", "red", "Mint authority is still active", "The token owner can print more units at any time. Supply is not capped.", permissions);
	else if (input.mintRevoked === true) add("mint-authority", "green", "Mint authority is revoked", "Nobody can print more units.", permissions);
	if (input.freezeRevoked === false) add("freeze-authority", "amber", "Freeze authority is still active", "The token owner can freeze your balance.", permissions);
	else if (input.freezeRevoked === true) add("freeze-authority", "green", "Freeze authority is revoked", "Nobody can freeze your balance.", permissions);

	// 2. 流動性跟成交
	if (input.liquidityUsd !== null) {
		if (input.liquidityUsd < 10_000) add("liquidity", "red", `Only ${usd(input.liquidityUsd)} of liquidity`, "In the largest pool. Selling back may move the price hard, or fail.", market);
		else if (input.liquidityUsd < 50_000) add("liquidity", "amber", `${usd(input.liquidityUsd)} of liquidity`, "Thin. A few thousand dollars moves the price.", market);
		else add("liquidity", "green", `${usd(input.liquidityUsd)} of liquidity`, "Enough for most retail sizes.", market);
	}
	if (input.volume24hUsd !== null && input.volume24hUsd < 5_000) add("volume", "amber", `Only ${usd(input.volume24hUsd)} traded in 24h`, "Hard to exit when nobody is trading.", market);
	if (input.buys24h !== null && input.sells24h !== null && input.sells24h >= 5 * Math.max(1, input.buys24h) && input.sells24h >= 20)
		add("pressure", "amber", `${num(input.sells24h)} sells vs ${num(input.buys24h)} buys in 24h`, "Holders are leaving.", market);
	if (input.poolAgeHours !== null && input.poolAgeHours < 24) add("age", "amber", `Pool is ${age(input.poolAgeHours)} old`, "New pools carry the highest risk of abandonment.", market);
	if (input.gtScore !== null && input.gtScore < 35) add("gt-score", "amber", `GeckoTerminal score ${Math.round(input.gtScore)}/100`, "Their composite trust score is low.", market);

	// 3. 你這一筆的真實成本：對你的量來說，比成交前的市場價貴多少。沒有 Jupiter 的衝擊、也沒有上市價可以比，就不知道，不發綠燈。
	const impact = input.priceImpactPct;
	const overhead = input.overheadPct;
	const figure = costFigure(overhead, impact);
	if (input.amountUsd > 0) {
		if (!figure) {
			add("cost", "unknown", "Could not price this trade against the market", "Jupiter gave no price impact and there is no market price to compare with.", "Jupiter Quote API");
		} else {
			const title = `Buying ${usd(input.amountUsd)} costs ~${pct(figure.pct)} over the market price`;
			// 報價跟上市的價格差得多的時候，在說明裡講清楚是差多少、往哪邊差
			const listed = overhead === null ? "" : overhead >= 3 ? `; the route is ${pct(overhead)} above the listed price` : overhead <= -3 ? `; the quote lands ${pct(-overhead)} below the listed price, so that listing may be stale` : "";
			const quiet = figure.pct < 0.5 && listed === "";
			const detail = figure.basis === "listed" ? "Compared with the listed price; Jupiter gave no price-impact estimate." : quiet ? "Close to the market price." : `Your own size moves the pool by ${pct(figure.pct)} (Jupiter's estimate)${listed}.`;
			if (figure.pct >= 10) add("cost", "red", title, detail, "Jupiter Quote API");
			else if (figure.pct >= 3) add("cost", "amber", title, detail, "Jupiter Quote API");
			else add("cost", "green", title, detail, "Jupiter Quote API");
		}
		// 路線比上市的價格貴百分之三以上，自己的量卻沒有推動那麼多：是報價本身貴，或上市的價格過期。單獨一條講清楚。
		if (overhead !== null && overhead >= 3 && (impact === null || Math.max(0, impact) < 3)) {
			const why = impact === null ? "Jupiter gave no price impact, so this is the only comparison." : "Your own size barely moves the pool, so the route itself is expensive, or the listing is out of date.";
			add("listed-price", overhead >= 10 ? "red" : "amber", `The route is ${pct(overhead)} above the listed price`, why, "Jupiter Quote API");
		}
	}

	// 4. Analyst 方案才有的那一條：持有集中。CoinGecko 在 Solana 上沒有記流動性事件，所以沒有抽池那一條
	if (input.top10SharePct !== null) {
		if (input.top10SharePct >= 80) add("concentration", "red", `Top 10 wallets hold ${pct(input.top10SharePct)}`, "A handful of wallets can sell on you at once.", "CoinGecko API (Analyst)");
		else if (input.top10SharePct >= 50) add("concentration", "amber", `Top 10 wallets hold ${pct(input.top10SharePct)}`, "Concentrated. Watch those wallets.", "CoinGecko API (Analyst)");
		else add("concentration", "green", `Top 10 wallets hold ${pct(input.top10SharePct)}`, "Spread across many holders.", "CoinGecko API (Analyst)");
	}

	const passed = checks.filter((check) => check.level === "green").length;
	const worst = (["red", "amber"] as const).find((level) => checks.some((check) => check.level === level));
	// 綠燈要關鍵的幾條都在而且都綠：兩個權限、流動性、這一筆的成本，還有持有集中（有跟 Analyst 要的時候）。少任何一條就不發綠燈。
	const isGreen = (id: string): boolean => checks.some((check) => check.id === id && check.level === "green");
	const complete = isGreen("mint-authority") && isGreen("freeze-authority") && isGreen("liquidity") && isGreen("cost") && (!input.holdersExpected || isGreen("concentration"));
	const verdict: Level = worst ?? (complete ? "green" : "unknown");
	return { checks, verdict, passed };
}
