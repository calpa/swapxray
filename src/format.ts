// 金額、數量、池子年齡、網址與總結文字的格式化工具。
import type { CostLine, Level, XrayReport } from "@shared/types";

const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const APP_ORIGIN = "https://swapxray.calpa.me";

/** 檢查字串是否符合 Solana base58 位址格式（32 到 44 字元）。 */
export function isSolanaAddress(value: string): boolean {
	return SOLANA_ADDRESS_RE.test(value.trim());
}

/** 你這一筆真正的成本（比上市場價貴百分之幾）。Worker 算好放在 effectivePct；舊的回應沒有這個欄位時，只用溢價。不顯示負數。 */
export function effectiveCostPct(cost: CostLine): number {
	return Math.max(0, cost.effectivePct ?? cost.overheadPct ?? 0);
}

/** 限制購買金額在 API 允許的 1 到 100,000 USD 範圍內。 */
export function clampUsd(value: number): number {
	if (!Number.isFinite(value)) return 500;
	return Math.min(100_000, Math.max(1, Math.round(value)));
}

/** 格式化整數美元金額，例如 $500、$1,000。 */
export function formatUsd(amount: number): string {
	return `$${Math.round(amount).toLocaleString("en-US")}`;
}

/** 格式化三位有效數字，去掉尾端多餘的 0。 */
function formatThreeDigits(value: number): string {
	const sign = value < 0 ? "-" : "";
	const abs = Math.abs(value);
	if (abs >= 100) return `${sign}${Math.round(abs)}`;
	if (abs >= 10) return `${sign}${Number(abs.toFixed(1))}`;
	return `${sign}${Number(abs.toFixed(2))}`;
}

/** 格式化精簡美元金額，適合市場數據列，例如 $6,840、$37.2K、$1.45M。 */
export function formatCompactUsd(amount: number): string {
	if (amount >= 1e9) return `$${formatThreeDigits(amount / 1e9)}B`;
	if (amount >= 1e6) return `$${formatThreeDigits(amount / 1e6)}M`;
	if (amount >= 1e4) return `$${formatThreeDigits(amount / 1e3)}K`;
	return formatUsd(amount);
}

/** 格式化代幣數量或交易筆數（縮寫或科學記號），例如 2.63M、33.1M、1.49M。 */
export function formatCompactNumber(value: number): string {
	const abs = Math.abs(value);
	if (abs === 0) return "0";
	if (abs >= 1e15) return value.toExponential(2);
	if (abs >= 1e12) return `${formatThreeDigits(value / 1e12)}T`;
	if (abs >= 1e9) return `${formatThreeDigits(value / 1e9)}B`;
	if (abs >= 1e6) return `${formatThreeDigits(value / 1e6)}M`;
	if (abs >= 1e3) return `${formatThreeDigits(value / 1e3)}K`;
	if (abs >= 1) return Number(value.toFixed(2)).toString();
	if (abs >= 0.0001) return Number(value.toFixed(4)).toString();
	return value.toExponential(2);
}

/** 格式化百分比；clampZero 為 true 時，負值一律顯示 0.0%。 */
export function formatPct(value: number, clampZero = false): string {
	if (!Number.isFinite(value)) return "0.0%";
	if (clampZero && value <= 0) return "0.0%";
	if (value === 0) return "0.0%";
	const abs = Math.abs(value);
	return `${abs < 1 ? value.toFixed(2) : value.toFixed(1)}%`;
}

/** 縮短位址顯示，例如 DezX…B263。 */
export function shortAddress(address: string, head = 4, tail = 4): string {
	const clean = address.trim();
	if (clean.length <= head + tail + 1) return clean;
	return `${clean.slice(0, head)}…${clean.slice(-tail)}`;
}

/** 將池子建立時間換算為口語年齡，例如 3 hours old、5 days old。 */
export function formatPoolAge(iso: string | null, nowMs = Date.now()): string | null {
	if (!iso) return null;
	const createdMs = Date.parse(iso);
	if (Number.isNaN(createdMs)) return null;
	const diffMs = Math.max(0, nowMs - createdMs);
	const minutes = Math.floor(diffMs / 60_000);
	if (minutes < 1) return "under 1 minute old";
	if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} old`;
	const hours = Math.floor(diffMs / 3_600_000);
	if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} old`;
	const days = Math.floor(hours / 24);
	if (days < 365) return `${days} ${days === 1 ? "day" : "days"} old`;
	const years = Math.floor(days / 365);
	return `${years} ${years === 1 ? "year" : "years"} old`;
}

/** 燈號對應的畫面文字標籤。 */
export function verdictLabel(level: Level): string {
	switch (level) {
		case "red":
			return "RED LIGHT";
		case "amber":
			return "YELLOW LIGHT";
		case "green":
			return "GREEN LIGHT";
		case "unknown":
			return "NOT SURE";
	}
}

/** 產生一到兩句白話總結：優先挑紅燈，再挑黃燈，最多兩條。 */
export function summarizeReport(report: XrayReport): string {
	if (report.verdict === "unknown") {
		return "Some sources did not answer, so there is no verdict.";
	}
	if (report.verdict === "green") {
		return `Nothing alarming for a ${formatUsd(report.amountUsd)} buy.`;
	}
	const reds = report.checks.filter((check) => check.level === "red");
	const ambers = report.checks.filter((check) => check.level === "amber");
	const worst = [...reds, ...ambers].slice(0, 2);
	if (worst.length === 0) {
		return `Check the details below for a ${formatUsd(report.amountUsd)} buy.`;
	}
	return worst.map((check) => `${check.title.replace(/\.$/, "")}.`).join(" ");
}

/** 產生 Solana Action（Blink）的完整網址。 */
export function blinkActionUrl(mint: string, usd: number): string {
	return `${APP_ORIGIN}/api/actions/xray?mint=${encodeURIComponent(mint)}&usd=${clampUsd(usd)}`;
}

/** 產生分享到 X 的 intent 網址。 */
export function shareOnXUrl(report: XrayReport, pageUrl: string): string {
	const name = report.token?.symbol || report.token?.name || shortAddress(report.mint, 6, 4);
	const text = `${verdictLabel(report.verdict)} for ${name} (${formatUsd(report.amountUsd)} buy): ${summarizeReport(report)}`;
	return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(pageUrl)}`;
}
