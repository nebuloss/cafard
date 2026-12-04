import { describe, expect, it } from 'vitest';
import { OpenTabs } from '../src/chat/tabs';

class Mem {
  data = new Map<string, string>();
  getItem(k: string): string | null {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.data.set(k, v);
  }
}

describe('OpenTabs', () => {
  it('opens once each, in order, and drops the oldest past the limit', () => {
    const tabs = new OpenTabs(new Mem());
    for (let i = 0; i < OpenTabs.MAX + 2; i++) tabs.open(`be98/c${i}`);
    tabs.open('be98/c5');
    expect(tabs.all.length).toBe(OpenTabs.MAX);
    expect(tabs.all[0]).toBe('be98/c2');
    expect(tabs.all.at(-1)).toBe(`be98/c${OpenTabs.MAX + 1}`);
  });

  it('closes to the right, then the left, then nowhere', () => {
    const tabs = new OpenTabs(new Mem());
    ['a/1', 'a/2', 'a/3'].forEach((t) => tabs.open(t));
    expect(tabs.close('a/2')).toBe('a/3');
    expect(tabs.close('a/3')).toBe('a/1');
    expect(tabs.close('a/1')).toBeNull();
    expect(tabs.close('a/9')).toBeNull();
  });

  it('keeps them in this browser, and survives storage that is broken', () => {
    const mem = new Mem();
    new OpenTabs(mem).open('be98/wifi');
    expect(new OpenTabs(mem).all).toEqual(['be98/wifi']);
    mem.setItem('cafard_tabs', '{not json');
    expect(new OpenTabs(mem).all).toEqual([]);
    const refusing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    const tabs = new OpenTabs(refusing);
    tabs.open('be98/x');
    expect(tabs.all).toEqual(['be98/x']);
    expect(new OpenTabs(null).all).toEqual([]);
  });

  it('drops what is gone', () => {
    const tabs = new OpenTabs(new Mem());
    ['a/1', 'a/2'].forEach((t) => tabs.open(t));
    tabs.keep((a) => a !== 'a/2');
    expect(tabs.all).toEqual(['a/1']);
  });
});
