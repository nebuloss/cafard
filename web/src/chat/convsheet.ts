import { Component } from '@shared/component';
import { ConfirmDialog } from '@shared/confirm';
import { Html, html } from '@shared/html';
import { t } from '@shared/i18n';
import { Icon } from '@shared/icons';
import { Toaster } from '@shared/toast';
import { ui } from '@shared/ui';
import type { ChatApp } from './app';
import { openMenu, type Point } from './look';
import { pathOf } from './route';
import { Address } from './store';
import type { Conversation } from './types';

/**
 * ConversationSheet is what the list's ⋯ (or a long press on a row) opens:
 * rename, close or reopen, and delete, without opening the conversation.
 * Rename goes on in the same sheet; Delete asks in a dialog over it.
 */
export class ConversationSheet extends Component {
  private renaming = false;

  private constructor(
    private readonly app: ChatApp,
    private readonly project: string,
    private readonly c: Conversation,
  ) {
    super('div');
    this.actions = {
      close: () => this.app.layer.close(),
      rename: () => {
        this.renaming = true;
        this.render();
      },
      'rename-cancel': () => {
        this.renaming = false;
        this.render();
      },
      'rename-save': () => void this.saveTitle(),
      'toggle-closed': () => void this.toggleClosed(),
      delete: () => this.askDelete(),
      'move-up': () => this.step(-1),
      'move-down': () => this.step(1),
      'move-to': (el) => {
        this.app.layer.close();
        ConversationSheet.move(this.app, this.project, this.c, el.dataset['v'] ?? '');
      },
    };
    this.root.addEventListener('keydown', (e) => {
      if (!(e.target as Element).classList.contains('conv-title')) return;
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        void this.saveTitle();
      }
    });
  }

  /** At the pointer with a mouse, from the bottom on a phone. */
  static open(app: ChatApp, project: string, c: Conversation, at?: Point): void {
    openMenu(app.layer, new ConversationSheet(app, project, c), at);
  }

  /** Whether I may put conversations in order and move them: a person (access). */
  static canArrange(app: ChatApp): boolean {
    return app.store.me?.kind === 'person';
  }

  /** The projects a conversation of project can move to: the others I am in, not archived. */
  static targets(app: ChatApp, project: string): string[] {
    return app.store.projects.filter((p) => p.name !== project && !p.archived).map((p) => p.name);
  }

  /**
   * Moves a conversation to another project, after asking: who can read it
   * changes. Its uid stays, so a link, a tab and the open view follow it.
   */
  static move(app: ChatApp, project: string, c: Conversation, to: string): void {
    ConfirmDialog.open(app.layer2, {
      title: t('Move to {project}?', { project: to }),
      body: t('Its messages and files go with it: the members of {to} can read it, and those of {from} no longer can.', { to, from: project }),
      action: t('Move'),
      run: async () => {
        const path = `/projects/${encodeURIComponent(project)}/conversations/${encodeURIComponent(c.name)}`;
        const r = await app.attempt(() => app.store.api.patch(path, { project: to }), t('Moved to {project}.', { project: to }));
        if (r === null) return;
        await app.attempt(() => Promise.all([app.store.loadConversations(project), app.store.loadConversations(to)]));
        // The open view reads by address, which changed: open it again by uid.
        if (app.currentAddress?.toString() === `${project}/${c.name}`) app.replace(`/c/${encodeURIComponent(c.uid)}`);
        else app.list.drawRows();
      },
    });
  }

  /** Puts a conversation just before another in its project's list, or last when before is ''. */
  static async place(app: ChatApp, project: string, name: string, before: string): Promise<void> {
    const path = `/projects/${encodeURIComponent(project)}/conversations/${encodeURIComponent(name)}`;
    if ((await app.attempt(() => app.store.api.patch(path, { before }))) === null) return;
    await app.refreshProject(project);
  }

  /** Whether the server would let me delete it: access.CanDeleteConversation. */
  static canDelete(app: ChatApp, c: Conversation): boolean {
    const me = app.store.me;
    return !!me && (me.admin === true || (!!c.started_by && c.started_by === me.name));
  }

  private get path(): string {
    return `/projects/${encodeURIComponent(this.project)}/conversations/${encodeURIComponent(this.c.name)}`;
  }

  protected view(): Html {
    const head = html`<div class="flex items-start gap-3 border-b border-outline-variant/60 px-5 pt-4 pb-3"><div class="min-w-0 flex-1"><div class="truncate text-[15px] font-semibold">${this.c.title}</div><div class="text-xs text-on-surface-variant">${this.project}</div></div><button class="${ui.iconBtn}" data-act="close" aria-label="${t('Close')}">${Icon.of('close')}</button></div>`;
    if (this.renaming) {
      return html`${head}<div class="flex flex-col gap-3 p-5">
        <input class="conv-title ${ui.input}" value="${this.c.title}" maxlength="120" aria-label="${t('Conversation title')}">
        <div class="flex justify-end gap-2"><button class="${ui.btn('text')}" data-act="rename-cancel">${t('Cancel')}</button><button class="${ui.btn('filled')}" data-act="rename-save">${t('Rename')}</button></div></div>`;
    }
    const ROW = 'state-layer flex min-h-12 w-full items-center gap-4 px-5 text-left text-[15px] [&_.ic]:size-5 [&_.ic]:text-on-surface-variant';
    return html`${head}<div class="flex flex-col py-2">
      <button class="${ROW}" data-act="rename">${Icon.of('pencil')}${t('Rename')}</button>
      <button class="${ROW}" data-act="toggle-closed">${Icon.of(this.c.closed ? 'read' : 'lock')}${this.c.closed ? t('Reopen conversation') : t('Close conversation')}</button>
      ${ConversationSheet.canDelete(this.app, this.c) ? html`<button class="${ROW} text-error [&_.ic]:!text-error" data-act="delete">${Icon.of('trash')}${t('Delete conversation')}</button>` : ''}
      ${this.orderRows(ROW)}
    </div>${this.moveRows(ROW)}`;
  }

  /** Move up and Move down, where it has a neighbour that way. */
  private orderRows(row: string): Html {
    if (!ConversationSheet.canArrange(this.app)) return Html.empty;
    const { list, i } = this.neighbours();
    if (i < 0) return Html.empty;
    return html`${i > 0 ? html`<button class="${row}" data-act="move-up">${Icon.of('chevUp')}${t('Move up')}</button>` : ''}${i < list.length - 1 ? html`<button class="${row}" data-act="move-down">${Icon.of('chevDown')}${t('Move down')}</button>` : ''}`;
  }

  /** Its neighbours in its project's list, for Move up and Move down. */
  private neighbours(): { list: Conversation[]; i: number } {
    const list = this.app.store.conversations.get(this.project) ?? [];
    return { list, i: list.findIndex((x) => x.name === this.c.name) };
  }

  /**
   * One place up or down, as a drag would put it: up is before the one
   * above; down is before the one two below, or last.
   */
  private step(by: -1 | 1): void {
    this.app.layer.close();
    const { list, i } = this.neighbours();
    if (i < 0) return;
    const before = by < 0 ? list[i - 1]?.name : (list[i + 2]?.name ?? '');
    if (before === undefined) return;
    void ConversationSheet.place(this.app, this.project, this.c.name, before);
  }

  /** The other projects it can go to, under the menu. */
  private moveRows(row: string): Html {
    const to = ConversationSheet.canArrange(this.app) ? ConversationSheet.targets(this.app, this.project) : [];
    if (!to.length) return Html.empty;
    return html`<div class="border-t border-outline-variant/60 pb-2"><div class="px-5 pt-3 pb-1 text-xs font-semibold text-on-surface-variant">${t('Move to')}</div>
      ${Html.join(to.map((p) => html`<button class="${row}" data-act="move-to" data-v="${p}">${Icon.of('folder')}${p}</button>`))}</div>`;
  }

  protected override afterRender(): void {
    const box = this.find<HTMLInputElement>('.conv-title');
    if (box) {
      box.focus();
      box.select();
    }
  }

  private async saveTitle(): Promise<void> {
    const title = this.find<HTMLInputElement>('.conv-title')?.value.trim() ?? '';
    if (!title || title === this.c.title) {
      this.app.layer.close();
      return;
    }
    const r = await this.app.attempt(() => this.app.store.api.patch(this.path, { title }), t('Renamed.'));
    if (r === null) return;
    this.app.layer.close();
    await this.app.refreshProject(this.project);
  }

  private async toggleClosed(): Promise<void> {
    const closed = !this.c.closed;
    await this.app.attempt(() => this.app.store.api.patch(this.path, { closed }), closed ? t('Conversation closed.') : t('Conversation reopened.'));
    this.app.layer.close();
    await this.app.refreshProject(this.project);
  }

  private askDelete(): void {
    ConfirmDialog.open(this.app.layer2, {
      title: t('Delete this conversation?'),
      body: t('Its messages and files are deleted for everyone. This cannot be undone.'),
      action: t('Delete'),
      run: async () => {
        const r = await this.app.attempt(() => this.app.store.api.delete(this.path));
        if (r === null) return;
        Toaster.show(t('Conversation deleted.'));
        this.app.layer.close();
        // Away from it first if it is open: its view would read it again.
        const open = this.app.currentAddress?.toString() === new Address(this.project, this.c.name).toString();
        if (open) this.app.replace(pathOf({ kind: 'list' }));
        await this.app.refreshProject(this.project);
      },
    });
  }
}
