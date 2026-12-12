// 跟前端共用的型別。Worker 回傳的形狀就是這裡寫的，前端的測試拿假資料對著它寫。

/** 紅燈：別換。黃燈：想清楚。綠燈：這一筆看起來正常。unknown：該看的那幾個來源沒有回。 */
export type Level = "red" | "amber" | "green" | "unknown";

/** 一條規則的結果。source 寫這個判斷是看哪一個來源，畫面上攤給使用者看。 */
export interface Check {
	id: string;
	level: Level;
	title: string;
	detail: string;
	source: string;
}

export interface TokenInfo {
	name: string;
	symbol: string;
	/** null：鏈上跟市場資料都沒記到小位數 */
	decimals: number | null;
	imageUrl: string | null;
}

export interface MarketInfo {
	priceUsd: number | null;
	liquidityUsd: number | null;
	volume24hUsd: number | null;
	buys24h: number | null;
	sells24h: number | null;
	gtScore: number | null;
	poolCreatedAt: string | null;
}

/**
 * 「你這一筆的真實成本」。
 * effectivePct 是卡上那個大數字，跟規則同一個算式：Jupiter 對你的量估的價格衝擊（priceImpactPct），沒有的時候才是報價比上市的價格貴多少（overheadPct）。
 */
export interface CostLine {
	amountUsd: number;
	/** 按上市的價格應該拿到幾個代幣。沒有上市價的時候是 null */
	expectedTokens: number | null;
	quotedTokens: number;
	/** 報價比上市的價格貴百分之幾（負的表示比上市價便宜）。沒有上市價的時候是 null */
	overheadPct: number | null;
	priceImpactPct: number | null;
	effectivePct?: number;
	/** effectivePct 是哪一個來的：impact 或 listed */
	basis?: "impact" | "listed";
}

export interface XrayReport {
	ok: true;
	mint: string;
	token: TokenInfo | null;
	amountUsd: number;
	market: MarketInfo;
	/** 市場數字是誰回的。正常是 CoinGecko API；它沒回的時候換人，畫面上會寫明 */
	marketSource: string | null;
	checks: Check[];
	verdict: Level;
	/** 綠燈的條數 */
	passed: number;
	cost: CostLine | null;
	/** 哪幾個來源沒有回，或是這個方案拿不到（Analyst 專屬） */
	degraded: string[];
	sources: { name: string; url: string }[];
	fetchedAt: string;
	timingMs: number;
}

/** 連了錢包以後，這個地址持有的 SPL 代幣（舊的 Token 跟 Token-2022 都算） */
export interface Holding {
	mint: string;
	/** 使用者看到的數量（已經除過小位數） */
	amount: number;
	decimals: number;
	name: string;
	symbol: string;
	imageUrl: string | null;
}

export interface Holdings {
	ok: true;
	owner: string;
	tokens: Holding[];
	degraded: string[];
	fetchedAt: string;
}

export interface XrayError {
	ok: false;
	error: string;
	hint?: string;
}
