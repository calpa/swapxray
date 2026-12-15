<script setup lang="ts">
// 單一代幣體檢卡：燈號、摘要、真實成本、逐條檢查、市場數據、分享與免責聲明。
import { computed, onUnmounted, ref, watch } from "vue";
import type { Level, XrayReport } from "@shared/types";
import { blinkActionUrl, effectiveCostPct, formatCompactNumber, formatCompactUsd, formatPct, formatPoolAge, formatUsd, shareOnXUrl, shortAddress, summarizeReport, verdictLabel } from "@/format";

const props = defineProps<{
	report: XrayReport;
	pageUrl: string;
}>();

const BANNER: Record<Level, { box: string; dot: string }> = {
	red: { box: "border-signal-red-border bg-signal-red-bg text-signal-red", dot: "bg-signal-red-dot" },
	amber: { box: "border-signal-amber-border bg-signal-amber-bg text-signal-amber", dot: "bg-signal-amber-dot" },
	green: { box: "border-signal-green-border bg-signal-green-bg text-signal-green", dot: "bg-signal-green-dot" },
	unknown: { box: "border-signal-unknown-border bg-signal-unknown-bg text-signal-unknown", dot: "bg-signal-unknown-dot" },
};
const ICON_TONE: Record<Level, string> = {
	red: "text-signal-red",
	amber: "text-signal-amber",
	green: "text-signal-green",
	unknown: "text-signal-unknown",
};

const imgFailed = ref(false);
const copied = ref<"" | "link" | "blink">("");
let copyTimer: ReturnType<typeof setTimeout> | null = null;

watch(() => props.report.mint, () => { imgFailed.value = false; });
onUnmounted(() => { if (copyTimer) clearTimeout(copyTimer); });

const banner = computed(() => BANNER[props.report.verdict]);
const label = computed(() => verdictLabel(props.report.verdict));
const summary = computed(() => summarizeReport(props.report));
const tokenTitle = computed(() => props.report.token?.name || props.report.token?.symbol || shortAddress(props.report.mint, 6, 4));
const tokenMeta = computed(() => {
	const sym = props.report.token?.symbol?.trim() ?? "";
	const name = props.report.token?.name?.trim() ?? "";
	const short = shortAddress(props.report.mint, 4, 4);
	return sym && sym.toLowerCase() !== name.toLowerCase() ? `${sym} · ${short}` : short;
});
const tokenUnit = computed(() => {
	const sym = props.report.token?.symbol?.trim();
	return sym && sym.length <= 12 ? ` ${sym}` : " tokens";
});

const marketStats = computed(() => {
	const m = props.report.market;
	const items: { label: string; value: string }[] = [];
	if (m.liquidityUsd !== null) items.push({ label: "Liquidity", value: formatCompactUsd(m.liquidityUsd) });
	if (m.volume24hUsd !== null) items.push({ label: "24h volume", value: formatCompactUsd(m.volume24hUsd) });
	if (m.buys24h !== null && m.sells24h !== null) {
		items.push({ label: "24h buys / sells", value: `${formatCompactNumber(m.buys24h)} / ${formatCompactNumber(m.sells24h)}` });
	}
	const age = formatPoolAge(m.poolCreatedAt);
	if (age) items.push({ label: "Pool age", value: age });
	return items;
});

const actionUrl = computed(() => blinkActionUrl(props.report.mint, props.report.amountUsd));
const xUrl = computed(() => shareOnXUrl(props.report, props.pageUrl));

async function copyText(kind: "link" | "blink", text: string): Promise<void> {
	try {
		await navigator.clipboard?.writeText(text);
	} catch {
		return;
	}
	copied.value = kind;
	if (copyTimer) clearTimeout(copyTimer);
	copyTimer = setTimeout(() => { copied.value = ""; }, 2000);
}
</script>

<template>
	<article class="overflow-hidden rounded-xl border border-border bg-surface">
		<div class="flex items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5" :class="banner.box">
			<div class="flex items-center gap-3">
				<span class="h-4 w-4 shrink-0 rounded-full" :class="banner.dot" aria-hidden="true" />
				<span class="text-base font-bold tracking-wide">{{ label }}</span>
			</div>
			<span v-if="report.checks.length > 0" class="shrink-0 text-xs font-medium tabular-nums">
				{{ report.passed }}/{{ report.checks.length }} passed
			</span>
		</div>

		<div class="space-y-5 p-4 sm:p-5">
			<div>
				<div class="flex items-start justify-between gap-3">
					<div class="flex min-w-0 items-center gap-3">
						<img
							v-if="report.token?.imageUrl && !imgFailed"
							:src="report.token.imageUrl"
							:alt="tokenTitle"
							class="h-10 w-10 shrink-0 rounded-full border border-border object-cover"
							@error="imgFailed = true"
						/>
						<span v-else aria-hidden="true" class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border bg-subtle text-sm font-bold text-ink-muted">
							{{ tokenTitle.slice(0, 2).toUpperCase() }}
						</span>
						<div class="min-w-0">
							<h2 class="truncate text-lg font-bold text-ink">{{ tokenTitle }}</h2>
							<p class="truncate text-xs text-ink-soft tabular-nums">{{ tokenMeta }}</p>
						</div>
					</div>
					<p class="shrink-0 pt-0.5 text-right text-sm text-ink-muted tabular-nums">
						for a {{ formatUsd(report.amountUsd) }} buy
					</p>
				</div>
				<p class="mt-3 text-base leading-snug text-ink">{{ summary }}</p>
			</div>

			<section v-if="report.cost" class="rounded-lg border border-border bg-subtle p-4" aria-label="Your cost">
				<h3 class="text-xs font-semibold tracking-wide text-ink-soft uppercase">Your cost</h3>
				<p class="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
					<span class="text-3xl font-bold tracking-tight text-ink tabular-nums">{{ formatPct(effectiveCostPct(report.cost), true) }}</span>
					<span class="text-sm text-ink-muted">over the market price</span>
				</p>
				<div class="mt-2 space-y-1 text-sm text-ink-muted">
					<p v-if="report.cost.basis !== 'listed' && report.cost.priceImpactPct !== null">
						Your own size moves the pool by {{ formatPct(report.cost.priceImpactPct, true) }} (Jupiter's estimate)
					</p>
					<p v-else-if="report.cost.basis === 'listed'">Compared with the listed price; Jupiter gave no price-impact estimate.</p>
					<p v-if="report.cost.overheadPct !== null && report.cost.overheadPct >= 3">
						The route is {{ formatPct(report.cost.overheadPct) }} above the listed price
					</p>
					<p v-else-if="report.cost.overheadPct !== null && report.cost.overheadPct <= -3">
						The quote lands {{ formatPct(-report.cost.overheadPct) }} below the listed price, so that listing may be stale
					</p>
					<p class="tabular-nums">
						<template v-if="report.cost.expectedTokens !== null">{{ formatCompactNumber(report.cost.expectedTokens) }} expected vs </template>{{ formatCompactNumber(report.cost.quotedTokens) }} quoted{{ tokenUnit }}
					</p>
				</div>
			</section>

			<ul v-if="report.checks.length > 0" class="divide-y divide-border border-y border-border">
				<li v-for="check in report.checks" :key="check.id" class="flex items-start gap-3 py-3">
					<span class="mt-0.5 shrink-0" :class="ICON_TONE[check.level]" aria-hidden="true">
						<svg v-if="check.level === 'green'" class="h-5 w-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M5 10.5l3.2 3.2L15 7" /></svg>
						<svg v-else-if="check.level === 'amber'" class="h-5 w-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M10 3.5l7 12.5H3l7-12.5zm0 4.5v3.5m0 2.5h.01" /></svg>
						<svg v-else-if="check.level === 'red'" class="h-5 w-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M6 6l8 8m0-8l-8 8" /></svg>
						<svg v-else class="h-5 w-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M8 7.5a2 2 0 113.5 1.3c-.7.6-1.5 1.1-1.5 2.2m0 2.5h.01" /></svg>
					</span>
					<div class="min-w-0 flex-1">
						<div class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
							<p class="text-sm font-semibold text-ink">{{ check.title }}</p>
							<span class="ml-auto shrink-0 text-xs text-ink-soft">{{ check.source }}</span>
						</div>
						<p class="mt-0.5 text-sm text-ink-muted">{{ check.detail }}</p>
					</div>
				</li>
			</ul>

			<dl v-if="marketStats.length > 0" class="grid grid-cols-2 gap-2 sm:grid-cols-4">
				<div v-for="stat in marketStats" :key="stat.label" class="rounded-lg border border-border bg-subtle px-2.5 py-2">
					<dt class="text-xs text-ink-soft">{{ stat.label }}</dt>
					<dd class="mt-0.5 whitespace-nowrap text-sm font-semibold text-ink tabular-nums">{{ stat.value }}</dd>
				</div>
			</dl>

			<div class="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
				<button type="button" class="cursor-pointer rounded-lg border border-border bg-surface px-3 py-2 text-center text-xs font-medium text-ink hover:border-border-strong" @click="copyText('link', pageUrl)">
					{{ copied === "link" ? "Link copied" : "Copy link" }}
				</button>
				<a :href="xUrl" target="_blank" rel="noopener noreferrer" class="rounded-lg border border-border bg-surface px-3 py-2 text-center text-xs font-medium text-ink hover:border-border-strong">
					Share on X
				</a>
				<button type="button" class="cursor-pointer rounded-lg border border-border bg-surface px-3 py-2 text-center text-xs font-medium text-ink hover:border-border-strong" @click="copyText('blink', actionUrl)">
					{{ copied === "blink" ? "Action copied" : "Solana Action link" }}
				</button>
				<a :href="actionUrl" target="_blank" rel="noopener noreferrer" class="rounded-lg border border-border bg-surface px-3 py-2 text-center text-xs font-medium text-ink hover:border-border-strong">
					View the Action
				</a>
			</div>

			<footer class="space-y-2 border-t border-border pt-4 text-xs leading-relaxed text-ink-soft">
				<a href="https://www.coingecko.com/en/api/" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 text-sm font-medium text-ink underline decoration-border underline-offset-2 hover:text-action">
					<span>Data powered by</span>
					<img src="/brand/coingecko-api-lockup.svg" alt="CoinGecko API" class="inline h-5 w-auto align-middle" />
				</a>
				<p class="text-sm">Scores and verdicts are computed by SwapXray. They are not CoinGecko fields. Not financial advice.</p>
				<p v-if="report.sources.length > 0" class="break-words">
					Sources:
					<template v-for="(src, idx) in report.sources" :key="src.name">
						<a :href="src.url" target="_blank" rel="noopener noreferrer" class="underline decoration-border underline-offset-2 hover:text-ink">{{ src.name }}</a><span v-if="idx < report.sources.length - 1">, </span>
					</template>
				</p>
				<ul v-if="report.degraded.length > 0" class="space-y-0.5 text-ink-soft">
					<li v-for="note in report.degraded" :key="note">Note: {{ note }}</li>
				</ul>
			</footer>
		</div>
	</article>
</template>
