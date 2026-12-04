import { Component } from '@shared/component';
import { ConfirmDialog } from '@shared/confirm';
import { Html, html } from '@shared/html';
import { t } from '@shared/i18n';
import { Icon } from '@shared/icons';
import { Toaster } from '@shared/toast';
import { ui } from '@shared/ui';
import type { ChatApp } from './app';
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
    };
    this.root.addEventListener('keydown', (e) => {
      if (!(e.target as Element).classList.contains('conv-title')) return;
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        void this.saveTitle();
      }
    });
  }

  /** From the bottom on a phone, a small dialog on a desktop. */
  static open(app: ChatApp, project: string, c: Conversation): void {
    const wide = matchMedia('(min-width: 640px)').matches;
    app.layer.open(new ConversationSheet(app, project, c), wide ? 'center' : 'bottom', undefined,
      wide ? 'flex w-full max-w-[420px] flex-col overflow-hidden rounded-md3-xl bg-surface [animation:pop_200ms_cubic-bezier(.2,0,0,1)]'
        : 'flex max-h-[90%] w-full flex-col rounded-t-md3-xl bg-surface pb-[env(safe-area-inset-bottom,0px)]');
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
    </div>`;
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
