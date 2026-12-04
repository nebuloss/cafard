import { Component, mayAutofocus, swallowNextClick } from '@shared/component';
import { Bytes } from '@shared/format';
import { Html, html } from '@shared/html';
import { i18n, n, t } from '@shared/i18n';
import { Icon } from '@shared/icons';
import { Toaster } from '@shared/toast';
import { ui } from '@shared/ui';
import { Avatar, KindName } from '@shared/widgets';
import type { ChatApp } from './app';
import { Albums, type Item } from './album';
import { pathOf } from './route';
import { Composer } from './composer';
import { download, look } from './look';
import { MembersPanel } from './memberspanel';
import { DetailsSheet, ImageViewer, MessageSheet } from './sheets';
import { Address, type Thread } from './store';
import { MessageText } from './text';
import type { FileInfo, Member, Message, Project } from './types';

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString(i18n.locale, { hour: '2-digit', minute: '2-digit' });

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return t('Today');
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return t('Yesterday');
  return d.toLocaleDateString(i18n.locale, { day: 'numeric', month: 'short' });
}

// A message's text: what text.ts makes of it carries no class but
// .mention, so its code, links and mentions are styled from here. In my
// own bubble, on the primary container, they take its colour.
const TEXT =
  'text-[14.5px] whitespace-pre-wrap [overflow-wrap:anywhere] [&_code]:rounded-md3-xs [&_code]:bg-surface-high [&_code]:px-[5px] [&_code]:py-px [&_code]:font-mono [&_code]:text-[.92em] [&_a]:underline [&_a]:underline-offset-2 [&_.mention]:font-semibold';
const TEXT_THEIRS = '[&_a]:text-primary [&_.mention]:text-primary';
const TEXT_MINE = '[&_.mention]:underline [&_.mention]:underline-offset-2';

/** A text file the timeline shows as a card with its last lines. */
export function isLog(f: FileInfo): boolean {
  return !!f.lines_url;
}

/**
 * ConversationView is the right pane: one conversation's header, its
 * timeline, and the composer. With no address it is a new conversation,
 * started by sending to it in a project chosen above the composer.
 */
export class ConversationView extends Component {
  private thread: Thread | null = null;
  private members: Member[] = [];
  /** The members' column, for a conversation that exists. */
  private readonly panel: MembersPanel | null;
  private readonly composer: Composer;
  private renaming = false;
  private project: string;
  /** The last three lines of each log card, by file id, with the size they were read at. */
  private readonly tails = new Map<number, { size: number; lines: string[] }>();
  private dragDepth = 0;
  /** Each bubble's photos, by its first message's id, for the viewer. */
  private readonly photoSets = new Map<number, ReturnType<typeof Albums.photos>>();
  private press: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
  /** The title typed for a new conversation, kept across redraws. */
  private newTitle = '';
  /** The message being edited in its bubble, if any. */
  private editing: number | null = null;

  constructor(
    private readonly app: ChatApp,
    readonly address: Address | null,
    project?: string,
  ) {
    super('main', look.pane);
    this.project = address?.project ?? project ?? this.openProjects()[0]?.name ?? '';
    this.panel = address ? new MembersPanel(app, address.project) : null;
    this.composer = new Composer({
      send: (text, files) => this.send(text, files),
      members: () => this.members.filter((m) => m.name !== this.app.store.me?.name),
      placeholder: address ? t('Message, or drop a file') : t('Write the first message, or drop a file'),
      editLast: () => this.editLast(),
    });
    this.actions = {
      back: () => this.app.back(),
      rename: () => {
        this.renaming = true;
        this.drawHead();
      },
      details: () => this.openDetails(),
      earlier: async () => {
        await this.app.attempt(() => this.thread?.earlier() ?? Promise.resolve());
        this.drawTimeline(false);
      },
      img: (el) => this.openImage(Number(el.dataset['g']), Number(el.dataset['v'])),
      // The hover toolbar, as Discord's.
      'm-copy': (el) => void this.copyText(Number(el.dataset['v'])),
      'm-download': (el) => void download(MessageSheet.savable(this.messagesOf(el.dataset['v'] ?? ''))),
      'm-edit': (el) => this.startEdit(Number(el.dataset['v'])),
      'm-delete': (el, e) => {
        const msgs = this.messagesOf(el.dataset['v'] ?? '');
        // Shift skips the question, as in Discord.
        if ((e as MouseEvent).shiftKey) void MessageSheet.deleteAll(this.app, msgs).then(() => this.drawTimeline(false));
        else MessageSheet.open(this.app, msgs, true, this.sheetHooks(), 'delete');
      },
      'edit-save': () => void this.saveEdit(),
      'edit-cancel': () => this.cancelEdit(),

      log: (el) => this.openLog(Number(el.dataset['v'])),
    };
    this.root.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.classList.contains('new-title')) this.newTitle = el.value;
    });
    // The project of a new conversation, under its name: the + of a project
    // chose it, and it can still be changed there.
    this.root.addEventListener('change', (e) => {
      const el = e.target as HTMLSelectElement;
      if (!el.classList.contains('new-project')) return;
      this.project = el.value;
      history.replaceState(history.state, '', pathOf({ kind: 'new', project: el.value }));
    });
    // Enter in the name goes on to the message, which is what creates it.
    this.root.addEventListener('keydown', (e) => {
      if (!(e.target as Element).classList.contains('new-title') || e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      this.find<HTMLTextAreaElement>('.composer textarea, textarea')?.focus();
    });
    this.root.addEventListener('keydown', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.classList.contains('head-title-input')) {
        if (e.key === 'Enter') void this.saveTitle(el.value);
        if (e.key === 'Escape') {
          this.renaming = false;
          this.drawHead();
        }
      }
    });
    // A long press on a message opens what can be done with it (MessageSheet),
    // as on a phone's messages app; a right click does on a desktop.
    this.root.addEventListener('pointerdown', (e) => {
      const el = (e.target as Element).closest<HTMLElement>('[data-ids]');
      if (!el || !e.isPrimary || this.editing !== null || (e.target as Element).closest('.msg-tools')) return;
      this.cancelPress();
      this.press = { x: e.clientX, y: e.clientY, timer: setTimeout(() => {
        this.press = null;
        swallowNextClick();
        navigator.vibrate?.(15);
        this.openSheet(el);
      }, 450) };
    });
    this.root.addEventListener('pointermove', (e) => {
      if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 10) this.cancelPress();
    });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave'] as const) this.root.addEventListener(ev, () => this.cancelPress());
    this.root.addEventListener('contextmenu', (e) => {
      const el = (e.target as Element).closest<HTMLElement>('[data-ids]');
      if (!el) return;
      e.preventDefault();
      // A right click is a mouse's: the menu opens where it was clicked.
      this.openSheet(el, { x: e.clientX, y: e.clientY });
    });
    // In the bubble being edited: Enter saves and Escape cancels, as in
    // Discord; on a phone Enter makes a new line and the button saves.
    this.root.addEventListener('keydown', (e) => {
      if (!(e.target as Element).classList.contains('edit-text')) return;
      const touch = matchMedia('(pointer: coarse)').matches;
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !touch) {
        e.preventDefault();
        void this.saveEdit();
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        this.cancelEdit();
      }
    });
    this.root.addEventListener('focusout', (e) => {
      const el = e.target as HTMLInputElement;
      if (el.classList.contains('head-title-input') && this.renaming) void this.saveTitle(el.value);
    });
    // Drop a file anywhere on the conversation.
    this.root.addEventListener('dragenter', (e) => {
      if (e.dataTransfer?.types.includes('Files')) {
        this.dragDepth++;
        this.find('.drop')?.removeAttribute('hidden');
      }
    });
    this.root.addEventListener('dragleave', () => {
      if (--this.dragDepth <= 0) {
        this.dragDepth = 0;
        this.find('.drop')?.setAttribute('hidden', '');
      }
    });
    this.root.addEventListener('dragover', (e) => e.preventDefault());
    this.root.addEventListener('drop', (e) => {
      e.preventDefault();
      this.dragDepth = 0;
      this.find('.drop')?.setAttribute('hidden', '');
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) this.composer.stage(files);
    });
  }

  private openProjects(): Project[] {
    return this.app.store.projects.filter((p) => !p.archived);
  }

  /** Shows or hides the members' column, and keeps the choice. */
  toggleMembers(): void {
    MembersPanel.shown = !MembersPanel.shown;
    this.panel?.render();
  }

  /** The members of this conversation's project, as last read. */
  get memberList(): readonly Member[] {
    return this.app.store.members.get(this.project) ?? this.members;
  }

  /** Opens the details: the address, the files, closing it. */
  openDetails(): void {
    if (this.address) this.app.layer.open(new DetailsSheet(this.app, this.address), 'right', undefined, look.sideSheet);
  }

  /** Loads the conversation and its project's members, then draws. */
  async load(): Promise<void> {
    this.render();
    if (this.project) {
      this.members = (await this.app.attempt(() => this.app.store.loadMembers(this.project))) ?? [];
    }
    if (this.address) {
      this.thread = await this.app.attempt(() => this.app.store.thread(this.address as Address));
      if (!this.thread) {
        this.app.replace(pathOf({ kind: 'list' }));
        return;
      }
      // Opening it read it: the list's unread and mentions go.
      const c = this.app.store.conversation(this.address);
      if (c) Object.assign(c, { unread: 0, mentions: 0 });
      this.app.list.drawRows();
    }
    this.render();
    // A new conversation starts at its name; the composer is a Tab away.
    const name = this.address ? null : this.find<HTMLInputElement>('.new-title');
    if (name && mayAutofocus()) name.focus();
    else this.composer.focus();
  }

  /** Reads new messages after a notice, keeping the reader where they were unless at the end. */
  async refresh(): Promise<void> {
    if (!this.thread) return;
    const tl = this.find('.timeline');
    const atEnd = !tl || tl.scrollHeight - tl.scrollTop - tl.clientHeight < 80;
    await this.app.attempt(() => (this.thread as Thread).refresh());
    this.drawHead();
    this.drawTimeline(atEnd);
  }

  protected view(): Html {
    // The tab names the conversation, on a phone too (with the way back),
    // so only a new conversation has a header: its name is typed there.
    return html`<header class="chat-head flex min-h-[60px] shrink-0 items-center gap-2.5 border-b border-outline-variant bg-surface py-2 pr-3 pl-2 min-[840px]:pl-5 ${this.address ? 'hidden' : ''}"></header>
      <div class="flex min-h-0 flex-1"><div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <div class="timeline flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-4 pt-4 pb-2 min-[840px]:px-6" aria-live="polite"></div>
      <div class="composer-slot"></div></div><div class="members-slot"></div></div>
      <div class="drop pointer-events-none absolute inset-2 z-[6] grid place-items-center rounded-2xl border-2 border-dashed border-primary bg-primary-container/85 text-base font-bold text-on-primary-container" hidden>${t('Drop to attach')}</div>`;
  }

  protected override afterRender(): void {
    this.drawHead();
    this.drawTimeline(true);
    this.$('.composer-slot').replaceWith(this.composer.root);
    if (!this.composer.root.childElementCount) this.composer.render();
    if (this.panel) {
      this.$('.members-slot').replaceWith(this.panel.root);
      this.panel.render();
    }
  }

  /** The new conversation's project: a choice where there is more than one. */
  private projectPicker(subClass: string): Html {
    const open = this.openProjects();
    if (open.length < 2) return html`<div class="${subClass} px-1.5">${this.project ?? ''}</div>`;
    return html`<select class="new-project ${subClass} -ml-0.5 max-w-full rounded-md border border-transparent bg-transparent py-0.5 pr-1 pl-1.5 font-semibold hover:border-outline-variant focus:border-primary focus:outline-none" aria-label="${t('Project')}">${Html.join(open.map((p) => html`<option value="${p.name}" ${p.name === this.project ? Html.raw('selected') : ''}>${p.name}</option>`))}</select>`;
  }

  private drawHead(): void {
    const head = this.find('.chat-head');
    if (!head) return;
    const back = html`<button class="${ui.iconBtn} min-[840px]:hidden" data-act="back" aria-label="${t('Back to conversations')}">${Icon.of('back')}</button>`;
    const titleClass = 'block max-w-full truncate rounded-md text-left text-base font-bold';
    const subClass = 'truncate text-[12.5px] text-on-surface-variant';
    if (!this.address) {
      // Named from the start, or after its first message if left empty.
      head.innerHTML = html`${back}<div class="min-w-0 flex-1"><input class="new-title w-full rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-base font-bold outline-none placeholder:font-semibold placeholder:text-on-surface-variant hover:border-outline-variant focus:border-primary" value="${this.newTitle}" maxlength="120" placeholder="${t('Name the new conversation')}" aria-label="${t('Conversation title')}">${this.projectPicker(subClass)}</div>`.value;
      return;
    }
    const c = this.thread?.conversation ?? this.app.store.conversation(this.address);
    const title = c?.title ?? this.address.name;
    const agents = this.members.filter((m) => m.kind === 'agent').length;
    const sub = [
      this.address.project,
      n(this.members.length, '{n} member', '{n} members'),
      agents ? n(agents, '{n} agent', '{n} agents') : '',
      c?.closed ? t('closed') : '',
    ].filter(Boolean).join(' · ');
    const stack = this.members.filter((m) => m.name !== this.app.store.me?.name).slice(0, 4).map((m) => Avatar.of(m, 'sm'));
    const titleEl = this.renaming
      ? html`<input class="head-title-input w-full rounded-md border border-primary bg-surface-lowest px-1.5 py-0.5 text-base font-bold outline-none" value="${title}" aria-label="${t('Conversation title')}" maxlength="120">`
      : html`<button class="${titleClass} hover:bg-surface-container" data-act="rename" title="${t('Rename')}">${title}</button>`;
    head.innerHTML = html`${back}<div class="min-w-0 flex-1">${titleEl}<div class="${subClass}">${sub}</div></div><button class="flex items-center gap-1.5 rounded-full py-1 pr-2 pl-3.5 hover:bg-surface-container" data-act="details" aria-label="${t('Members and files')}"><span class="flex *:-ml-2 *:border-2 *:border-surface">${stack}</span></button>`.value;
    if (this.renaming) {
      const input = head.querySelector<HTMLInputElement>('input');
      input?.focus();
      input?.select();
    }
  }

  private async saveTitle(value: string): Promise<void> {
    if (!this.renaming || !this.address) return;
    this.renaming = false;
    const title = value.trim();
    if (title && title !== this.thread?.conversation?.title) {
      await this.app.attempt(() => this.app.store.api.patch(`/projects/${this.address?.path.replace('/', '/conversations/')}`, { title }), t('Renamed.'));
      await this.refresh();
    } else {
      this.drawHead();
    }
  }

  private drawTimeline(toEnd: boolean): void {
    const tl = this.find('.timeline');
    if (!tl) return;
    if (!this.address) {
      tl.innerHTML = html`<div class="${look.empty}"><h2>${t('Start with a message or a file')}</h2>${this.openProjects().length ? '' : html`<p>${t('You are in no project you can post to.')}</p>`}</div>`.value;
      return;
    }
    if (!this.thread) {
      tl.innerHTML = html`<p class="${look.loading}">${t('Loading…')}</p>`.value;
      return;
    }
    const keepFrom = tl.scrollHeight - tl.scrollTop;
    // A live notice redraws while a message is edited: what was typed stays.
    const old = this.find<HTMLTextAreaElement>('.edit-text');
    const draft = old && Number(old.dataset['v']) === this.editing ? old.value : undefined;
    tl.innerHTML = this.timeline(this.thread).value;
    Component.sizeBars(tl);
    if (toEnd) tl.scrollTop = tl.scrollHeight;
    else tl.scrollTop = tl.scrollHeight - keepFrom;
    const box = this.find<HTMLTextAreaElement>('.edit-text');
    if (box) {
      if (draft !== undefined) box.value = draft;
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
      box.closest('[data-ids]')?.scrollIntoView({ block: 'nearest' });
    }
    void this.loadTails();
  }

  private timeline(th: Thread): Html {
    const me = this.app.store.me?.name;
    const text = new MessageText(new Set(this.members.map((m) => m.name)));
    const parts: Html[] = [];
    if (th.hasEarlier) parts.push(html`<button class="${ui.btn('tonal')} mt-1 mb-3 self-center" data-act="earlier">${t('Earlier messages')}</button>`);
    // A deleted message goes from the timeline, as in Discord; agents are
    // still told that it was there (agent.writeMessage).
    const shown = th.messages.filter((m) => !m.deleted);
    if (!shown.length) parts.push(html`<div class="${look.empty}"><h2>${t('Nothing here yet')}</h2></div>`);
    const myLast = [...shown].reverse().find((m) => m.author.name === me);
    this.photoSets.clear();
    let prev: Message | undefined;
    for (const item of Albums.group(shown)) {
      const m = item.messages[0] as Message;
      const newDay = !prev || new Date(prev.at).toDateString() !== new Date(m.at).toDateString();
      if (newDay) parts.push(html`<div class="my-2.5 self-center rounded-full bg-surface-container px-3 py-[3px] text-xs text-on-surface-variant">${dayLabel(m.at)}</div>`);
      const first = !prev || prev.author.name !== m.author.name || new Date(m.at).getTime() - new Date(prev.at).getTime() > 5 * 60000 || newDay;
      // A new author is set apart from the message above, unless a day
      // divider already is.
      parts.push(this.bubble(item, m.author.name === me, first, first && !newDay, text));
      if (myLast && item.messages.some((x) => x.id === myLast.id)) parts.push(this.receipt(th, myLast));
      prev = item.messages[item.messages.length - 1];
    }
    return Html.join(parts);
  }

  /** One bubble: a message, or an album of photos sent one message at a time. */
  private bubble(item: Item, mine: boolean, first: boolean, spaced: boolean, text: MessageText): Html {
    const m = item.messages[0] as Message;
    const last = item.messages[item.messages.length - 1] as Message;
    const a = m.author;
    const name = a.removed ? t('{name} (removed)', { name: a.display_name || a.name }) : a.display_name || a.name;
    const meta = first && !mine ? html`<div class="flex items-center gap-1.5 text-xs"><span class="font-bold">${name}</span>${a.kind !== 'person' ? html`<span class="${ui.kind[a.kind] ?? ''}">${KindName.of(a.kind)}</span>` : ''}<time class="text-on-surface-variant tabular-nums">${hhmm(m.at)}</time></div>` : Html.empty;
    const photos = Albums.photos(item);
    this.photoSets.set(m.id, photos);
    const imgs = photos.length ? this.grid(m.id, photos) : Html.empty;
    const others = item.messages.flatMap((x) => (x.deleted ? [] : (x.files ?? []).filter((f) => !photos.some((p) => p.file.id === f.id)))).map((f) => this.file(f));
    const avatar = !mine ? (first ? html`<span class="mb-0.5 flex">${Avatar.of(a, 'sm')}</span>` : html`<span class="w-7 shrink-0"></span>`) : Html.empty;
    // The first bubble of a run points at its author: a sharper corner on
    // the author's side.
    const bubble = mine
      ? `border-transparent bg-primary-container text-on-primary-container ${first ? 'rounded-br-md' : ''}`
      : `border-outline-variant bg-surface-low ${first ? 'rounded-bl-md' : ''}`;
    const edited = item.messages.length === 1 && m.edited ? html`<span>${t('edited')}</span> · ` : '';
    const timeOnly = html`<span class="self-end text-[11px] ${mine ? 'opacity-70' : 'text-on-surface-variant'}">${edited}${hhmm(last.at)}</span>`;
    let body: Html;
    if (this.editing === m.id) {
      body = html`<textarea data-v="${String(m.id)}" class="edit-text min-h-16 w-[min(480px,72vw)] resize-y rounded-lg border border-outline bg-surface-lowest px-2.5 py-2 text-[14.5px] text-on-surface outline-none focus:border-primary" aria-label="${t('Edit message')}">${m.text ?? ''}</textarea>
        <div class="flex items-center justify-end gap-2 text-xs"><span class="mr-auto opacity-70 pointer-coarse:hidden">${t('Escape to cancel · Enter to save')}</span><button class="${ui.btn('text', 'sm')}" data-act="edit-cancel">${t('Cancel')}</button><button class="${ui.btn('filled', 'sm')}" data-act="edit-save">${t('Save')}</button></div>`;
    } else {
      body = html`${m.text ? html`<div class="${TEXT} ${mine ? TEXT_MINE : TEXT_THEIRS}">${text.render(m.text)}</div>` : ''}${imgs}${others}`;
    }
    // On a touch screen a press is the bubble's, not the browser's text
    // selection: copying is in MessageSheet.
    const tools = this.tools(item, mine);
    return html`<div class="group flex max-w-full items-end gap-2 ${mine ? 'justify-end' : ''} ${spaced ? 'mt-2.5' : ''}" data-ids="${item.messages.map((x) => x.id).join(',')}" data-mine="${String(mine)}">${avatar}<div class="relative flex max-w-[min(560px,84%)] min-w-0 flex-col gap-1.5 rounded-2xl border px-3 py-2 pointer-coarse:select-none [-webkit-touch-callout:none] ${bubble}">${tools}${meta}${body}${!first || mine ? timeOnly : ''}</div></div>`;
  }

  /**
   * Photos as a grid: one alone, two side by side, four at most, the last
   * saying how many more there are. All of them open in the viewer.
   */
  private grid(key: number, photos: ReturnType<typeof Albums.photos>): Html {
    const shown = photos.slice(0, 4);
    const more = photos.length - shown.length;
    const cols = photos.length === 1 ? 'grid-cols-1' : 'grid-cols-2';
    return html`<div class="grid w-[min(320px,100%)] gap-1 ${cols}">${shown.map((p, i) => {
      const span = photos.length === 3 && i === 0 ? 'col-span-2' : '';
      const plus = more > 0 && i === shown.length - 1
        ? html`<span class="absolute inset-0 grid place-items-center bg-black/45 text-xl font-bold text-white">+${more}</span>`
        : '';
      return html`<button class="relative block aspect-[4/3] overflow-hidden rounded-[10px] bg-surface-high ${span}" data-act="img" data-g="${String(key)}" data-v="${String(i)}" aria-label="${t('Open {name}', { name: p.file.name })}"><img class="block size-full object-cover" src="${p.file.url}" alt="${p.file.name}" loading="lazy" draggable="false">${plus}</button>`;
    })}</div>`;
  }

  /**
   * The toolbar a mouse finds over a message, as in Discord: Copy, and Edit
   * and Delete on one's own. Not on a touch screen, where a long press opens
   * the same as a sheet.
   */
  private tools(item: Item, mine: boolean): Html {
    const m = item.messages[0] as Message;
    if (m.deleted || this.editing === m.id) return Html.empty;
    const one = item.messages.length === 1 ? m : undefined;
    const BTN = 'state-layer grid size-8 place-items-center rounded-md text-on-surface-variant [&_.ic]:size-[18px]';
    const ids = item.messages.map((x) => x.id).join(',');
    const files = MessageSheet.savable(item.messages).length;
    const buttons = [
      files ? html`<button class="${BTN}" data-act="m-download" data-v="${ids}" title="${files > 1 ? t('Download all {n}', { n: files }) : t('Download')}" aria-label="${files > 1 ? t('Download all {n}', { n: files }) : t('Download')}">${Icon.of('download')}</button>` : '',
      one?.text ? html`<button class="${BTN}" data-act="m-copy" data-v="${String(m.id)}" title="${t('Copy')}" aria-label="${t('Copy')}">${Icon.of('copy')}</button>` : '',
      mine && one && one.text !== undefined ? html`<button class="${BTN}" data-act="m-edit" data-v="${String(m.id)}" title="${t('Edit')}" aria-label="${t('Edit')}">${Icon.of('pencil')}</button>` : '',
      mine ? html`<button class="${BTN} [&_.ic]:text-error" data-act="m-delete" data-v="${ids}" title="${t('Delete')}" aria-label="${t('Delete')}">${Icon.of('trash')}</button>` : '',
    ];
    if (!buttons.some(Boolean)) return Html.empty;
    return html`<div class="msg-tools absolute right-2 bottom-full -mb-2 z-[2] hidden items-center gap-0.5 rounded-lg border border-outline-variant bg-surface p-0.5 elevation-1 group-hover:flex pointer-coarse:!hidden">${buttons}</div>`;
  }

  private messagesOf(ids: string): Message[] {
    const set = new Set(ids.split(',').map(Number));
    return (this.thread?.messages ?? []).filter((m) => set.has(m.id));
  }

  private sheetHooks(): { changed: () => void; edit: (id: number) => void } {
    return { changed: () => this.drawTimeline(false), edit: (id) => this.startEdit(id) };
  }

  private startEdit(id: number): void {
    this.editing = id;
    this.drawTimeline(false);
  }

  private cancelEdit(): void {
    this.editing = null;
    this.drawTimeline(false);
    this.composer.focus();
  }

  /** ↑ in an empty composer: the last message of mine that has text. */
  private editLast(): boolean {
    const me = this.app.store.me?.name;
    const last = [...(this.thread?.messages ?? [])].reverse().find((m) => m.author.name === me && !m.deleted && m.text);
    if (!last) return false;
    this.startEdit(last.id);
    return true;
  }

  private async saveEdit(): Promise<void> {
    const id = this.editing;
    const box = this.find<HTMLTextAreaElement>('.edit-text');
    if (id === null || !box) return;
    const text = box.value.trim();
    const m = this.thread?.messages.find((x) => x.id === id);
    if (m && text === (m.text ?? '').trim()) return this.cancelEdit();
    const r = await this.app.attempt(() => this.app.store.api.patch(`/messages/${id}`, { text }));
    if (r === null) return;
    if (m) Object.assign(m, { text, edited: true });
    this.cancelEdit();
  }

  private async copyText(id: number): Promise<void> {
    const text = this.thread?.messages.find((m) => m.id === id)?.text ?? '';
    try {
      await navigator.clipboard.writeText(text);
      Toaster.show(t('Copied.'));
    } catch {
      Toaster.show(t('Select the text to copy it.'));
    }
  }

  /** Opens what can be done with a bubble's messages. */
  private openSheet(el: HTMLElement, at?: { x: number; y: number }): void {
    const ids = new Set((el.dataset['ids'] ?? '').split(',').map(Number));
    const messages = (this.thread?.messages ?? []).filter((m) => ids.has(m.id));
    if (messages.length) MessageSheet.open(this.app, messages, el.dataset['mine'] === 'true', this.sheetHooks(), 'menu', at);
  }

  private cancelPress(): void {
    if (this.press) clearTimeout(this.press.timer);
    this.press = null;
  }

  private file(f: FileInfo): Html {
    const gone = (why: string) => html`<div class="${look.fileCard} opacity-60"><span class="${look.fileMain}"><span class="${look.fileName}">${f.name}</span><span class="${look.fileMeta}">${why}</span></span></div>`;
    if (f.state === 'deleted') return gone(t('File deleted'));
    if (f.state === 'cut') return gone(t('Cut off: the server stopped while it arrived'));
    if (isLog(f)) {
      const state = f.state === 'live' ? html`<span class="${look.live}">${t('live')}</span>` : Html.empty;
      const tail = this.tails.get(f.id)?.lines ?? [];
      return html`<button class="block w-[min(420px,100%)] overflow-hidden rounded-xl border border-outline-variant bg-surface-low text-left text-on-surface hover:border-outline" data-act="log" data-v="${String(f.id)}"><div class="flex min-w-0 items-center gap-2 px-2.5 pt-2 pb-0.5 font-semibold">${Icon.of('list')}<span class="min-w-0 flex-1 truncate">${f.name}</span>${state}</div><div class="pr-2.5 pb-2 pl-[38px] text-xs text-on-surface-variant tabular-nums">${f.state === 'live' ? t('{size} so far', { size: Bytes.format(f.size) }) : Bytes.format(f.size)}</div><pre class="m-0 overflow-hidden bg-(--log-bg) px-2.5 py-2 font-mono text-[11.5px]/[1.5] whitespace-pre text-(--log-fg) [&>span]:block [&>span]:truncate" data-tail="${String(f.id)}">${tail.map((l) => html`<span>${l || ' '}</span>`)}</pre></button>`;
    }
    return html`<a class="${look.fileCard}" href="${f.url}" download="${f.name}"><span class="flex shrink-0">${Icon.of('folder')}</span><span class="${look.fileMain}"><span class="${look.fileName}">${f.name}</span><span class="${look.fileMeta}">${f.state === 'live' ? t('{size} so far, still arriving', { size: Bytes.format(f.size) }) : Bytes.format(f.size)}</span></span></a>`;
  }

  /** "Read by dev-code · 14:03" under the last message of mine each reader has reached. */
  private receipt(th: Thread, mine: Message): Html {
    const me = this.app.store.me?.name;
    const readers = th.readBy.filter((r) => r.name !== me && r.up_to >= mine.id);
    if (!readers.length) return Html.empty;
    const latest = readers.reduce((a, b) => (a.at > b.at ? a : b));
    return html`<div class="mx-1 mt-0.5 flex items-center gap-1 self-end text-xs text-on-surface-variant [&_.ic]:size-[15px] [&_.ic]:text-success">${Icon.of('check')}${t('Read by {names} · {time}', { names: readers.map((r) => r.display_name || r.name).join(', '), time: hhmm(latest.at) })}</div>`;
  }

  /** Fetches the last lines of each log card whose size changed since. */
  private async loadTails(): Promise<void> {
    const files = (this.thread?.messages ?? []).flatMap((m) => m.files ?? []).filter((f) => isLog(f) && f.state !== 'deleted' && f.state !== 'cut');
    for (const f of files) {
      if (this.tails.get(f.id)?.size === f.size) continue;
      try {
        const page = await this.app.store.api.get<{ lines: { text: string }[] }>(`/files/${f.id}/lines?tail=3`);
        this.tails.set(f.id, { size: f.size, lines: page.lines.map((l) => l.text) });
        const pre = this.find(`[data-tail="${f.id}"]`);
        if (pre) pre.innerHTML = Html.join(page.lines.map((l) => html`<span>${l.text || ' '}</span>`)).value;
      } catch {
        /* a card without its tail still opens */
      }
    }
  }

  private openImage(key: number, index: number): void {
    const photos = this.photoSets.get(key);
    if (photos?.length) this.app.layer.open(new ImageViewer(this.app, photos, Math.min(index, photos.length - 1)), 'lightbox', undefined, 'flex h-full w-full flex-col text-white');
  }

  private openLog(fileId: number): void {
    const f = this.thread?.messages.flatMap((m) => m.files ?? []).find((x) => x.id === fileId);
    if (f) this.app.openLog(f);
  }

  /** The file a log viewer shows, as it now is: for the viewer to follow a live log. */
  fileNow(id: number): FileInfo | undefined {
    return this.thread?.messages.flatMap((m) => m.files ?? []).find((f) => f.id === id);
  }

  private async send(text: string, files: File[]): Promise<void> {
    if (!this.project) {
      Toaster.show(t('Pick a project first.'));
      throw new Error('no project');
    }
    try {
      const address = await this.app.store.sender.send(this.project, this.address?.name ?? null, text, files, this.address ? undefined : this.newTitle);
      if (!this.address) {
        await this.app.store.loadConversations(this.project);
        this.app.go(this.app.pathTo(address));
        return;
      }
      await this.refresh();
      this.drawTimeline(true);
    } catch (e) {
      Toaster.show(e instanceof Error ? e.message : String(e));
      throw e;
    }
  }
}
