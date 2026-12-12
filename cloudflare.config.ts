// SwapXray：給長尾 Solana 代幣的「換以前照一下」。公開的網站，沒有登入牆。
// 靜態資產由平台直接回；/api/* 進 Worker（金鑰只住在這裡，永遠不進前端）。
import { defineConfig } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
	// 佈署帳號從環境變數拿（CLOUDFLARE_ACCOUNT_ID），不寫進 repo
	accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
	worker: {
		name: "swapxray",
		entrypoint,
		compatibilityDate: "2026-11-21",
		// 這是公開的參賽作品：workers.dev 要開，評審才點得到；自己的網域也綁一個
		workersDev: true,
		domains: ["swapxray.calpa.me"],
		assets: { notFoundHandling: "single-page-application", runWorkerFirst: ["/api/*"] },
		// 這裡不放 secret 綁定：三把鑰匙（CG_API_KEY、CG_DEMO_KEY、RPC_URL）都是有了才設。寫成必填的話第一次部署會被擋下來。
		// 要設的時候：cf workers secrets update --worker swapxray --type secret_text NAME（值從 stdin 餵，不要放在指令裡）。
		observability: { enabled: true },
	},
});
