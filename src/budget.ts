import { DurableObject } from "cloudflare:workers";

export interface Limits {
  everyone: number;
  visitor: number;
}

// Sarvam's pay-as-you-go prices in paise, checked on 25 December 2026.
const SPEECH_TO_TEXT_PER_MINUTE = 49;
const TEXT_TO_SPEECH_PER_1000 = 200;

export const cost = {
  /** 16 kHz mono 16-bit WAV: 32,000 bytes a second. */
  transcribe: (bytes: number) => Math.ceil((bytes / 32_000 / 60) * SPEECH_TO_TEXT_PER_MINUTE),
  /** Prism and Sarvam 105B cost ₹4 to ₹25 per million tokens. */
  understand: (characters: number) => 3 + Math.ceil(characters / 1_000),
  /** The instructions are sent again on each turn of a call. */
  reply: (characters: number) => 3 + Math.ceil(characters / 1_000),
  speak: (characters: number) => Math.ceil((characters / 1_000) * TEXT_TO_SPEECH_PER_1000),
};

/** The day in India, so the limit starts again at midnight there. */
export function indiaDay(now = Date.now()): string {
  return new Date(now + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

/** One shared counter of what was spent today, in total and by each visitor. */
export class Budget extends DurableObject {
  /** Counts the cost and returns true, or returns false if it would go over a limit. */
  async spend(day: string, visitor: string, paise: number, limits: Limits): Promise<boolean> {
    const { storage } = this.ctx;
    if ((await storage.get<string>("day")) !== day) {
      await storage.deleteAll();
      await storage.put("day", day);
    }
    const total = ((await storage.get<number>("total")) ?? 0) + paise;
    const mine = ((await storage.get<number>(`visitor:${visitor}`)) ?? 0) + paise;
    if (total > limits.everyone || mine > limits.visitor) return false;
    await storage.put({ total, [`visitor:${visitor}`]: mine });
    return true;
  }
}
