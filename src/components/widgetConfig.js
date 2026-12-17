import { html, css } from 'lit';
import { SunPanelPageElement } from '@sun-panel/micro-app';
import {
  Check,
  LoaderCircle,
  Minus,
  Plus,
} from 'lucide';
import { renderIcon } from './icon.js';
import appConfig from '../../config/app.config.js';
import {
  createTicktickClient,
  readToken,
} from '../services/ticktick.js';

const APP_VERSION = appConfig.version;

export class TickTickWidgetConfig extends SunPanelPageElement {
  static properties = {
    _widgetInfo: { state: true },
    _viewId: { state: true },
    _limit: { state: true },
    _showProject: { state: true },
    _projects: { state: true },
    _loading: { state: true },
    _saving: { state: true },
    _saved: { state: true },
    _hasToken: { state: true },
    _error: { state: true },
  };

  constructor() {
    super();
    this._widgetInfo = null;
    this._viewId = 'today';
    this._limit = 5;
    this._showProject = true;
    this._projects = [];
    this._loading = true;
    this._saving = false;
    this._saved = false;
    this._hasToken = false;
    this._error = '';

    this._alive = false;
    this._savedTimer = null;
  }

  onInitialized({ widgetInfo } = {}) {
    super.onInitialized({ widgetInfo });
    this._alive = true;
    this._widgetInfo = widgetInfo || {};
    const config = widgetInfo?.config || {};
    this._viewId = typeof config.viewId === 'string' && config.viewId
      ? config.viewId
      : 'today';
    const limit = Number(config.limit);
    this._limit = Number.isFinite(limit)
      ? Math.min(10, Math.max(3, Math.round(limit)))
      : 5;
    this._showProject = config.showProject !== false;
    this._loadProjects();
  }

  onDisconnected() {
    this._alive = false;
    const timer = this.spCtx?.api?.timer;
    if (this._savedTimer !== null && timer?.clearTimeout) {
      timer.clearTimeout(this._savedTimer);
    }
    this._savedTimer = null;
    super.onDisconnected();
  }

  async _loadProjects() {
    this._loading = true;
    this._error = '';

    try {
      const token = await readToken(this.spCtx.api);
      if (!this._alive) return;

      if (!token) {
        this._hasToken = false;
        this._projects = [];
        return;
      }

      const remoteProjects = await createTicktickClient(this.spCtx.api)
        .getProjects();
      if (!this._alive) return;

      this._projects = [
        {
          id: 'inbox',
          name: this.t('NAV_INBOX'),
        },
        ...remoteProjects
          .filter((project) => project?.id && project.id !== 'inbox')
          .map((project) => ({
            id: project.id,
            name: project.name || project.id,
          })),
      ];
      this._hasToken = true;

      if (
        !['today', 'inbox'].includes(this._viewId)
        && !this._projects.some((project) => project.id === this._viewId)
      ) {
        this._viewId = 'today';
      }
    } catch (error) {
      if (!this._alive) return;
      this._error = error?.message || this.t('WIDGET_ERROR_BODY');
      console.error('[Dida Tasks config]', error);
    } finally {
      if (this._alive) {
        this._loading = false;
      }
    }
  }

  _changeLimit(delta) {
    this._limit = Math.min(10, Math.max(3, this._limit + delta));
    this._saved = false;
  }

  _handleViewChange(event) {
    this._viewId = event.target.value;
    this._saved = false;
  }

  _handleShowProjectChange(event) {
    this._showProject = event.target.checked;
    this._saved = false;
  }

  _openMain() {
    this.spCtx.api.window.open({
      componentName: 'ticktick-main',
      title: this.t('APP_NAME'),
      customParam: { settings: true },
    });
  }

  async _save() {
    if (this._saving) return;

    this._saving = true;
    this._saved = false;
    try {
      await this.spCtx.api.widget.save({
        ...this._widgetInfo,
        config: {
          ...(this._widgetInfo?.config || {}),
          viewId: this._viewId,
          limit: this._limit,
          showProject: this._showProject,
        },
      });
      if (!this._alive) return;

      this._saved = true;
      const timer = this.spCtx?.api?.timer;
      if (timer?.setTimeout) {
        this._savedTimer = timer.setTimeout(() => {
          if (!this._alive) return;
          this._saved = false;
          this._savedTimer = null;
        }, 3000);
      }
    } catch (error) {
      if (this._alive) {
        this._error = error?.message || this.t('WIDGET_ERROR_BODY');
      }
    } finally {
      if (this._alive) {
        this._saving = false;
      }
    }
  }

  _renderNotice() {
    if (this._error) {
      return html`
        <div class="config-notice error" role="alert">
          <span>${this._error}</span>
          <button type="button" @click=${this._loadProjects}>
            ${this.t('COMMON_RETRY')}
          </button>
        </div>
      `;
    }

    if (!this._hasToken && !this._loading) {
      return html`
        <div class="config-notice">
          <span>${this.t('CONFIG_NEED_TOKEN')}</span>
          <button type="button" @click=${this._openMain}>
            ${this.t('CONFIG_OPEN_MAIN')}
          </button>
        </div>
      `;
    }

    return '';
  }

  render() {
    const darkClass = this.spCtx?.darkMode ? 'is-dark' : '';
    const projectOptions = this._projects.filter((project) => project.id !== 'inbox');
    const isProjectView = !['today', 'inbox'].includes(this._viewId);

    return html`
      <div class="config-page ${darkClass}">
        <header class="config-header">
          <img src=${this.getAssetPath('/icon.png')} alt="">
          <div>
            <h1>${this.t('CONFIG_TITLE')}</h1>
            <p>${this.t('CONFIG_SUBTITLE')} · v${APP_VERSION}</p>
          </div>
        </header>

        <div class="config-content">
          ${this._renderNotice()}

          <div class="config-field">
            <label for="widget-view">${this.t('CONFIG_VIEW')}</label>
            <select
              id="widget-view"
              class="field"
              .value=${this._viewId}
              ?disabled=${this._loading}
              @change=${this._handleViewChange}
            >
              <option value="today" ?selected=${this._viewId === 'today'}>
                ${this.t('CONFIG_VIEW_TODAY')}
              </option>
              <option value="inbox" ?selected=${this._viewId === 'inbox'}>
                ${this.t('CONFIG_VIEW_INBOX')}
              </option>
              <optgroup label=${this.t('CONFIG_VIEW_PROJECT')}>
                ${projectOptions.map((project) => html`
                  <option
                    value=${project.id}
                    ?selected=${this._viewId === project.id}
                  >
                    ${project.name}
                  </option>
                `)}
              </optgroup>
            </select>
            ${this._loading
    ? html`
                <span class="loading-note">
                  ${renderIcon(LoaderCircle, 13, 'spin')}
                  ${this.t('LOADING_TITLE')}
                </span>
              `
    : ''}
            ${isProjectView && !this._loading
    ? html`<span class="field-hint">${this.t('CONFIG_VIEW_PROJECT')}</span>`
    : ''}
          </div>

          <div class="config-field">
            <span class="field-title">${this.t('CONFIG_LIMIT')}</span>
            <div class="stepper">
              <button
                type="button"
                title=${this.t('CONFIG_DECREASE')}
                aria-label=${this.t('CONFIG_DECREASE')}
                ?disabled=${this._limit <= 3}
                @click=${() => this._changeLimit(-1)}
              >
                ${renderIcon(Minus, 16)}
              </button>
              <output>${this._limit}</output>
              <button
                type="button"
                title=${this.t('CONFIG_INCREASE')}
                aria-label=${this.t('CONFIG_INCREASE')}
                ?disabled=${this._limit >= 10}
                @click=${() => this._changeLimit(1)}
              >
                ${renderIcon(Plus, 16)}
              </button>
            </div>
            <p class="field-hint">${this.t('CONFIG_LIMIT_HINT')}</p>
          </div>

          <label class="toggle-row">
            <span class="toggle-copy">
              <strong>${this.t('CONFIG_SHOW_PROJECT')}</strong>
              <small>${this.t('CONFIG_SHOW_PROJECT_HINT')}</small>
            </span>
            <input
              type="checkbox"
              .checked=${this._showProject}
              @change=${this._handleShowProjectChange}
            >
            <span class="toggle-track" aria-hidden="true"></span>
          </label>
        </div>

        <footer class="config-footer">
          <span class="saved-note">${this._saved ? this.t('CONFIG_SAVED') : ''}</span>
          <button
            class="save-button"
            type="button"
            ?disabled=${this._saving}
            @click=${this._save}
          >
            ${this._saving
    ? renderIcon(LoaderCircle, 16, 'spin')
    : renderIcon(Check, 16)}
            <span>${this._saving
    ? this.t('SETTINGS_SAVING')
    : this.t('CONFIG_SAVE')}</span>
          </button>
        </footer>
      </div>
    `;
  }

  static styles = css`
    :host {
      display: block;
      width: 100%;
      height: 100%;
      font-family: "Inter", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      letter-spacing: 0;
    }

    * {
      box-sizing: border-box;
      letter-spacing: 0;
    }

    button,
    select {
      font: inherit;
    }

    button:focus-visible,
    select:focus-visible,
    input:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }

    .ui-icon {
      display: inline-block;
      width: var(--icon-size);
      height: var(--icon-size);
      flex: none;
      background-color: currentColor;
      -webkit-mask: var(--icon-url) center / contain no-repeat;
      mask: var(--icon-url) center / contain no-repeat;
    }

    .spin {
      animation: spin 0.9s linear infinite;
    }

    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }

    .config-page {
      --bg: #f4f6f4;
      --surface: #ffffff;
      --surface-soft: #edf2ef;
      --line: #dce5df;
      --text: #1e2a26;
      --muted: #66766f;
      --accent: #0f766e;
      --danger: #b42318;
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      background: var(--bg);
      color: var(--text);
    }

    .config-page.is-dark {
      --bg: #101613;
      --surface: #17211d;
      --surface-soft: #1d2a25;
      --line: #2c3d36;
      --text: #edf4f0;
      --muted: #99aca4;
      --accent: #5cc9bd;
      --danger: #ff8d82;
    }

    .config-header {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 22px 24px 16px;
      border-bottom: 1px solid var(--line);
      background: var(--surface);
    }

    .config-header img {
      width: 42px;
      height: 42px;
      flex: none;
      border-radius: 8px;
      object-fit: cover;
    }

    .config-header h1 {
      margin: 0;
      font-size: 19px;
      font-weight: 700;
      line-height: 1.3;
    }

    .config-header p {
      margin: 4px 0 0;
      color: var(--muted);
      font-size: 12.5px;
      line-height: 1.5;
    }

    .config-content {
      display: grid;
      flex: 1;
      min-height: 0;
      align-content: start;
      gap: 20px;
      overflow: auto;
      padding: 20px 24px;
    }

    .config-notice {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 9px 10px;
      border: 1px solid var(--line);
      border-radius: 6px;
      background: var(--surface-soft);
      color: var(--muted);
      font-size: 12px;
      line-height: 1.45;
    }

    .config-notice > span {
      flex: 1;
    }

    .config-notice.error {
      border-color: color-mix(in srgb, var(--danger) 28%, transparent);
      background: color-mix(in srgb, var(--danger) 11%, var(--surface));
      color: var(--danger);
    }

    .config-notice button {
      flex: none;
      min-height: 28px;
      padding: 0 8px;
      border: 1px solid currentColor;
      border-radius: 5px;
      background: transparent;
      color: inherit;
      font-size: 11.5px;
      font-weight: 650;
      cursor: pointer;
    }

    .config-field {
      display: grid;
      gap: 7px;
    }

    .config-field > label,
    .field-title {
      color: var(--text);
      font-size: 13px;
      font-weight: 680;
    }

    .field {
      width: 100%;
      height: 40px;
      padding: 0 10px;
      border: 1px solid var(--line);
      border-radius: 6px;
      background: var(--surface);
      color: var(--text);
      outline: none;
      font-size: 13px;
    }

    .field:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 18%, transparent);
    }

    .loading-note {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--muted);
      font-size: 11.5px;
    }

    .field-hint {
      margin: 0;
      color: var(--muted);
      font-size: 11.5px;
      line-height: 1.5;
    }

    .stepper {
      display: inline-grid;
      grid-template-columns: 36px 64px 36px;
      width: max-content;
      height: 36px;
      overflow: hidden;
      border: 1px solid var(--line);
      border-radius: 6px;
      background: var(--surface);
    }

    .stepper button {
      display: grid;
      place-items: center;
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
    }

    .stepper button:hover:not(:disabled) {
      background: var(--surface-soft);
      color: var(--text);
    }

    .stepper button:disabled {
      cursor: default;
      opacity: 0.4;
    }

    .stepper output {
      display: grid;
      place-items: center;
      border-right: 1px solid var(--line);
      border-left: 1px solid var(--line);
      color: var(--text);
      font-size: 13px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }

    .toggle-row {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-top: 18px;
      border-top: 1px solid var(--line);
      cursor: pointer;
    }

    .toggle-copy {
      display: grid;
      gap: 4px;
      min-width: 0;
    }

    .toggle-copy strong {
      color: var(--text);
      font-size: 13px;
      font-weight: 680;
    }

    .toggle-copy small {
      color: var(--muted);
      font-size: 11.5px;
      line-height: 1.45;
    }

    .toggle-row input {
      position: absolute;
      width: 1px;
      height: 1px;
      opacity: 0;
    }

    .toggle-track {
      position: relative;
      width: 38px;
      height: 22px;
      flex: none;
      border-radius: 999px;
      background: var(--line);
      transition: background-color 0.16s ease;
    }

    .toggle-track::after {
      content: "";
      position: absolute;
      top: 3px;
      left: 3px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: var(--surface);
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
      transition: transform 0.16s ease;
    }

    .toggle-row input:checked + .toggle-track {
      background: var(--accent);
    }

    .toggle-row input:checked + .toggle-track::after {
      transform: translateX(16px);
    }

    .toggle-row input:focus-visible + .toggle-track {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }

    .config-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 24px;
      border-top: 1px solid var(--line);
      background: var(--surface);
    }

    .saved-note {
      min-width: 0;
      color: var(--accent);
      font-size: 12px;
      font-weight: 650;
    }

    .save-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      height: 38px;
      margin-left: auto;
      padding: 0 14px;
      border: 0;
      border-radius: 6px;
      background: var(--accent);
      color: #ffffff;
      font-size: 13px;
      font-weight: 650;
      cursor: pointer;
    }

    .config-page.is-dark .save-button {
      color: #08201c;
    }

    .save-button:disabled {
      cursor: default;
      opacity: 0.55;
    }

    @media (max-width: 480px) {
      .config-header {
        padding: 18px 16px 14px;
      }

      .config-content {
        padding: 18px 16px;
      }

      .config-footer {
        padding: 12px 16px;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      *,
      *::before,
      *::after {
        animation-duration: 0.001ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.001ms !important;
      }
    }
  `;
}
