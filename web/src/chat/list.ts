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
    super('aside', 'flex min-h-0 min-w-0 flex-col border-r border-outline-variant bg-surface-container max-[840px]:group-data-[pane=chat]/app:hidden');
    this.actions = {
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
        if (a) this.app.go(this.app.pathTo(a));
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
    this.dragging();
    this.root.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.classList.contains('list-q')) {
        this.query = el.value.trim().toLowerCase();
        this.drawRows();
      }
    });
  }

  /**
   * A person drags a conversation to put it in order, a line showing where
   * it goes, or onto another project (its heading, or one of its rows) to
   * move it there, after asking. The order is everyone's (access).
   */
  private dragging(): void {
    let dragged: Address | null = null;
    const clear = () => this.root.querySelectorAll('[data-drop]').forEach((el) => el.removeAttribute('data-drop'));
    // Where a drop at e goes: before or after a row of the same project, or
    // into another project.
    const target = (e: DragEvent): { el: HTMLElement; mode: 'before' | 'after' | 'into'; project: string; name?: string } | null => {
      if (!dragged) return null;
      const el = e.target as Element;
      const row = el.closest<HTMLElement>('[data-act=open]');
      const head = el.closest<HTMLElement>('[data-proj]');
      if (row) {
        const a = Address.parse(row.dataset['v'] ?? '');
        if (!a || !ConversationSheet.targets(this.app, '').includes(a.project)) return null;
        if (a.project !== dragged.project) {
          const h = this.root.querySelector<HTMLElement>(`[data-proj="${CSS.escape(a.project)}"]`);
          return h ? { el: h, mode: 'into', project: a.project } : null;
        }
        if (a.name === dragged.name) return null;
        const r = row.getBoundingClientRect();
        return { el: row, mode: e.clientY > r.top + r.height / 2 ? 'after' : 'before', project: a.project, name: a.name };
      }
      if (head?.dataset['proj'] && head.dataset['proj'] !== dragged.project) return { el: head, mode: 'into', project: head.dataset['proj'] ?? '' };
      return null;
    };
    this.root.addEventListener('dragstart', (e) => {
      const row = (e.target as Element).closest<HTMLElement>('[data-act=open][draggable=true]');
      if (!row || !e.dataTransfer) return;
      dragged = Address.parse(row.dataset['v'] ?? '');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', row.dataset['v'] ?? '');
      row.classList.add('opacity-50');
    });
    this.root.addEventListener('dragover', (e) => {
      const to = target(e);
      clear();
      if (!to) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      to.el.dataset['drop'] = to.mode;
    });
    this.root.addEventListener('drop', (e) => {
      const to = target(e);
      clear();
      const from = dragged;
      dragged = null;
      if (!to || !from) return;
      e.preventDefault();
      const c = this.app.store.conversation(from);
      if (!c) return;
      if (to.mode === 'into') {
        ConversationSheet.move(this.app, from.project, c, to.project);
        return;
      }
      // After a row is before the one that follows it, leaving out the one dragged.
      let before = to.name ?? '';
      if (to.mode === 'after') {
        const rest = (this.app.store.conversations.get(to.project) ?? []).filter((x) => x.name !== from.name);
        before = rest[rest.findIndex((x) => x.name === to.name) + 1]?.name ?? '';
      }
      void ConversationSheet.place(this.app, from.project, from.name, before);
    });
    this.root.addEventListener('dragend', () => {
      dragged = null;
      clear();
      this.root.querySelectorAll('.opacity-50').forEach((el) => el.classList.remove('opacity-50'));
    });
  }

  protected view(): Html {
    const me = this.app.store.me;
    return html`<div class="flex shrink-0 items-center gap-2 px-4 pt-3 pb-2"><div class="flex flex-1 items-center gap-2 text-lg font-bold tracking-[-.01em] [&_svg]:size-[26px] [&_svg]:text-primary" title="cafard">${Icon.logo}<span class="sr-only">cafard</span></div>
        <span class="live-slot contents"></span>${LangMenu.view(true)}${ThemeSwitch.view('sm')}
        <button class="${ui.iconBtn}" data-act="profile" aria-label="${t('Your profile')}" title="${me?.display_name || me?.name || ''}">${me ? Avatar.of(me, 'sm') : ''}</button>
</div>
      <label class="${look.search} mx-4 mb-2 h-[38px] shrink-0">${Icon.of('search')}<input class="list-q" type="search" placeholder="${t('Search conversations')}" value="${this.query}" autocomplete="off"></label>
      <nav class="list flex-1 overflow-y-auto pb-4" aria-label="${t('Conversations')}"></nav>`;
  }

  protected override afterRender(): void {
    this.drawRows();
  }

  /** Draws the rows only, so the search keeps its focus. */
  drawRows(): void {
    const list = this.find('.list');
    if (!list) return;
    const current = this.app.currentAddress?.toString();
    this.app.tabBar.render();
    const groups: Html[] = [];
    for (const p of this.app.store.projects) {
      // In the server's order, which people set by dragging: the same for everyone.
      const cs = (this.app.store.conversations.get(p.name) ?? [])
        .filter((c) => !this.query || c.title.toLowerCase().includes(this.query) || (c.last?.text ?? '').toLowerCase().includes(this.query));
      if (!cs.length && this.query) continue;
      const add = p.archived ? '' : html`<button class="state-layer -my-1.5 grid size-7 place-items-center rounded-full text-on-surface-variant [&_.ic]:size-4" data-act="new-in" data-v="${p.name}" aria-label="${t('New conversation in {project}', { project: p.name })}" title="${t('New conversation in {project}', { project: p.name })}">${Icon.of('plus')}</button>`;
      groups.push(html`<div class="${look.sec} flex items-center justify-between gap-2 pr-3 data-[drop=into]:bg-primary-container data-[drop=into]:text-on-primary-container" data-proj="${p.archived ? '' : p.name}"><span class="truncate">${p.archived ? t('{project} · archived', { project: p.name }) : p.name}</span>${add}</div>`);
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
    const row = selected ? 'bg-primary-container text-on-primary-container' : 'hover:bg-surface-high';
    const dim = selected ? 'opacity-80' : 'text-on-surface-variant';
    // With a mouse the row keeps a column on its right for its ⋮, so the
    // ⋮ never covers the time or the count.
    const archived = this.app.store.projects.find((p) => p.name === project)?.archived;
    // A person with a mouse drags a row to put it in order or move it; a
    // touch screen keeps its long press for the menu, which has Move to.
    const drag = !archived && ConversationSheet.canArrange(this.app) && matchMedia('(pointer: fine)').matches;
    const button = html`<button class="pointer-coarse:select-none [-webkit-touch-callout:none] flex w-full items-center gap-3 py-[9px] pl-4 text-left data-[drop=after]:shadow-[inset_0_-2px_0_var(--color-primary)] data-[drop=before]:shadow-[inset_0_2px_0_var(--color-primary)] ${archived ? 'pr-4' : 'pr-4 pointer-fine:pr-9'} ${row}" draggable="${String(drag)}" data-act="open" data-v="${c.address}" aria-current="${String(selected)}">${Avatar.project(project)}
      <span class="min-w-0 flex-1"><span class="flex items-baseline gap-2"><span class="min-w-0 flex-1 truncate ${c.closed ? 'font-medium opacity-70' : unread ? 'font-bold' : 'font-medium'}">${c.title}</span><span class="shrink-0 text-xs tabular-nums ${dim}">${listTime(c.last_at)}</span></span>
      <span class="mt-0.5 flex items-center gap-1.5"><span class="min-w-0 flex-1 truncate text-[13px] ${unread ? 'font-medium text-on-surface' : dim}">${preview}</span>${tag}</span></span></button>`;
    // The ⋮ a mouse finds on a row: the row's menu. A touch screen opens the
    // same with a long press.
    const more = archived ? '' : html`<button class="state-layer absolute top-1/2 right-1 hidden h-10 w-7 -translate-y-1/2 place-items-center rounded-full text-on-surface-variant group-focus-within:grid group-hover:grid pointer-coarse:!hidden [&_.ic]:size-[18px]" data-act="conv-menu" data-v="${c.address}" aria-label="${t('Conversation options')}" title="${t('Conversation options')}">${Icon.of('more')}</button>`;
    return html`<div class="group relative">${button}${more}</div>`;
  }
}
