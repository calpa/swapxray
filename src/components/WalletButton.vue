<script setup lang="ts">
// 頁首右側的錢包連線按鈕：只讀公鑰，不簽名也不送交易。
import { computed } from "vue";
import { shortAddress } from "@/format";

const props = defineProps<{
	address: string | null;
	busy: boolean;
}>();

const emit = defineEmits<{
	connect: [];
	disconnect: [];
}>();

const label = computed(() => (props.address ? shortAddress(props.address, 4, 4) : ""));
</script>

<template>
	<div v-if="address" class="flex shrink-0 items-center gap-1.5">
		<span
			class="rounded-md border border-border bg-subtle px-2.5 py-1.5 text-xs font-medium text-ink tabular-nums"
			:title="address"
		>
			{{ label }}
		</span>
		<button
			type="button"
			class="cursor-pointer rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:border-border-strong hover:text-ink"
			@click="emit('disconnect')"
		>
			Disconnect
		</button>
	</div>
	<button
		v-else
		type="button"
		:disabled="busy"
		class="shrink-0 cursor-pointer rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-medium text-ink hover:border-border-strong disabled:cursor-not-allowed disabled:opacity-60"
		@click="emit('connect')"
	>
		{{ busy ? "Connecting…" : "Connect wallet" }}
	</button>
</template>
