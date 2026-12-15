<script setup lang="ts">
// 代幣位址與購買金額輸入表單：即時驗證位址格式，提供金額預設鈕與拉桿。
import { computed, ref } from "vue";
import { formatUsd, isSolanaAddress } from "@/format";

const PRESETS = [100, 500, 1000, 5000] as const;
// 範例代幣：給沒有錢包、手上也沒有地址的人一個起點。紅燈的是一支新的 pump.fun 代幣，綠燈的是 BONK。
const EXAMPLES = [
	{ label: "a red light", mint: "8bhYJBhqYjZnSLApc5ApkQAZq8S3gxzCA9hQc3qVpump" },
	{ label: "a green light", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
] as const;


const props = defineProps<{
	mint: string;
	usd: number;
	busy: boolean;
}>();

const emit = defineEmits<{
	"update:mint": [value: string];
	"update:usd": [value: number];
	submit: [];
}>();

const emptyAttempted = ref(false);

const trimmedMint = computed(() => props.mint.trim());
const hasInvalidMint = computed(() => trimmedMint.value.length > 0 && !isSolanaAddress(trimmedMint.value));
const hintMessage = computed(() => {
	if (hasInvalidMint.value) {
		return "That does not look like a Solana token address. Paste a 32 to 44 character address.";
	}
	if (emptyAttempted.value && trimmedMint.value.length === 0) {
		return "Paste a Solana token address first.";
	}
	return "";
});

// 拉桿範圍是 50 到 5000；若網址帶入超出範圍的合法金額，滑塊停在端點但不覆寫原本金額。
const sliderValue = computed(() => Math.min(5000, Math.max(50, props.usd)));

function onMintInput(event: Event): void {
	const target = event.target as HTMLInputElement;
	emptyAttempted.value = false;
	emit("update:mint", target.value);
}

function clearMint(): void {
	emptyAttempted.value = false;
	emit("update:mint", "");
}

function pickExample(mint: string): void {
	emptyAttempted.value = false;
	emit("update:mint", mint);
}

function onSliderInput(event: Event): void {
	const target = event.target as HTMLInputElement;
	const next = Number(target.value);
	if (Number.isFinite(next)) emit("update:usd", next);
}

function onSubmit(): void {
	if (trimmedMint.value.length === 0) {
		emptyAttempted.value = true;
		return;
	}
	if (!isSolanaAddress(trimmedMint.value)) return;
	emptyAttempted.value = false;
	emit("submit");
}
</script>

<template>
	<form class="rounded-xl border border-border bg-surface p-4 sm:p-5" @submit.prevent="onSubmit">
		<div>
			<label for="token-mint" class="block text-sm font-medium text-ink">Token address</label>
			<div class="relative mt-1.5">
				<input
					id="token-mint"
					type="text"
					:value="mint"
					placeholder="Paste a Solana token address"
					autocomplete="off"
					autocorrect="off"
					autocapitalize="off"
					spellcheck="false"
					:aria-invalid="hintMessage ? 'true' : undefined"
					:aria-describedby="hintMessage ? 'mint-hint' : undefined"
					class="w-full rounded-lg border bg-surface py-2.5 pr-16 pl-3 text-sm text-ink placeholder:text-ink-soft focus:outline-2 focus:outline-offset-0 focus:outline-action"
					:class="hintMessage ? 'border-signal-red' : 'border-border'"
					@input="onMintInput"
				/>
				<button
					v-if="mint.length > 0"
					type="button"
					aria-label="Clear address"
					class="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded px-2 py-1 text-xs font-medium text-ink-muted hover:bg-subtle hover:text-ink"
					@click="clearMint"
				>
					Clear
				</button>
			</div>
			<p v-if="hintMessage" id="mint-hint" role="status" class="mt-1.5 text-sm text-signal-red">
				{{ hintMessage }}
			</p>
			<p class="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-soft">
				<span>No address at hand? Try</span>
				<button
					v-for="example in EXAMPLES"
					:key="example.mint"
					type="button"
					class="cursor-pointer rounded-full border border-border bg-subtle px-2 py-0.5 font-medium text-ink hover:border-action"
					@click="pickExample(example.mint)"
				>
					{{ example.label }}
				</button>
			</p>
		</div>

		<div class="mt-4">
			<div class="flex items-baseline justify-between gap-2">
				<label for="buy-usd" class="text-sm font-medium text-ink">I want to buy</label>
				<span class="text-base font-bold text-ink tabular-nums">{{ formatUsd(usd) }} USD</span>
			</div>

			<div class="mt-2 grid grid-cols-4 gap-2">
				<button
					v-for="preset in PRESETS"
					:key="preset"
					type="button"
					class="cursor-pointer rounded-lg border py-1.5 text-sm font-medium tabular-nums"
					:class="
						usd === preset
							? 'border-action bg-action text-action-ink'
							: 'border-border bg-surface text-ink hover:border-border-strong'
					"
					@click="emit('update:usd', preset)"
				>
					{{ formatUsd(preset) }}
				</button>
			</div>

			<div class="mt-3">
				<input
					id="buy-usd"
					type="range"
					min="50"
					max="5000"
					step="50"
					:value="sliderValue"
					aria-label="Buy amount in USD"
					class="h-2 w-full cursor-pointer accent-action"
					@input="onSliderInput"
				/>
				<div class="mt-1 flex justify-between text-xs text-ink-soft tabular-nums">
					<span>$50</span>
					<span>$5,000</span>
				</div>
			</div>
		</div>

		<button
			type="submit"
			:disabled="busy || hasInvalidMint"
			class="mt-4 w-full cursor-pointer rounded-lg bg-action px-4 py-2.5 text-sm font-semibold text-action-ink hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50"
		>
			{{ busy ? "X-raying…" : "X-ray" }}
		</button>
	</form>
</template>
