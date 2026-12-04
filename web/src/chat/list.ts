import { Component, swallowNextClick } from '@shared/component';
import { time } from '@shared/format';
import { Html, html } from '@shared/html';
import { i18n, n, t } from '@shared/i18n';
import { Icon } from '@shared/icons';
import { ui } from '@shared/ui';
import { Avatar, LangMenu, ThemeSwitch } from '@shared/widgets';
import type { ChatApp } from './app';
import { pathOf } from './route';
import { Address } from './store';
import { ConversationSheet } from './convsheet';
import type { Point } from './look';
import { look } from './look';
import type { Conversation } from './types';

/** When a conversation last moved, as the list shows it: 5 min, 14:02, Yesterday. */
function listTime(iso: string | undefined): string {
  if (!iso) return '';
  const m = (Date.now() - new Date(iso).getTime()) / 60000;
  if (m < 1) return t('now');
  if (m < 60) return t('{n} min', { n: Math.floor(m) });
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return d.toLocaleTimeString(i18n.locale, { hour: '2-digit', minute: '2-digit' });
  return time.when(iso).replace(/ \d\d:\d\d$/, '');
}

/**
 * ConversationList is the left pane: every conversation of every project,
 * grouped by project, most recently active first, closed ones last. Three
 * things on screen (docs/design.md, "The chat app"): projects as headers,
 * conversations as rows, and the members behind them.
 */
export class ConversationList extends Component {
  private query = '';
  private pressTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly app: ChatApp) {
    super('aside', 'flex min-h-0 min-w-0 flex-col border-r border-outline-variant bg-surface-low max-[840px]:group-data-[pane=chat]/app:hidden');
    this.actions = {
      'tab-close': (el) => this.closeTab(el.dataset['v'] ?? ''),
      profile: () => this.app.openProfile(),
      lang: (el) => LangMenu.choose(el),
      theme: (el) => ThemeSwitch.choose(el),
      // Each project's + starts a conversation in it, named from the start.
      'new-in': (el) => this.app.go(pathOf({ kind: 'new', project: el.dataset['v'] ?? '' })),
      'conv-menu': (el) => {
        const r = el.getBoundingClientRect();
        this.openMenu(el.dataset['v'] ?? '', { x: r.left, y: r.bottom + 4 });
      },
      open: (el) => {
        const a = Address.parse(el.dataset['v'] ?? '');
        if (a) this.app.go(pathOf({ kind: 'conversation', project: a.project, name: a.name }));
      },
    };
    // A long press on a row opens its menu, as the ⋯ does with a mouse; a
    // right click does on a desktop.
    this.root.addEventListener('pointerdown', (e) => {
      const row = (e.target as Element).closest<HTMLElement>('[data-act=open]');
      if (!row || !e.isPrimary || e.pointerType === 'mouse') return;
      const x = e.clientX, y = e.clientY;
      const cancel = (m: PointerEvent) => {
        if (m.type !== 'pointermove' || Math.hypot(m.clientX - x, m.clientY - y) > 10) this.cancelPress();
      };
      this.pressTimer = setTimeout(() => {
        swallowNextClick();
        navigator.vibrate?.(15);
        this.openMenu(row.dataset['v'] ?? '');
      }, 450);
      for (const ev of ['pointerup', 'pointercancel', 'pointermove'] as const) row.addEventListener(ev, cancel, { once: ev !== 'pointermove' });
    });
    this.root.addEventListener('contextmenu', (e) => {
      const row = (e.target as Element).closest<HTMLElement>('[data-act=open]');
      if (!row) return;
      e.preventDefault();
      this.openMenu(row.dataset['v'] ?? '', { x: e.clientX, y: e.clientY });
    });
    this.root.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.classList.contains('list-q')) {
        this.query = el.value.trim().toLowerCase();
        this.drawRows();
      }
    });
  }

  protected view(): Html {
    const me = this.app.store.me;
    return html`<div class="flex shrink-0 items-center gap-2 px-4 pt-3 pb-2"><div class="flex flex-1 items-center gap-2 text-lg font-bold tracking-[-.01em] [&_svg]:size-[26px] [&_svg]:text-primary" title="cafard">${Icon.logo}<span class="sr-only">cafard</span></div>
        <span class="live-slot contents"></span>${LangMenu.view(true)}${ThemeSwitch.view('sm')}
        <button class="${ui.iconBtn}" data-act="profile" aria-label="${t('Your profile')}" title="${me?.display_name || me?.name || ''}">${me ? Avatar.of(me, 'sm') : ''}</button>
</div>
      <div class="tabs flex shrink-0 gap-1.5 overflow-x-auto px-4 pb-2.5 [scrollbar-width:none] empty:hidden [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="${t('Open conversations')}"></div>
      <label class="${look.search} mx-4 mb-2 h-[38px] shrink-0">${Icon.of('search')}<input class="list-q" type="search" placeholder="${t('Search conversations')}" value="${this.query}" autocomplete="off"></label>
      <nav class="list flex-1 overflow-y-auto pb-4" aria-label="${t('Conversations')}"></nav>`;
  }

  protected override afterRender(): void {
    this.drawRows();
  }

  /**
   * The open conversations as tabs, as a browser's: the one shown is
   * filled; × closes one, and closing the one shown goes to its neighbour.
   */
  private drawTabs(current: string | undefined): void {
    const box = this.find('.tabs');
    if (!box) return;
    const store = this.app.store;
    // A tab whose conversation went (deleted, or its project left) goes too,
    // once its project's list is known.
    this.app.tabs.keep((addr) => {
      const a = Address.parse(addr);
      if (!a || !store.projects.some((p) => p.name === a.project)) return !store.projects.length;
      return !store.conversations.has(a.project) || !!store.conversation(a);
    });
    box.innerHTML = Html.join(this.app.tabs.all.map((addr) => {
      const a = Address.parse(addr);
      const c = a ? store.conversation(a) : undefined;
      const on = addr === current;
      const title = c?.title ?? a?.name ?? addr;
      return html`<div class="group/tab inline-flex h-8 max-w-[170px] shrink-0 items-center rounded-full ${on ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container text-on-surface-variant'}" role="tab" aria-selected="${String(on)}">
        <button class="min-w-0 truncate py-1 pr-1 pl-3 text-left text-[13px] ${on ? 'font-semibold' : 'font-medium'} ${c?.unread ? 'text-on-surface' : ''}" data-act="open" data-v="${addr}" title="${a ? `${title} · ${a.project}` : title}">${title}</button>
        <button class="state-layer mr-1 grid size-6 shrink-0 place-items-center rounded-full [&_.ic]:size-3.5" data-act="tab-close" data-v="${addr}" aria-label="${t('Close tab {title}', { title })}" title="${t('Close tab')}">${Icon.of('close')}</button></div>`;
    })).value;
    // One row, scrolled sideways: the one shown stays in sight.
    box.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private closeTab(addr: string): void {
    const next = this.app.tabs.close(addr);
    if (addr === this.app.currentAddress?.toString()) {
      const a = next ? Address.parse(next) : null;
      this.app.go(a ? pathOf({ kind: 'conversation', project: a.project, name: a.name }) : pathOf({ kind: 'list' }));
    } else {
      this.drawRows();
    }
  }

  /** Draws the rows only, so the search keeps its focus. */
  drawRows(): void {
    const list = this.find('.list');
    if (!list) return;
    const current = this.app.currentAddress?.toString();
    this.drawTabs(current);
    const groups: Html[] = [];
    for (const p of this.app.store.projects) {
      const cs = (this.app.store.conversations.get(p.name) ?? [])
        .filter((c) => !this.query || c.title.toLowerCase().includes(this.query) || (c.last?.text ?? '').toLowerCase().includes(this.query))
        .sort((a, b) => Number(!!a.closed) - Number(!!b.closed) || (b.last_at ?? '').localeCompare(a.last_at ?? ''));
      if (!cs.length && this.query) continue;
      const add = p.archived ? '' : html`<button class="state-layer -my-1.5 grid size-7 place-items-center rounded-full text-on-surface-variant [&_.ic]:size-4" data-act="new-in" data-v="${p.name}" aria-label="${t('New conversation in {project}', { project: p.name })}" title="${t('New conversation in {project}', { project: p.name })}">${Icon.of('plus')}</button>`;
      groups.push(html`<div class="${look.sec} flex items-center justify-between gap-2 pr-3"><span class="truncate">${p.archived ? t('{project} · archived', { project: p.name }) : p.name}</span>${add}</div>`);
      if (!cs.length) groups.push(html`<p class="pt-0.5 pr-4 pb-2.5 pl-[68px] text-[13px] text-on-surface-variant">${t('No conversation yet.')}</p>`);
      for (const c of cs) groups.push(this.row(p.name, c, c.address === current));
    }
    list.innerHTML = (groups.length ? Html.join(groups) : html`<p class="${look.empty}">${this.query ? t('No conversation matches.') : t('You are in no project yet. Ask an admin to add you to one.')}</p>`).value;
  }

  private cancelPress(): void {
    clearTimeout(this.pressTimer);
    this.pressTimer = undefined;
  }

  private openMenu(address: string, at?: Point): void {
    this.cancelPress();
    const a = Address.parse(address);
    if (!a) return;
    const p = this.app.store.projects.find((x) => x.name === a.project);
    const c = this.app.store.conversation(a);
    // An archived project is read-only: nothing to change there.
    if (!p || p.archived || !c) return;
    ConversationSheet.open(this.app, a.project, c, at);
  }

  private row(project: string, c: Conversation, selected: boolean): Html {
    const last = c.last;
    const body = last ? last.text || (last.files ? n(last.files, '{n} file', '{n} files') : '') : '';
    const preview = !last ? t('No message yet')
      : last.author === this.app.store.me?.name ? t('You: {text}', { text: body })
      : t('{author}: {text}', { author: last.author, text: body });
    // As in Discord: a mention is a count, the rest unread is the title in
    // bold and a dot.
    const unread = !!c.unread && !selected;
    const tag = c.mentions && !selected ? html`<span class="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-primary px-1.5 text-[11.5px] font-bold text-on-primary" title="${n(c.mentions, '{n} mention', '{n} mentions')}">@${c.mentions}</span>`
      : unread ? html`<span class="size-2.5 shrink-0 rounded-full bg-primary" title="${t('Unread')}"></span>`
      : c.live ? html`<span class="${look.live}">${t('live')}</span>`
      : c.closed ? html`<span class="${ui.pill.muted} shrink-0">${t('closed')}</span>` : Html.empty;
    // The open conversation is in the primary container, its time and
    // preview in its own colour rather than the others' grey.
    const row = selected ? 'bg-primary-container text-on-primary-container' : 'hover:bg-surface-container';
    const dim = selected ? 'opacity-80' : 'text-on-surface-variant';
    // With a mouse the row keeps a column on its right for its ⋮, so the
    // ⋮ never covers the time or the count.
    const archived = this.app.store.projects.find((p) => p.name === project)?.archived;
    const button = html`<button class="pointer-coarse:select-none [-webkit-touch-callout:none] flex w-full items-center gap-3 py-[9px] pl-4 text-left ${archived ? 'pr-4' : 'pr-4 pointer-fine:pr-9'} ${row}" data-act="open" data-v="${c.address}" aria-current="${String(selected)}">${Avatar.project(project)}
      <span class="min-w-0 flex-1"><span class="flex items-baseline gap-2"><span class="min-w-0 flex-1 truncate ${c.closed ? 'font-medium opacity-70' : unread ? 'font-bold' : 'font-medium'}">${c.title}</span><span class="shrink-0 text-xs tabular-nums ${dim}">${listTime(c.last_at)}</span></span>
      <span class="mt-0.5 flex items-center gap-1.5"><span class="min-w-0 flex-1 truncate text-[13px] ${unread ? 'font-medium text-on-surface' : dim}">${preview}</span>${tag}</span></span></button>`;
    // The ⋮ a mouse finds on a row: the row's menu. A touch screen opens the
    // same with a long press.
    const more = archived ? '' : html`<button class="state-layer absolute top-1/2 right-1 hidden h-10 w-7 -translate-y-1/2 place-items-center rounded-full text-on-surface-variant group-focus-within:grid group-hover:grid pointer-coarse:!hidden [&_.ic]:size-[18px]" data-act="conv-menu" data-v="${c.address}" aria-label="${t('Conversation options')}" title="${t('Conversation options')}">${Icon.of('more')}</button>`;
    return html`<div class="group relative">${button}${more}</div>`;
  }
}
