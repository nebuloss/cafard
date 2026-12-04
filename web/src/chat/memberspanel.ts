import { Component } from '@shared/component';
import { Html, html } from '@shared/html';
import { t } from '@shared/i18n';
import { ui } from '@shared/ui';
import { Avatar } from '@shared/widgets';
import type { ChatApp } from './app';
import { look } from './look';
import { DetailsSheet } from './sheets';
import type { Member } from './types';

/**
 * MembersPanel is the column of a conversation's members on its right, as
 * Discord's member list: people first, then agents, then devices, each
 * with what it is. Shown from 840px when the reader has it open (the tab
 * strip's members button), and open by default where there is room for it.
 * A phone reaches the same list through the conversation's header.
 */
export class MembersPanel extends Component {
  private static readonly KEY = 'cafard_members';

  constructor(
    private readonly app: ChatApp,
    private readonly project: string,
  ) {
    super('aside', 'members-panel hidden w-[248px] shrink-0 flex-col overflow-y-auto border-l border-outline-variant bg-surface-container pb-4');
    this.root.setAttribute('aria-label', t('Members'));
    this.actions = {
      'members-edit': () => DetailsSheet.pickMembers(this.app, this.project, this.members(), () => {
        this.render();
        this.app.tabBar.render();
      }),
    };
  }

  /** Whether this browser has the panel open: open by default on a wide screen. */
  static get shown(): boolean {
    try {
      const v = localStorage.getItem(MembersPanel.KEY);
      if (v) return v === 'open';
    } catch {
      // No storage: the default.
    }
    return matchMedia('(min-width: 1200px)').matches;
  }

  static set shown(open: boolean) {
    try {
      localStorage.setItem(MembersPanel.KEY, open ? 'open' : 'closed');
    } catch {
      // A private window: it lasts as long as the page.
    }
  }

  private members(): Member[] {
    return this.app.store.members.get(this.project) ?? [];
  }

  protected view(): Html {
    this.root.classList.toggle('min-[840px]:flex', MembersPanel.shown);
    const me = this.app.store.me;
    const all = this.members();
    const group = (kind: Member['kind'], label: string): Html => {
      const ms = all.filter((m) => m.kind === kind);
      if (!ms.length) return Html.empty;
      return html`<div class="${look.sec}">${label} · ${ms.length}</div>${Html.join(ms.map((m) => html`<div class="flex items-center gap-2.5 px-4 py-1.5" title="${m.description || (m.kind === 'person' ? `@${m.name}` : '')}">${Avatar.of(m, 'sm')}<div class="min-w-0 flex-1"><div class="truncate text-[13.5px] font-semibold">${m.display_name || m.name}${m.name === me?.name ? html` <span class="font-normal text-on-surface-variant">(${t('You')})</span>` : ''}</div>${m.description || m.kind === 'device' ? html`<div class="truncate text-xs text-on-surface-variant">${m.kind === 'device' ? (m.description ? t('Device · sends only · {description}', { description: m.description }) : t('Device · sends only')) : m.description}</div>` : ''}</div></div>`))}`;
    };
    return html`${group('person', t('People'))}${group('agent', t('Agents'))}${group('device', t('Devices'))}
      ${me?.kind === 'person' ? html`<div class="px-4 pt-3"><button class="${ui.btn('tonal')} w-full" data-act="members-edit" title="${t('Add or remove people and agents')}">${t('Manage members')}</button></div>` : ''}`;
  }
}
