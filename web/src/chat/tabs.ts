/**
 * OpenTabs is the conversations a person has open, as a browser's tabs: in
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

  /** Opens a tab for address, if it has none; the oldest goes past MAX. */
  open(address: string): void {
    if (this.list.includes(address)) return;
    this.list.push(address);
    if (this.list.length > OpenTabs.MAX) this.list.shift();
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
