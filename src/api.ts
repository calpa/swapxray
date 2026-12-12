// 呼叫 /api/xray 與 /api/holdings 的包裝，所有外部 JSON 都先當 unknown 檢查過再用。
import type { Check, CostLine, Holding, Holdings, Level, MarketInfo, TokenInfo, XrayError, XrayReport } from "@shared/types";
import { clampUsd } from "@/format";

export type XrayResult = XrayReport | XrayError;
export type HoldingsResult = Holdings | XrayError;

const LEVELS: readonly Level[] = ["red", "amber", "green", "unknown"];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isOptStr = (v: unknown): v is string | null => v === null || isStr(v);
const isOptNum = (v: unknown): v is number | null => v === null || isNum(v);
const isLevel = (v: unknown): v is Level => isStr(v) && (LEVELS as readonly string[]).includes(v);

function isCheck(v: unknown): v is Check {
	return isRecord(v) && isStr(v.id) && isLevel(v.level) && isStr(v.title) && isStr(v.detail) && isStr(v.source);
}

function isTokenInfo(v: unknown): v is TokenInfo {
	return isRecord(v) && isStr(v.name) && isStr(v.symbol) && isOptNum(v.decimals) && isOptStr(v.imageUrl);
}

function isMarketInfo(v: unknown): v is MarketInfo {
	return (
		isRecord(v) &&
		isOptNum(v.priceUsd) &&
		isOptNum(v.liquidityUsd) &&
		isOptNum(v.volume24hUsd) &&
		isOptNum(v.buys24h) &&
		isOptNum(v.sells24h) &&
		isOptNum(v.gtScore) &&
		isOptStr(v.poolCreatedAt)
	);
}

function isCostLine(v: unknown): v is CostLine {
	return isRecord(v) && isNum(v.amountUsd) && isOptNum(v.expectedTokens) && isNum(v.quotedTokens) && isOptNum(v.overheadPct) && isOptNum(v.priceImpactPct) && (v.effectivePct === undefined || isNum(v.effectivePct));
}

function isSourceRef(v: unknown): v is { name: string; url: string } {
	return isRecord(v) && isStr(v.name) && isStr(v.url);
}

function isXrayError(v: unknown): v is XrayError {
	return isRecord(v) && v.ok === false && isStr(v.error) && (v.hint === undefined || isStr(v.hint));
}

function isXrayReport(v: unknown): v is XrayReport {
	return (
		isRecord(v) &&
		v.ok === true &&
		isStr(v.mint) &&
		(v.token === null || isTokenInfo(v.token)) &&
		isNum(v.amountUsd) &&
		isMarketInfo(v.market) &&
		isOptStr(v.marketSource) &&
		Array.isArray(v.checks) &&
		v.checks.every(isCheck) &&
		isLevel(v.verdict) &&
		isNum(v.passed) &&
		(v.cost === null || isCostLine(v.cost)) &&
		Array.isArray(v.degraded) &&
		v.degraded.every(isStr) &&
		Array.isArray(v.sources) &&
		v.sources.every(isSourceRef) &&
		isStr(v.fetchedAt) &&
		isNum(v.timingMs)
	);
}

function isHolding(v: unknown): v is Holding {
	return isRecord(v) && isStr(v.mint) && isNum(v.amount) && isNum(v.decimals) && isStr(v.name) && isStr(v.symbol) && isOptStr(v.imageUrl);
}

function isHoldings(v: unknown): v is Holdings {
	return (
		isRecord(v) &&
		v.ok === true &&
		isStr(v.owner) &&
		Array.isArray(v.tokens) &&
		v.tokens.every(isHolding) &&
		Array.isArray(v.degraded) &&
		v.degraded.every(isStr) &&
		isStr(v.fetchedAt)
	);
}

/** 判斷錯誤是否為 AbortController 取消請求所致。 */
export function isAbortError(err: unknown): boolean {
	return err instanceof DOMException ? err.name === "AbortError" : isRecord(err) && err.name === "AbortError";
}

/** 查詢單一代幣的體檢報告。 */
export async function fetchXray(mint: string, usd: number, signal?: AbortSignal): Promise<XrayResult> {
	const url = `/api/xray?mint=${encodeURIComponent(mint.trim())}&usd=${clampUsd(usd)}`;
	let res: Response;
	try {
		res = await fetch(url, { signal });
	} catch (err) {
		if (isAbortError(err)) throw err;
		return { ok: false, error: "Could not reach SwapXray right now. Check your connection and try again." };
	}

	let body: unknown;
	try {
		body = await res.json();
	} catch {
		return { ok: false, error: "SwapXray sent back an unreadable response. Please try again." };
	}

	if (isXrayError(body)) return body;
	if (res.ok && isXrayReport(body)) return body;
	return { ok: false, error: "SwapXray sent back an unexpected response. Please try again." };
}

/** 查詢錢包持有的 SPL 代幣清單。 */
export async function fetchHoldings(owner: string, signal?: AbortSignal): Promise<HoldingsResult> {
	const url = `/api/holdings?owner=${encodeURIComponent(owner.trim())}`;
	let res: Response;
	try {
		res = await fetch(url, { signal });
	} catch (err) {
		if (isAbortError(err)) throw err;
		return { ok: false, error: "Could not read that wallet right now. Try again in a moment." };
	}

	if (res.status === 502) {
		return { ok: false, error: "Could not read that wallet right now. Paste a token address instead, or try again later." };
	}

	let body: unknown;
	try {
		body = await res.json();
	} catch {
		return { ok: false, error: "Could not read that wallet right now. Try again in a moment." };
	}

	if (isXrayError(body)) return body;
	if (res.ok && isHoldings(body)) return body;
	return { ok: false, error: "Could not read that wallet right now. Try again in a moment." };
}
