import { Component } from './component';
import { html, Html } from './html';
import { t } from './i18n';
import type { Layer } from './overlay';
import { ui } from './ui';

export interface ConfirmOptions {
  title: string;
  /** What will happen, if the title does not say it all. */
  body?: string;
  /** The button that does it, in the error colour. */
  action: string;
  /** Does it; the dialog closes when it settles. */
  run: () => Promise<unknown>;
}

/**
 * ConfirmDialog asks before something that cannot be taken back. It opens on
 * the second layer, over a sheet or drawer that stays where it was: the
 * question is about what is behind it.
 */
export class ConfirmDialog extends Component {
  private busy = false;

  private constructor(
    private readonly layer: Layer,
    private readonly opts: ConfirmOptions,
  ) {
    super('div');
    this.actions = {
      close: () => this.layer.close(),
      'confirm-yes': () => void this.yes(),
    };
  }

  static open(layer: Layer, opts: ConfirmOptions): void {
    layer.open(new ConfirmDialog(layer, opts), 'center', undefined,
      'flex w-[calc(100%-2rem)] max-w-[420px] flex-col overflow-hidden rounded-md3-xl bg-surface [animation:pop_200ms_cubic-bezier(.2,0,0,1)]');
  }

  protected view(): Html {
    return html`<div class="${ui.dialogHead}"><h2>${this.opts.title}</h2></div>
      ${this.opts.body ? html`<div class="${ui.dialogBody}"><p class="text-sm text-on-surface-variant">${this.opts.body}</p></div>` : ''}
      <div class="${ui.dialogFoot}"><button class="${ui.btn('text')}" data-act="close">${t('Cancel')}</button><button class="${ui.btn('danger')}" data-act="confirm-yes" ${Html.raw(this.busy ? 'disabled' : '')}>${this.opts.action}</button></div>`;
  }

  private async yes(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      await this.opts.run();
    } finally {
      this.layer.close();
    }
  }
}
