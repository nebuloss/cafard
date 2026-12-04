import { Component } from '@shared/component';
import { Html, html } from '@shared/html';
import { n, t } from '@shared/i18n';
import { Icon } from '@shared/icons';
import { ui } from '@shared/ui';
import { Avatar } from '@shared/widgets';
import type { ChatApp } from './app';
import { MembersPanel } from './memberspanel';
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
    super('div', 'tabbar hidden min-[840px]:flex shrink-0 items-end border-b border-outline-variant bg-surface-highest');
    this.root.setAttribute('role', 'tablist');
    this.root.setAttribute('aria-label', t('Open conversations'));
    this.actions = {
      'tab-open': (el) => this.goTo(el.dataset['v'] ?? null),
      'tab-close': (el) => this.close(el.dataset['v'] ?? ''),
      'members-toggle': () => {
        this.app.current?.toggleMembers();
        this.render();
      },
      details: () => this.app.current?.openDetails(),
    };
    // A middle click closes a tab, as in a browser. Its press is stopped:
    // on Windows it would start autoscroll, which eats the click.
    const tabOf = (e: Event) => (e.target as Element).closest<HTMLElement>('[role=tab]');
    this.root.addEventListener('mousedown', (e) => {
      if (e.button === 1 && tabOf(e)) e.preventDefault();
    });
    this.root.addEventListener('auxclick', (e) => {
      const tab = tabOf(e);
      if (e.button !== 1 || !tab) return;
      e.preventDefault();
      this.close(tab.dataset['v'] ?? '');
    });
    this.dragging();
  }

  /**
   * Tabs are put in order by dragging, as a browser's: a line shows where
   * the tab will go, before or after the one under the pointer by which
   * half it is over.
   */
  private dragging(): void {
    let dragged: string | null = null;
    const mark = (tab: HTMLElement | null, after = false) => {
      this.root.querySelectorAll('[data-drop]').forEach((el) => el.removeAttribute('data-drop'));
      if (tab) tab.dataset['drop'] = after ? 'after' : 'before';
    };
    const side = (e: DragEvent, tab: HTMLElement) => {
      const r = tab.getBoundingClientRect();
      return e.clientX > r.left + r.width / 2;
    };
    this.root.addEventListener('dragstart', (e) => {
      const tab = (e.target as Element).closest<HTMLElement>('[role=tab]');
      if (!tab || !e.dataTransfer) return;
      dragged = tab.dataset['v'] ?? null;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragged ?? '');
      tab.classList.add('opacity-50');
    });
    this.root.addEventListener('dragover', (e) => {
      const tab = (e.target as Element).closest<HTMLElement>('[role=tab]');
      if (!dragged || !tab) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      mark(tab.dataset['v'] === dragged ? null : tab, side(e, tab));
    });
    this.root.addEventListener('drop', (e) => {
      const tab = (e.target as Element).closest<HTMLElement>('[role=tab]');
      if (!dragged || !tab) return;
      e.preventDefault();
      this.app.tabs.move(dragged, tab.dataset['v'] ?? '', side(e, tab));
      dragged = null;
      this.render();
    });
    this.root.addEventListener('dragend', () => {
      dragged = null;
      mark(null);
      this.root.querySelectorAll('.opacity-50').forEach((el) => el.classList.remove('opacity-50'));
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
    const tabs = this.app.tabs.all.map((addr) => {
      const a = Address.parse(addr);
      const c = a ? store.conversation(a) : undefined;
      const on = addr === current;
      const title = c?.title ?? a?.name ?? addr;
      const unread = !on && !!c?.unread;
      return html`<div class="group/tab relative -mb-px flex h-9 w-[200px] min-w-[110px] shrink items-center rounded-t-lg border border-b-0 data-[drop=after]:shadow-[inset_-2px_0_0_var(--color-primary)] data-[drop=before]:shadow-[inset_2px_0_0_var(--color-primary)] ${on ? 'border-outline-variant bg-surface-lowest text-on-surface' : 'border-transparent text-on-surface-variant hover:bg-surface-high'}" role="tab" aria-selected="${String(on)}" data-v="${addr}" draggable="true">
        <button class="flex h-full min-w-0 flex-1 items-center gap-1.5 pr-1 pl-3 text-left text-[13px] ${on || unread ? 'font-semibold' : 'font-medium'}" data-act="tab-open" data-v="${addr}" title="${a ? `${title} · ${a.project}` : title}">${c?.closed ? html`<span class="shrink-0 [&_.ic]:size-3.5" title="${t('closed')}">${Icon.of('lock')}</span>` : ''}<span class="min-w-0 truncate">${title}</span>${unread ? html`<span class="size-2 shrink-0 rounded-full bg-primary"></span>` : ''}</button>
        <button class="state-layer mr-1.5 grid size-6 shrink-0 place-items-center rounded-full [&_.ic]:size-3.5 ${on ? '' : 'opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100'}" data-act="tab-close" data-v="${addr}" aria-label="${t('Close tab {title}', { title })}" title="${t('Close tab')}">${Icon.of('close')}</button></div>`;
    });
    return html`<div class="tab-strip flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto px-2 pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">${Html.join(tabs)}</div>${this.tools()}`;
  }

  /**
   * The shown conversation's buttons, on the strip's right where the
   * header's were: its members (the column on the right, with their faces
   * and count), and its details.
   */
  private tools(): Html {
    const view = this.app.current;
    if (!view || !this.app.currentAddress) return Html.empty;
    const me = this.app.store.me?.name;
    const members = view.memberList;
    const faces = members.filter((m) => m.name !== me).slice(0, 3).map((m) => Avatar.of(m, 'sm'));
    const open = MembersPanel.shown;
    const label = n(members.length, '{n} member', '{n} members');
    return html`<div class="flex shrink-0 items-center gap-1 self-center px-2">
      <button class="state-layer flex h-8 items-center gap-1.5 rounded-full pr-2.5 pl-2 text-[13px] font-medium ${open ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface-variant'}" data-act="members-toggle" aria-pressed="${String(open)}" aria-label="${label}" title="${open ? t('Hide members') : t('Show members')}"><span class="flex *:-ml-1.5 *:border-2 *:border-surface-highest first:*:ml-0">${Html.join(faces)}</span>${String(members.length)}</button>
      <button class="${ui.iconBtn} size-8" data-act="details" aria-label="${t('Members and files')}" title="${t('Members and files')}">${Icon.of('info')}</button></div>`;
  }

  protected override afterRender(): void {
    // One row, scrolled sideways: the one shown stays in sight.
    this.root.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.root.classList.toggle('!hidden', !this.app.tabs.all.length && !this.app.currentAddress);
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
