// Solana Action（Blink）：把一張體檢卡存成鏈上的 memo。
// 交易在這裡手工組（舊版 Transaction 的格式），只放一條 memo 指令，不碰任何代幣；簽名在使用者的錢包裡完成。
import { latestBlockhash } from "./sources";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
// memo 最長 500 bytes：再長就不組交易，免得別人用代幣的符號塞進一大串字
const MEMO_MAX_BYTES = 500;

// 鏈上驗過的 memo 程式（2026-12-12 用 RPC 的 getAccountInfo 對過：帳戶存在、可執行）
const MEMO_PROGRAM = "Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH";

function decodeBase58(text: string): Uint8Array | null {
	if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text)) return null;
	const bytes: number[] = [];
	for (const char of text) {
		let carry = ALPHABET.indexOf(char);
		if (carry < 0) return null;
		for (let i = 0; i < bytes.length; i += 1) {
			carry += bytes[i]! * 58;
			bytes[i] = carry & 0xff;
			carry >>= 8;
		}
		while (carry > 0) {
			bytes.push(carry & 0xff);
			carry >>= 8;
		}
	}
	for (const char of text) {
		if (char !== "1") break;
		bytes.push(0);
	}
	return new Uint8Array(bytes.reverse());
}

/** 這個字串解開來是不是剛好 32 bytes：Solana 的公鑰（代幣的 mint、錢包的帳戶）都是 */
export function isPublicKey(text: string): boolean {
	const bytes = decodeBase58(text);
	return bytes !== null && bytes.length === 32;
}

/** compact-u16（短長度編碼） */
function compact(value: number): number[] {
	const out: number[] = [];
	let rest = value;
	while (true) {
		const digit = rest & 0x7f;
		rest >>= 7;
		if (rest === 0) return [...out, digit];
		out.push(digit | 0x80);
	}
}

/** 一筆只有 memo 指令的交易，base64。帳戶要是 base58 的 32 bytes 公鑰。 */
export function memoTransaction(account: string, blockhash: string, memo: string): string | null {
	const payer = decodeBase58(account);
	const program = decodeBase58(MEMO_PROGRAM);
	const hash = decodeBase58(blockhash);
	if (!payer || payer.length !== 32 || !program || program.length !== 32 || !hash || hash.length !== 32) return null;
	const data = new TextEncoder().encode(memo);
	if (data.length > MEMO_MAX_BYTES) return null;
	// 舊版 Transaction 的 message：標頭、帳戶、區塊 hash、指令。
	// 2026-12-12 實證（官方的 @solana/web3.js 解析器加 RPC 的模擬）：hash 要在帳戶之後，簽名區只有 64 bytes 的空簽名。
	const message = new Uint8Array([
		1, 0, 1, // 標頭：一個要簽名的帳戶、零個唯讀的要簽名、一個唯讀不用簽名
		...compact(2), ...payer, ...program,
		...hash,
		...compact(1), // 一條指令
		1, ...compact(1), 0, ...compact(data.length), ...data,
	]);
	const signatures = new Uint8Array(64); // 空簽名，錢包會補；付款人的公鑰在上面的帳戶裡，這裡不重複
	const out = new Uint8Array([...compact(1), ...signatures, ...message]);
	let binary = "";
	for (const byte of out) binary += String.fromCharCode(byte);
	return btoa(binary);
}

/**
 * 這一張卡存成 memo 的文字：只有結論、代幣跟金額，沒有任何隱私內容。
 * 代幣的符號只留英數、最長 16 個字，別人沒辦法用符號偽造一段話。
 */
export function memoText(symbol: string, verdict: string, mint: string, amountUsd = 0): string {
	const clean = symbol.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 16);
	const parts = ["SwapXray", verdict.toUpperCase(), ...(clean ? [clean] : []), mint, ...(amountUsd > 0 ? [`$${Math.round(amountUsd)}`] : [])];
	return parts.join(" ").slice(0, MEMO_MAX_BYTES);
}

export async function blockhashFor(rpcs: string[]): Promise<string | null> {
	return latestBlockhash(rpcs);
}
