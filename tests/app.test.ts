// 前端整合測試：用真實 API 樣本驗證紅綠燈、錯誤提示、網址參數、格式檢查與錢包持股點選。
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Holdings, XrayError, XrayReport } from "@shared/types";
import App from "@/App.vue";
import errorSample from "./fixtures/error.json";
import greenSample from "./fixtures/green.json";
import redSample from "./fixtures/red.json";

const redReport = redSample as XrayReport;
const greenReport = greenSample as XrayReport;
const errorBody = errorSample as XrayError;
const OWNER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

const jsonRes = (body: unknown, status = 200): Response =>
	new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const setUrl = (path: string): void => {
	window.history.replaceState(null, "", path);
};

describe("SwapXray 前端", () => {
	beforeEach(() => {
		setUrl("/");
		delete window.phantom;
		delete window.solflare;
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it("紅燈樣本：顯示 RED LIGHT、每條檢查標題、真實成本與三句免責聲明", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => jsonRes(redReport)));
		setUrl(`/?mint=${redReport.mint}&usd=500`);

		const wrapper = mount(App);
		await flushPromises();
		const text = wrapper.text();

		expect(text).toContain("RED LIGHT");
		for (const check of redReport.checks) expect(text).toContain(check.title);
		expect(text).toContain("Your cost");
		// 卡上大的那個數字是這一筆的成本（樣本裡的 effectivePct，正常是 Jupiter 對你的量估的價格衝擊），說明裡也有衝擊的數字
		const cost = redReport.cost!;
		expect(text).toContain(`${cost.effectivePct!.toFixed(1)}%`);
		expect(text).toContain(`${cost.priceImpactPct!.toFixed(1)}%`);
		expect(text).toContain("Data powered by");
		const attribution = wrapper.find('a[href="https://www.coingecko.com/en/api/"]');
		expect(attribution.exists()).toBe(true);
		expect(attribution.find('img[src="/brand/coingecko-api-lockup.svg"]').exists()).toBe(true);
		expect(text).toContain("not CoinGecko fields");
		expect(text).toContain("Not financial advice");
	});

	it("綠燈樣本：顯示 GREEN LIGHT；成本是比上市場價貴多少，比上市場價便宜的時候顯示 0.0%", async () => {
		const greenWithCost: XrayReport = {
			...greenReport,
			cost: { amountUsd: 500, expectedTokens: 25_000_000, quotedTokens: 24_875_000, overheadPct: 0.5, priceImpactPct: 0.12 },
		};
		setUrl(`/?mint=${greenReport.mint}&usd=500`);
		vi.stubGlobal("fetch", vi.fn(async () => jsonRes(greenWithCost)));
		const costWrapper = mount(App);
		await flushPromises();
		expect(costWrapper.text()).toContain("GREEN LIGHT");
		expect(costWrapper.text()).toContain("Your cost");
		expect(costWrapper.text()).toContain("0.50%");
		expect(costWrapper.text()).toContain("25M");

		const negCost: XrayReport = { ...greenReport, cost: { ...greenWithCost.cost!, overheadPct: -3.5 } };
		vi.stubGlobal("fetch", vi.fn(async () => jsonRes(negCost)));
		const negWrapper = mount(App);
		await flushPromises();
		expect(negWrapper.text()).toMatch(/0(?:\.0+)?%\s*over the market price/);

		// 樣本本身：卡上的數字就是樣本的 effectivePct，而且不寫負數
		vi.stubGlobal("fetch", vi.fn(async () => jsonRes(greenReport)));
		const rawWrapper = mount(App);
		await flushPromises();
		const shown = greenReport.cost!.effectivePct!;
		expect(rawWrapper.text()).toContain("GREEN LIGHT");
		expect(rawWrapper.text()).toContain(`${Math.abs(shown) < 1 ? shown.toFixed(2) : shown.toFixed(1)}% over the market price`);
		expect(rawWrapper.text()).not.toMatch(/-\d+\.\d+%\s*over the market price/);
	});

	it("錯誤樣本：role=alert 顯示錯誤訊息", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => jsonRes(errorBody, 400)));
		setUrl(`/?mint=${redReport.mint}&usd=500`);

		const wrapper = mount(App);
		await flushPromises();
		const alert = wrapper.find('[role="alert"]');
		expect(alert.exists()).toBe(true);
		expect(alert.text()).toContain(errorBody.error);
	});

	it("進來帶 ?mint=…&usd=1000 時自動查詢並帶入參數", async () => {
		const fetchMock = vi.fn(async (_input: string | URL | Request) => jsonRes({ ...greenReport, amountUsd: 1000 }));
		vi.stubGlobal("fetch", fetchMock);
		setUrl(`/?mint=${greenReport.mint}&usd=1000`);

		mount(App);
		await flushPromises();
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const url = String(fetchMock.mock.calls[0]?.[0] ?? "");
		expect(url).toContain(`/api/xray?mint=${greenReport.mint}`);
		expect(url).toContain("usd=1000");
	});

	it("位址格式不對時不打 API 並在欄位下提示", async () => {
		vi.useFakeTimers();
		const fetchMock = vi.fn(async () => jsonRes(greenReport));
		vi.stubGlobal("fetch", fetchMock);

		const wrapper = mount(App);
		await wrapper.find("#token-mint").setValue("not-a-valid-solana-mint");
		await wrapper.find("form").trigger("submit");
		vi.advanceTimersByTime(600);
		await flushPromises();

		expect(fetchMock).not.toHaveBeenCalled();
		expect(wrapper.find("#mint-hint").text()).toContain("Solana token address");
	});

	it("連接錢包後列出持股，點擊其中一個代幣即查詢 /api/xray", async () => {
		const holdingsBody: Holdings = {
			ok: true,
			owner: OWNER,
			degraded: [],
			fetchedAt: "2026-12-12T02:00:00.000Z",
			tokens: [
				{ mint: redReport.mint, amount: 12_500, decimals: 6, name: "mayaworld", symbol: "MAYA", imageUrl: null },
				{ mint: greenReport.mint, amount: 2_630_000, decimals: 5, name: "Bonk", symbol: "Bonk", imageUrl: null },
			],
		};
		window.phantom = {
			solana: {
				publicKey: null,
				connect: vi.fn(async () => ({ publicKey: { toBase58: () => OWNER, toString: () => OWNER } })),
				disconnect: vi.fn(async () => undefined),
			},
		};
		const fetchMock = vi.fn(async (input: string | URL | Request) => {
			const url = String(input);
			if (url.startsWith("/api/holdings")) return jsonRes(holdingsBody);
			return jsonRes(url.includes(redReport.mint) ? redReport : greenReport);
		});
		vi.stubGlobal("fetch", fetchMock);

		const wrapper = mount(App);
		await wrapper.findAll("button").find((b) => b.text().includes("Connect wallet"))!.trigger("click");
		await flushPromises();
		expect(wrapper.text()).toContain("7xKX…gAsU");
		expect(wrapper.text()).toContain("Pick a token you hold");
		expect(wrapper.text()).toContain("2.63M");

		await wrapper.findAll("button").find((b) => b.text().includes("MAYA"))!.trigger("click");
		await flushPromises();
		const urls = fetchMock.mock.calls.map((c) => String(c[0]));
		expect(urls.some((u) => u.includes(`/api/holdings?owner=${OWNER}`))).toBe(true);
		expect(urls.some((u) => u.includes(`/api/xray?mint=${redReport.mint}`))).toBe(true);
		expect(wrapper.text()).toContain("RED LIGHT");
	});

	it("未安裝錢包時顯示提示，holdings 回 502 時顯示友善錯誤", async () => {
		const wrapper = mount(App);
		const connectBtn = () => wrapper.findAll("button").find((b) => b.text().includes("Connect wallet"))!;
		await connectBtn().trigger("click");
		await flushPromises();
		expect(wrapper.text()).toContain("No Solana wallet found in this browser. You can paste a token address instead.");

		window.solflare = {
			publicKey: { toBase58: () => OWNER, toString: () => OWNER },
			connect: vi.fn(async () => undefined),
		};
		vi.stubGlobal("fetch", vi.fn(async () => jsonRes({ ok: false, error: "RPC down" }, 502)));
		await connectBtn().trigger("click");
		await flushPromises();
		expect(wrapper.text()).toContain("Could not read that wallet right now. Paste a token address instead, or try again later.");
	});
});
