import { DurableObject } from "cloudflare:workers";

const DAY = 24 * 3_600_000;
const MAX_NOTES = 20;
/** A call that stopped without a goodbye, such as a closed page, is ready after this long. */
const STALE = 90_000;

interface Letter {
  data: string;
  at: number;
  done: boolean;
}

/**
 * Holds call notes until the owner's app collects them. Everything in it is
 * locked in the browser first. The key is in the part of the link after "#",
 * which browsers never send, so the server cannot read what it holds.
 */
export class Mailbox extends DurableObject {
  /** Makes the mailbox, or changes its greeting details. The first owner secret is kept. */
  async save(owner: string, hello: string): Promise<boolean> {
    const known = await this.ctx.storage.get<string>("owner");
    if (known !== undefined && known !== owner) return false;
    await this.ctx.storage.put({ owner, hello });
    await this.ctx.storage.setAlarm(Date.now() + 30 * DAY);
    return true;
  }

  async read(): Promise<string | null> {
    return (await this.ctx.storage.get<string>("hello")) ?? null;
  }

  /** Keeps a note. The same call can save again as it goes on. */
  async leave(id: string, data: string, done: boolean): Promise<boolean> {
    if ((await this.ctx.storage.get("owner")) === undefined) return false;
    const key = `note:${id}`;
    const notes = await this.ctx.storage.list({ prefix: "note:" });
    if (!notes.has(key) && notes.size >= MAX_NOTES) return false;
    await this.ctx.storage.put<Letter>(key, { data, at: Date.now(), done });
    return true;
  }

  /** Deletes the notes the owner has saved, then returns the ones that are ready. */
  async take(owner: string, saved: string[]): Promise<{ id: string; data: string }[] | null> {
    if ((await this.ctx.storage.get("owner")) !== owner) return null;
    // A link in use is kept. Checking the date first avoids a write on every visit.
    if (((await this.ctx.storage.getAlarm()) ?? 0) < Date.now() + 29 * DAY) await this.ctx.storage.setAlarm(Date.now() + 30 * DAY);
    if (saved.length > 0) await this.ctx.storage.delete(saved.map((id) => `note:${id}`));
    const notes = await this.ctx.storage.list<Letter>({ prefix: "note:" });
    return [...notes]
      .filter(([, n]) => n.done || Date.now() - n.at > STALE)
      .map(([key, n]) => ({ id: key.slice(5), data: n.data }));
  }

  async remove(owner: string): Promise<boolean> {
    if ((await this.ctx.storage.get("owner")) !== owner) return false;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    return true;
  }

  /** A link nobody has renewed for 30 days stops working and leaves nothing behind. */
  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
