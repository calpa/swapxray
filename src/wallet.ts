// 唯讀連接瀏覽器注入的 Solana 錢包，不要求簽名也不送交易。
import { isSolanaAddress } from "@/format";

export interface SolanaPublicKey {
	toBase58?: () => string;
	toString: () => string;
}

export interface SolanaConnectResult {
	publicKey?: SolanaPublicKey | string | null;
}

export interface SolanaWalletProvider {
	isPhantom?: boolean;
	isSolflare?: boolean;
	publicKey?: SolanaPublicKey | string | null;
	connect: () => Promise<SolanaConnectResult | void>;
	disconnect?: () => Promise<void> | void;
}

declare global {
	interface Window {
		phantom?: {
			solana?: SolanaWalletProvider;
		};
		solflare?: SolanaWalletProvider;
	}
}

export type WalletConnectResult =
	| { ok: true; address: string; provider: SolanaWalletProvider }
	| { ok: false; error: string };

function isWalletProvider(value: unknown): value is SolanaWalletProvider {
	if (typeof value !== "object" || value === null) return false;
	const candidate = value as Record<string, unknown>;
	return typeof candidate.connect === "function" && "publicKey" in candidate;
}

/** 依序尋找注入的錢包：window.phantom?.solana、window.solflare，再掃 window 上具 connect 與 publicKey 的物件。 */
export function findWalletProvider(win: Window = window): SolanaWalletProvider | null {
	if (isWalletProvider(win.phantom?.solana)) return win.phantom.solana;
	if (isWalletProvider(win.solflare)) return win.solflare;

	const record = win as unknown as Record<string, unknown>;
	for (const key of Object.keys(win)) {
		if (key === "phantom" || key === "solflare") continue;
		let value: unknown;
		try {
			value = record[key];
		} catch {
			continue;
		}
		if (value === win) continue;
		if (isWalletProvider(value)) return value;
	}
	return null;
}

function readPublicKey(raw: SolanaPublicKey | string | null | undefined): string | null {
	if (!raw) return null;
	if (typeof raw === "string") {
		return isSolanaAddress(raw) ? raw.trim() : null;
	}
	if (typeof raw.toBase58 === "function") {
		const base58 = raw.toBase58().trim();
		return isSolanaAddress(base58) ? base58 : null;
	}
	const text = raw.toString().trim();
	return isSolanaAddress(text) ? text : null;
}

/** 呼叫錢包的 connect 取得公開位址（只讀，不簽名、不發交易）。 */
export async function connectWallet(win: Window = window): Promise<WalletConnectResult> {
	const provider = findWalletProvider(win);
	if (!provider) {
		return {
			ok: false,
			error: "No Solana wallet found in this browser. You can paste a token address instead.",
		};
	}

	try {
		const result = await provider.connect();
		const keyFromResult = result && typeof result === "object" ? result.publicKey : undefined;
		const address = readPublicKey(keyFromResult) ?? readPublicKey(provider.publicKey);
		if (!address) {
			return { ok: false, error: "Wallet connected, but did not share a valid Solana address." };
		}
		return { ok: true, address, provider };
	} catch {
		return { ok: false, error: "Wallet connection was cancelled." };
	}
}

/** 斷開錢包連線，忽略不支援 disconnect 的錢包錯誤。 */
export async function disconnectWallet(provider: SolanaWalletProvider | null): Promise<void> {
	if (!provider?.disconnect) return;
	try {
		await provider.disconnect();
	} catch {
		// 即使錢包擴充套件拒絕斷線，前端仍清除本地連線狀態。
	}
}
