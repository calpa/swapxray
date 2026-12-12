import { Transaction } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { isPublicKey, memoText, memoTransaction } from "../worker/blink";

// 兩個真的剛好是 32 bytes 的 base58 字串（拿公開的位址當測試向量，沒有私鑰在手上）
const PAYER = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const HASH = "Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH";
const MEMO = "Memo4c2pN8afCj432Lb7RMVKi9PbQnnW7ewFFaV3oAH";
const bytesOf = (base64: string): Buffer => Buffer.from(base64, "base64");

describe("Solana Action 的 memo 交易", () => {
	it("解出來剛好 32 bytes 的才是公鑰；亂寫的帳戶組不出交易", () => {
		expect(isPublicKey(PAYER)).toBe(true);
		expect(isPublicKey("not-a-key")).toBe(false);
		expect(isPublicKey("11111111111111111111111111111111")).toBe(true);
		const text = memoText("BONK", "red", PAYER, 500);
		expect(memoTransaction(PAYER, HASH, text)).not.toBeNull();
		expect(memoTransaction("not-a-key", HASH, text)).toBeNull();
	});

	it("memo 的文字只有結論、英數的符號、完整的 mint 跟金額；太長的 memo 不組交易", () => {
		expect(memoText("BONK", "red", PAYER, 500)).toBe(`SwapXray RED BONK ${PAYER} $500`);
		// 空白、標點、表情符號、網址的符號都去掉，最長 16 個字：別人沒辦法用代幣的符號塞一段話進去
		expect(memoText("Ma ya!!! 🚀 buy now http://x", "green", PAYER)).toBe(`SwapXray GREEN Mayabuynowhttpx ${PAYER}`);
		expect(memoText("!!!", "amber", PAYER)).toBe(`SwapXray AMBER ${PAYER}`);
		expect(memoTransaction(PAYER, HASH, "x".repeat(501))).toBeNull();
		expect(memoTransaction(PAYER, HASH, "x".repeat(500))).not.toBeNull();
	});

	it("線上格式：compact(1)、64 bytes 的空簽名、標頭、hash、兩個帳戶、一條指令", () => {
		const bytes = bytesOf(memoTransaction(PAYER, HASH, "hello")!);
		expect(bytes[0]).toBe(1);
		expect(bytes.subarray(1, 65).every((byte) => byte === 0)).toBe(true);
		expect([...bytes.subarray(65, 68)]).toEqual([1, 0, 1]); // 標頭：1 個要簽名、0 個唯讀要簽名、1 個唯讀不用簽名
		expect(bytes[68]).toBe(2); // 帳戶 2 個
		expect(bytes[165]).toBe(1); // 指令 1 條
		const rest = bytes.subarray(166);
		expect([...rest.subarray(0, 3)]).toEqual([1, 1, 0]); // 程式是第 2 個帳戶、用 1 個帳戶、是第 1 個
		expect(rest[3]).toBe(5);
		expect(new TextDecoder().decode(rest.subarray(4, 9))).toBe("hello");
	});

	it("官方的解析器讀得回來：付款人、memo 程式、帳戶、內容、區塊 hash；而且只有這一條指令，不碰任何代幣", () => {
		const text = memoText("BONK", "red", PAYER, 500);
		const tx = Transaction.from(bytesOf(memoTransaction(PAYER, HASH, text)!));
		expect(tx.feePayer?.toBase58()).toBe(PAYER);
		expect(tx.recentBlockhash).toBe(HASH);
		expect(tx.signatures).toHaveLength(1);
		expect(tx.signatures[0]!.signature).toBeNull();
		expect(tx.signatures[0]!.publicKey.toBase58()).toBe(PAYER);
		expect(tx.instructions).toHaveLength(1);
		const instruction = tx.instructions[0]!;
		expect(instruction.programId.toBase58()).toBe(MEMO);
		expect(instruction.keys.map((key) => [key.pubkey.toBase58(), key.isSigner, key.isWritable])).toEqual([[PAYER, true, true]]);
		expect(new TextDecoder().decode(instruction.data)).toBe(text);
	});

	it("官方解析器序列化回去，跟手工組的逐位元組一樣", async () => {
		const mine = memoTransaction(PAYER, HASH, "hello")!;
		const again = await Transaction.from(bytesOf(mine)).serialize({ requireAllSignatures: false, verifySignatures: false });
		expect(Buffer.from(again).toString("base64")).toBe(mine);
	});
});
