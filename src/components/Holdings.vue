<script setup lang="ts">
// 顯示已連接錢包持有的 SPL 代幣（依數量排序、最多 20 個），點選即可直接體檢。
import { computed, reactive } from "vue";
import type { Holding } from "@shared/types";
import { formatCompactNumber } from "@/format";

const props = defineProps<{
	tokens: Holding[];
	loading: boolean;
	error: string;
	activeMint: string;
}>();

const emit = defineEmits<{
	select: [mint: string];
	retry: [];
}>();

const brokenImages = reactive(new Set<string>());

const sortedTokens = computed(() =>
	[...props.tokens].sort((a, b) => b.amount - a.amount).slice(0, 20),
);

function primaryLabel(token: Holding): string {
	return token.symbol.trim() || token.name.trim() || token.mint.slice(0, 6);
}

function secondaryLabel(token: Holding): string {
	const sym = token.symbol.trim();
	const name = token.name.trim();
	if (!sym || !name || sym.toLowerCase() === name.toLowerCase()) return "";
	return name;
}

function monogram(token: Holding): string {
	return primaryLabel(token).slice(0, 2).toUpperCase();
}
</script>

<template>
	<section class="rounded-xl border border-border bg-surface p-4" aria-label="Wallet tokens">
		<div class="flex items-center justify-between gap-2">
			<h2 class="text-sm font-semibold text-ink">Pick a token you hold</h2>
			<span v-if="!loading && !error && sortedTokens.length > 0" class="text-xs text-ink-soft">
				Top {{ sortedTokens.length }}
			</span>
		</div>

		<div v-if="loading" class="mt-3 space-y-2" role="status">
			<p class="text-sm text-ink-muted">Reading your wallet…</p>
			<div class="h-10 rounded-lg bg-subtle" />
			<div class="h-10 rounded-lg bg-subtle" />
		</div>

		<div v-else-if="error" role="alert" class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-signal-red-border bg-signal-red-bg px-3 py-2.5 text-sm text-signal-red">
			<span>{{ error }}</span>
			<button
				type="button"
				class="cursor-pointer rounded border border-signal-red-border bg-surface px-2.5 py-1 text-xs font-medium text-signal-red hover:bg-signal-red-bg"
				@click="emit('retry')"
			>
				Try again
			</button>
		</div>

		<p v-else-if="sortedTokens.length === 0" class="mt-2 text-sm text-ink-muted">
			No tokens found in this wallet.
		</p>

		<ul v-else class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
			<li v-for="token in sortedTokens" :key="token.mint">
				<button
					type="button"
					class="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg border px-3 py-2 text-left"
					:class="
						token.mint === activeMint
							? 'border-action bg-subtle'
							: 'border-border bg-surface hover:border-border-strong'
					"
					@click="emit('select', token.mint)"
				>
					<span class="flex min-w-0 items-center gap-2.5">
						<img
							v-if="token.imageUrl && !brokenImages.has(token.mint)"
							:src="token.imageUrl"
							alt=""
							loading="lazy"
							class="h-7 w-7 shrink-0 rounded-full border border-border object-cover"
							@error="brokenImages.add(token.mint)"
						/>
						<span
							v-else
							aria-hidden="true"
							class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-subtle text-xs font-semibold text-ink-muted"
						>
							{{ monogram(token) }}
						</span>
						<span class="min-w-0">
							<span class="block truncate text-sm font-medium text-ink">{{ primaryLabel(token) }}</span>
							<span v-if="secondaryLabel(token)" class="block truncate text-xs text-ink-soft">
								{{ secondaryLabel(token) }}
							</span>
						</span>
					</span>
					<span class="shrink-0 text-xs font-medium text-ink-muted tabular-nums">
						{{ formatCompactNumber(token.amount) }}
					</span>
				</button>
			</li>
		</ul>
	</section>
</template>
