import { Component, swallowNextClick } from '@shared/component';
import { Html, html } from '@shared/html';
import { n, t } from '@shared/i18n';
import { Icon } from '@shared/icons';
import { ui } from '@shared/ui';
import { Avatar } from '@shared/widgets';
import type { ChatApp } from './app';
import { ConversationSheet } from './convsheet';
import { MembersPanel } from './memberspanel';
import { pathOf } from './route';

/**
 * TabBar is the open conversations as a browser's tabs, across the top of
 * the conversation pane: the one shown is joined to the pane under it; ×
 * closes one, and closing the one shown goes to its neighbour; a right
 * click or a long press opens the conversation's menu. On a phone it is
 * the conversation's only bar: the way back to the list on its left,
 * narrower tabs, and the members button opening the details.
 */
export class TabBar extends Component {
  constructor(private readonly app: ChatApp) {
    super('div', 'tabbar flex shrink-0 items-end border-b border-outline-variant bg-surface-highest');
    this.root.setAttribute('role', 'tablist');
    this.root.setAttribute('aria-label', t('Open conversations'));
    this.actions = {
      'tab-open': (el) => this.goTo(el.dataset['v'] ?? null),
      'tab-close': (el) => this.close(el.dataset['v'] ?? ''),
      back: () => this.app.back(),
      'members-toggle': () => {
        // A phone has no room for the column: the details list the members.
        if (!matchMedia('(min-width: 840px)').matches) {
          this.app.current?.openDetails();
          return;
        }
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
    this.menus();
  }

  /** A tab's menu is its conversation's: a right click, or a long press. */
  private menus(): void {
    const open = (tab: HTMLElement, at?: { x: number; y: number }) => {
      const found = this.app.store.byUid(tab.dataset['v'] ?? '');
      const p = found && this.app.store.projects.find((x) => x.name === found.project);
      if (found && p && !p.archived) ConversationSheet.open(this.app, found.project, found.c, at);
    };
    this.root.addEventListener('contextmenu', (e) => {
      const tab = (e.target as Element).closest<HTMLElement>('[role=tab]');
      if (!tab) return;
      e.preventDefault();
      open(tab, { x: e.clientX, y: e.clientY });
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    this.root.addEventListener('pointerdown', (e) => {
      const tab = (e.target as Element).closest<HTMLElement>('[role=tab]');
      if (!tab || !e.isPrimary || e.pointerType === 'mouse') return;
      const x = e.clientX, y = e.clientY;
      const cancel = (m: PointerEvent) => {
        if (m.type !== 'pointermove' || Math.hypot(m.clientX - x, m.clientY - y) > 10) clearTimeout(timer);
      };
      timer = setTimeout(() => {
        swallowNextClick();
        navigator.vibrate?.(15);
        open(tab);
      }, 450);
      for (const ev of ['pointerup', 'pointercancel', 'pointermove'] as const) tab.addEventListener(ev, cancel, { once: ev !== 'pointermove' });
    });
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
    // Tabs are uids, so one follows its conversation to another project.
    this.app.tabs.keep((uid) => !store.projects.length || !!store.byUid(uid));
    const current = this.app.currentUid;
    const tabs = this.app.tabs.all.map((addr) => {
      const found = store.byUid(addr);
      const c = found?.c;
      const a = found ? { project: found.project } : null;
      const on = addr === current;
      const title = c?.title ?? addr;
      const unread = !on && !!c?.unread;
      return html`<div class="group/tab relative -mb-px flex h-9 w-[150px] min-w-[96px] shrink items-center pointer-coarse:select-none [-webkit-touch-callout:none] min-[840px]:w-[200px] min-[840px]:min-w-[110px] rounded-t-lg border border-b-0 data-[drop=after]:shadow-[inset_-2px_0_0_var(--color-primary)] data-[drop=before]:shadow-[inset_2px_0_0_var(--color-primary)] ${on ? 'border-outline-variant bg-surface-lowest text-on-surface' : 'border-transparent text-on-surface-variant hover:bg-surface-high'}" role="tab" aria-selected="${String(on)}" data-v="${addr}" draggable="true">
        <button class="flex h-full min-w-0 flex-1 items-center gap-1.5 pr-1 pl-3 text-left text-[13px] ${on || unread ? 'font-semibold' : 'font-medium'}" data-act="tab-open" data-v="${addr}" title="${a ? `${title} · ${a.project}` : title}">${c?.closed ? html`<span class="shrink-0 [&_.ic]:size-3.5" title="${t('closed')}">${Icon.of('lock')}</span>` : ''}<span class="min-w-0 truncate">${title}</span>${unread ? html`<span class="size-2 shrink-0 rounded-full bg-primary"></span>` : ''}</button>
        <button class="state-layer mr-1.5 grid size-6 shrink-0 place-items-center rounded-full [&_.ic]:size-3.5 ${on ? '' : 'opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100 pointer-coarse:hidden'}" data-act="tab-close" data-v="${addr}" aria-label="${t('Close tab {title}', { title })}" title="${t('Close tab')}">${Icon.of('close')}</button></div>`;
    });
    const back = this.app.currentAddress ? html`<button class="${ui.iconBtn} ml-1 size-9 self-center min-[840px]:hidden" data-act="back" aria-label="${t('Back to conversations')}">${Icon.of('back')}</button>` : '';
    return html`${back}<div class="tab-strip flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto px-2 pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">${Html.join(tabs)}</div>${this.tools()}`;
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
      <button class="${ui.iconBtn} size-8 max-[840px]:hidden" data-act="details" aria-label="${t('Members and files')}" title="${t('Members and files')}">${Icon.of('info')}</button></div>`;
  }

  protected override afterRender(): void {
    // One row, scrolled sideways: the one shown stays in sight.
    this.root.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.root.classList.toggle('!hidden', !this.app.tabs.all.length && !this.app.currentAddress);
  }

  private goTo(uid: string | null): void {
    if (uid) this.app.swap(pathOf({ kind: 'c', uid }));
    else this.app.back();
  }

  private close(uid: string): void {
    const next = this.app.tabs.close(uid);
    if (uid === this.app.currentUid) this.goTo(next);
    else this.render();
  }
}
