<script setup lang="ts">
// 主畫面編排：同步網址參數、400ms 防抖查詢、AbortController 取消舊請求、串接錢包與持股清單。
import { onMounted, onUnmounted, ref } from "vue";
import type { Holding, XrayReport } from "@shared/types";
import { fetchHoldings, fetchXray, isAbortError } from "@/api";
import Holdings from "@/components/Holdings.vue";
import WalletButton from "@/components/WalletButton.vue";
import XrayCard from "@/components/XrayCard.vue";
import XrayForm from "@/components/XrayForm.vue";
import { clampUsd, isSolanaAddress } from "@/format";
import { connectWallet, disconnectWallet, type SolanaWalletProvider } from "@/wallet";

const SKELETON_ROWS = ["h-10", "h-16", "h-12"] as const;

const mint = ref("");
const usd = ref(500);
const pageUrl = ref("");
const report = ref<XrayReport | null>(null);
const loading = ref(false);
const apiError = ref("");

const walletProvider = ref<SolanaWalletProvider | null>(null);
const walletAddress = ref<string | null>(null);
const walletBusy = ref(false);
const walletMessage = ref("");
const holdings = ref<Holding[]>([]);
const holdingsLoading = ref(false);
const holdingsError = ref("");

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let xrayAbort: AbortController | null = null;
let holdingsAbort: AbortController | null = null;

function clearDebounce(): void {
	if (!debounceTimer) return;
	clearTimeout(debounceTimer);
	debounceTimer = null;
}

function syncUrl(targetMint: string, targetUsd: number): void {
	const search = `?mint=${encodeURIComponent(targetMint)}&usd=${targetUsd}`;
	try {
		window.history.replaceState(null, "", `${window.location.pathname}${search}${window.location.hash}`);
	} catch {
		// 無法改寫網址的環境略過。
	}
	pageUrl.value = window.location.href;
}

async function runXray(rawMint: string, rawUsd: number): Promise<void> {
	const cleanMint = rawMint.trim();
	const amount = clampUsd(rawUsd);
	if (!isSolanaAddress(cleanMint)) return;

	xrayAbort?.abort();
	const controller = new AbortController();
	xrayAbort = controller;
	syncUrl(cleanMint, amount);
	loading.value = true;
	apiError.value = "";
	report.value = null;

	try {
		const res = await fetchXray(cleanMint, amount, controller.signal);
		if (controller.signal.aborted) return;
		if (res.ok) report.value = res;
		else apiError.value = res.error;
	} catch (err) {
		if (!isAbortError(err) && !controller.signal.aborted) {
			apiError.value = "Could not reach SwapXray right now. Check your connection and try again.";
		}
	} finally {
		if (!controller.signal.aborted) loading.value = false;
	}
}

function scheduleXray(nextMint: string, nextUsd: number): void {
	mint.value = nextMint;
	usd.value = clampUsd(nextUsd);
	clearDebounce();
	// 代幣或金額一改，舊的那張卡就不是這一筆的了：先收起來，不要讓上一個代幣的綠燈留在畫面上
	xrayAbort?.abort();
	report.value = null;
	apiError.value = "";
	if (!isSolanaAddress(nextMint)) {
		loading.value = false;
		return;
	}
	debounceTimer = setTimeout(() => {
		debounceTimer = null;
		void runXray(mint.value, usd.value);
	}, 400);
}

async function loadHoldings(owner: string): Promise<void> {
	holdingsAbort?.abort();
	const controller = new AbortController();
	holdingsAbort = controller;
	holdingsLoading.value = true;
	holdingsError.value = "";

	try {
		const res = await fetchHoldings(owner, controller.signal);
		if (controller.signal.aborted) return;
		if (res.ok) holdings.value = res.tokens;
		else {
			holdings.value = [];
			holdingsError.value = res.error;
		}
	} catch (err) {
		if (!isAbortError(err) && !controller.signal.aborted) {
			holdingsError.value = "Could not read that wallet right now. Try again in a moment.";
		}
	} finally {
		if (!controller.signal.aborted) holdingsLoading.value = false;
	}
}

async function onConnectWallet(): Promise<void> {
	walletBusy.value = true;
	walletMessage.value = "";
	const res = await connectWallet();
	walletBusy.value = false;
	if (!res.ok) {
		walletMessage.value = res.error;
		return;
	}
	walletProvider.value = res.provider;
	walletAddress.value = res.address;
	void loadHoldings(res.address);
}

async function onDisconnectWallet(): Promise<void> {
	holdingsAbort?.abort();
	await disconnectWallet(walletProvider.value);
	walletProvider.value = null;
	walletAddress.value = null;
	walletMessage.value = "";
	holdings.value = [];
	holdingsLoading.value = false;
	holdingsError.value = "";
}

function submitNow(targetMint: string): void {
	clearDebounce();
	mint.value = targetMint;
	void runXray(targetMint, usd.value);
}

onMounted(() => {
	pageUrl.value = window.location.href;
	const params = new URLSearchParams(window.location.search);
	const rawUsd = params.get("usd");
	if (rawUsd && Number.isFinite(Number(rawUsd))) usd.value = clampUsd(Number(rawUsd));
	const rawMint = params.get("mint")?.trim() ?? "";
	if (rawMint) {
		mint.value = rawMint;
		if (isSolanaAddress(rawMint)) void runXray(rawMint, usd.value);
	}
});

onUnmounted(() => {
	clearDebounce();
	xrayAbort?.abort();
	holdingsAbort?.abort();
});
</script>

<template>
	<div class="min-h-screen bg-canvas text-ink">
		<main class="mx-auto max-w-xl space-y-4 px-4 py-5 sm:py-8">
			<header class="space-y-2">
				<div class="flex items-start justify-between gap-3">
					<div class="min-w-0">
						<h1 class="text-xl font-bold tracking-tight text-ink sm:text-2xl">SwapXray</h1>
						<p class="mt-0.5 text-sm text-ink-muted">See the true cost before you swap</p>
					</div>
					<WalletButton :address="walletAddress" :busy="walletBusy" @connect="onConnectWallet" @disconnect="onDisconnectWallet" />
				</div>
				<p v-if="walletMessage" role="status" class="rounded-lg border border-border bg-subtle px-3 py-2 text-sm text-ink-muted">{{ walletMessage }}</p>
			</header>
			<XrayForm :mint="mint" :usd="usd" :busy="loading" @update:mint="scheduleXray($event, usd)" @update:usd="scheduleXray(mint, $event)" @submit="submitNow(mint)" />
			<Holdings v-if="walletAddress" :tokens="holdings" :loading="holdingsLoading" :error="holdingsError" :active-mint="mint.trim()" @select="submitNow" @retry="walletAddress && loadHoldings(walletAddress)" />
			<section aria-live="polite" :aria-busy="loading ? 'true' : 'false'" class="space-y-4">
				<div v-if="loading" role="status" class="rounded-xl border border-border bg-surface p-4 sm:p-5">
					<p class="text-sm font-medium text-ink-muted">X-raying…</p>
					<div class="mt-3 space-y-2.5" aria-hidden="true">
						<div v-for="cls in SKELETON_ROWS" :key="cls" :class="cls" class="rounded-lg bg-subtle" />
					</div>
				</div>
				<div v-else-if="apiError" role="alert" class="rounded-xl border border-signal-red-border bg-signal-red-bg p-4 text-sm text-signal-red">{{ apiError }}</div>
				<XrayCard v-else-if="report" :report="report" :page-url="pageUrl" />
				<p v-else class="px-1 text-center text-sm text-ink-soft">Paste any Solana token address above, or connect your wallet to pick one you hold.</p>
			</section>
		</main>
	</div>
</template>
