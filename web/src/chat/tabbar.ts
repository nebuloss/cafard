import { Component } from '@shared/component';
import { Html, html } from '@shared/html';
import { t } from '@shared/i18n';
import { Icon } from '@shared/icons';
import type { ChatApp } from './app';
import { pathOf } from './route';
import { Address } from './store';

/**
 * TabBar is the open conversations as a browser's tabs, across the top of
 * the conversation pane: the one shown is joined to the pane under it; ×
 * closes one, and closing the one shown goes to its neighbour. A phone has
 * no room for it and its own back to the list, so it shows from 840px, where
 * the list and a conversation sit side by side.
 */
export class TabBar extends Component {
  constructor(private readonly app: ChatApp) {
    super('div', 'tabbar hidden min-[840px]:flex min-h-0 shrink-0 items-end gap-0.5 overflow-x-auto border-b border-outline-variant/60 bg-surface-container-low px-2 pt-1.5 [scrollbar-width:none] empty:!hidden [&::-webkit-scrollbar]:hidden');
    this.root.setAttribute('role', 'tablist');
    this.root.setAttribute('aria-label', t('Open conversations'));
    this.actions = {
      'tab-open': (el) => this.goTo(el.dataset['v'] ?? null),
      'tab-close': (el) => this.close(el.dataset['v'] ?? ''),
    };
    // A middle click closes a tab, as in a browser.
    this.root.addEventListener('auxclick', (e) => {
      const tab = (e.target as Element).closest<HTMLElement>('[role=tab]');
      if (e.button !== 1 || !tab) return;
      e.preventDefault();
      this.close(tab.dataset['v'] ?? '');
    });
  }

  protected view(): Html {
    const store = this.app.store;
    // A tab whose conversation went (deleted, or its project left) goes too,
    // once its project's list is known.
    this.app.tabs.keep((addr) => {
      const a = Address.parse(addr);
      if (!a || !store.projects.some((p) => p.name === a.project)) return !store.projects.length;
      return !store.conversations.has(a.project) || !!store.conversation(a);
    });
    const current = this.app.currentAddress?.toString();
    return Html.join(this.app.tabs.all.map((addr) => {
      const a = Address.parse(addr);
      const c = a ? store.conversation(a) : undefined;
      const on = addr === current;
      const title = c?.title ?? a?.name ?? addr;
      const unread = !on && !!c?.unread;
      return html`<div class="group/tab relative -mb-px flex h-9 w-[200px] min-w-[110px] shrink items-center rounded-t-lg border border-b-0 ${on ? 'border-outline-variant/60 bg-surface text-on-surface' : 'border-transparent text-on-surface-variant hover:bg-surface-container'}" role="tab" aria-selected="${String(on)}" data-v="${addr}">
        <button class="flex h-full min-w-0 flex-1 items-center gap-1.5 pr-1 pl-3 text-left text-[13px] ${on || unread ? 'font-semibold' : 'font-medium'}" data-act="tab-open" data-v="${addr}" title="${a ? `${title} · ${a.project}` : title}"><span class="min-w-0 truncate">${title}</span>${unread ? html`<span class="size-2 shrink-0 rounded-full bg-primary"></span>` : ''}</button>
        <button class="state-layer mr-1.5 grid size-6 shrink-0 place-items-center rounded-full [&_.ic]:size-3.5 ${on ? '' : 'opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100'}" data-act="tab-close" data-v="${addr}" aria-label="${t('Close tab {title}', { title })}" title="${t('Close tab')}">${Icon.of('close')}</button></div>`;
    }));
  }

  protected override afterRender(): void {
    // One row, scrolled sideways: the one shown stays in sight.
    this.root.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private goTo(addr: string | null): void {
    const a = addr ? Address.parse(addr) : null;
    this.app.go(a ? pathOf({ kind: 'conversation', project: a.project, name: a.name }) : pathOf({ kind: 'list' }));
  }

  private close(addr: string): void {
    const next = this.app.tabs.close(addr);
    if (addr === this.app.currentAddress?.toString()) this.goTo(next);
    else this.render();
  }
}
