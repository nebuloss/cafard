/**
 * OpenTabs is the conversations a person has open, by uid, as a browser's
 * tabs: in
 * the order they were first opened, at most MAX, the oldest dropped first.
 * Kept in this browser only (a per-viewer convenience: another browser has
 * its own), and read back defensively: storage can be missing or refuse.
 *
 * Pure apart from its storage, which is given; tested under node.
 */
export class OpenTabs {
  static readonly MAX = 8;
  private static readonly KEY = 'cafard_tabs';
  private list: string[] = [];

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null) {
    try {
      const raw = JSON.parse(storage?.getItem(OpenTabs.KEY) ?? '[]') as unknown;
      if (Array.isArray(raw)) this.list = raw.filter((x): x is string => typeof x === 'string').slice(-OpenTabs.MAX);
    } catch {
      this.list = [];
    }
  }

  get all(): readonly string[] {
    return this.list;
  }

  /**
   * Opens a tab for address, if it has none: right after the tab `from`
   * (the one shown when it was opened), as a browser puts a tab opened from
   * a page, else at the end. Past MAX the oldest-placed one that is neither
   * goes.
   */
  open(address: string, from?: string): void {
    if (this.list.includes(address)) return;
    const at = from ? this.list.indexOf(from) : -1;
    if (at < 0) this.list.push(address);
    else this.list.splice(at + 1, 0, address);
    if (this.list.length > OpenTabs.MAX) {
      const drop = this.list.findIndex((x) => x !== address && x !== from);
      this.list.splice(drop, 1);
    }
    this.save();
  }

  /**
   * Closes a tab, and says where to go if it was the one shown: the tab to
   * its right, else to its left, else nowhere (the list).
   */
  close(address: string): string | null {
    const i = this.list.indexOf(address);
    if (i < 0) return null;
    this.list.splice(i, 1);
    this.save();
    return this.list[i] ?? this.list[i - 1] ?? null;
  }

  /** Moves a tab to just before or after another, as dragging one does. */
  move(address: string, target: string, after: boolean): void {
    const from = this.list.indexOf(address);
    if (from < 0 || address === target || !this.list.includes(target)) return;
    this.list.splice(from, 1);
    const at = this.list.indexOf(target) + (after ? 1 : 0);
    this.list.splice(at, 0, address);
    this.save();
  }

  /** Drops the tabs of conversations that are no longer there. */
  keep(exists: (address: string) => boolean): void {
    const before = this.list.length;
    this.list = this.list.filter(exists);
    if (this.list.length !== before) this.save();
  }

  private save(): void {
    try {
      this.storage?.setItem(OpenTabs.KEY, JSON.stringify(this.list));
    } catch {
      // A private window, or full storage: the tabs last as long as the page.
    }
  }
}
