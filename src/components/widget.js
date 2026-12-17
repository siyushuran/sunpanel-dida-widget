import { html, css } from 'lit';
import { SunPanelWidgetElement } from '@sun-panel/micro-app';
import {
  Check,
  CheckCircle2,
  ListTodo,
  LoaderCircle,
  RefreshCw,
  WifiOff,
} from 'lucide';
import { renderIcon } from './icon.js';
import {
  clearToken,
  createTicktickClient,
  readToken,
} from '../services/ticktick.js';
import { loadWorkspace } from '../services/workspace.js';
import {
  collectTasks,
  getTaskBucket,
  getTaskDayKey,
  getTaskDueRaw,
  getTaskProjectId,
  parseDidaDate,
} from '../utils/tasks.js';

const SIZE_CAPACITY = {
  '2x2': 4,
  '2x4': 6,
  '4x4': 10,
  '1xfull': 3,
};

function safeColor(value) {
  const color = String(value || '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : '#2f8f83';
}

export class TickTickWidget extends SunPanelWidgetElement {
  static properties = {
    _loading: { state: true },
    _refreshing: { state: true },
    _hasToken: { state: true },
    _tasks: { state: true },
    _totalCount: { state: true },
    _error: { state: true },
    _busyTaskId: { state: true },
    _config: { state: true },
  };

  constructor() {
    super();
    this._loading = true;
    this._refreshing = false;
    this._hasToken = false;
    this._tasks = [];
    this._totalCount = 0;
    this._error = '';
    this._busyTaskId = null;
    this._config = {
      viewId: 'today',
      limit: 5,
      showProject: true,
    };

    this._alive = false;
    this._pollTimer = null;
    this._loadSequence = 0;
  }

  onInitialized() {
    super.onInitialized();
    this._alive = true;
    this._config = this._readConfig();
    this._bootstrap();
  }

  onWidgetInfoChanged(newWidgetInfo) {
    super.onWidgetInfoChanged(newWidgetInfo);
    if (!this._alive) return;

    const nextConfig = this._readConfig();
    const changed = JSON.stringify(nextConfig) !== JSON.stringify(this._config);
    this._config = nextConfig;
    if (changed) {
      if (this._hasToken) {
        this._loadTasks();
      } else {
        this._bootstrap();
      }
    }
  }

  onDisconnected() {
    this._alive = false;
    this._stopPolling();
    super.onDisconnected();
  }

  _readConfig() {
    const config = this.spCtx?.widgetInfo?.config || {};
    const limit = Number(config.limit);
    return {
      viewId: typeof config.viewId === 'string' && config.viewId
        ? config.viewId
        : 'today',
      limit: Number.isFinite(limit)
        ? Math.min(10, Math.max(3, Math.round(limit)))
        : 5,
      showProject: config.showProject !== false,
    };
  }

  _startPolling() {
    const timer = this.spCtx?.api?.timer;
    if (!timer?.setInterval) return;

    this._stopPolling();
    this._pollTimer = timer.setInterval(() => {
      if (
        this._alive
        && document.visibilityState === 'visible'
        && !this._busyTaskId
      ) {
        this._loadTasks({ silent: true });
      }
    }, 120000);
  }

  _stopPolling() {
    const timer = this.spCtx?.api?.timer;
    if (this._pollTimer !== null && timer?.clearInterval) {
      timer.clearInterval(this._pollTimer);
    }
    this._pollTimer = null;
  }

  async _bootstrap() {
    const token = await readToken(this.spCtx.api);
    if (!this._alive) return;

    if (!token) {
      this._hasToken = false;
      this._loading = false;
      this._tasks = [];
      this._totalCount = 0;
      this._error = '';
      return;
    }

    this._hasToken = true;
    const loaded = await this._loadTasks();
    if (loaded) {
      this._startPolling();
    }
  }

  async _loadTasks({ silent = false } = {}) {
    const sequence = ++this._loadSequence;
    if (silent) {
      this._refreshing = true;
    } else {
      this._loading = true;
    }

    try {
      const client = createTicktickClient(this.spCtx.api);
      const rawProjects = await client.getProjects();
      if (!this._alive || sequence !== this._loadSequence) return false;

      const projects = [
        {
          id: 'inbox',
          name: this.t('NAV_INBOX'),
          color: '#0f766e',
          isInbox: true,
        },
        ...rawProjects
          .filter((project) => project?.id && project.id !== 'inbox')
          .map((project) => ({
            ...project,
            name: project.name || project.id,
          })),
      ];

      let viewId = this._config.viewId;
      if (
        !['today', 'all', 'inbox'].includes(viewId)
        && !projects.some((project) => project.id === viewId)
      ) {
        viewId = 'today';
      }

      let tasksByProject = {};
      if (viewId === 'today' || viewId === 'all') {
        const workspace = await loadWorkspace(client, {
          remoteProjects: rawProjects,
        });
        tasksByProject = workspace.tasksByProject;
      } else {
        const data = await client.getProjectData(viewId);
        tasksByProject = {
          [viewId]: data.tasks,
        };
      }

      if (!this._alive || sequence !== this._loadSequence) return false;

      const tasks = collectTasks({
        tasksByProject,
        projects,
        viewId,
        query: '',
      });

      this._hasToken = true;
      this._tasks = tasks;
      this._totalCount = tasks.length;
      this._error = '';
      return true;
    } catch (error) {
      if (!this._alive || sequence !== this._loadSequence) return false;

      if (error?.status === 401 || error?.status === 403) {
        await clearToken(this.spCtx.api);
        if (!this._alive) return false;
        this._hasToken = false;
        this._tasks = [];
        this._totalCount = 0;
        this._error = '';
        return false;
      }

      this._error = this.t('WIDGET_ERROR_BODY');
      return false;
    } finally {
      if (this._alive && sequence === this._loadSequence) {
        this._loading = false;
        this._refreshing = false;
      }
    }
  }

  _openMain(customParam = {}) {
    this.spCtx.api.window.open({
      componentName: 'ticktick-main',
      title: this.t('APP_NAME'),
      customParam,
    });
  }

  async _completeTask(task, event) {
    event?.stopPropagation();
    if (this._busyTaskId) return;

    const projectId = getTaskProjectId(task, task._projectId);
    this._busyTaskId = task.id;

    try {
      await createTicktickClient(this.spCtx.api)
        .completeTask(projectId, task.id);
      if (!this._alive) return;

      this._tasks = this._tasks.filter((item) => item.id !== task.id);
      this._totalCount = Math.max(0, this._totalCount - 1);
      await this._loadTasks({ silent: true });
    } catch {
      if (this._alive) {
        this._error = this.t('WIDGET_ERROR_BODY');
      }
    } finally {
      if (this._alive) {
        this._busyTaskId = null;
      }
    }
  }

  _formatDue(task) {
    const raw = getTaskDueRaw(task);
    if (!raw) return '';
    const bucket = getTaskBucket(task);
    const language = this.spCtx?.language || 'zh-CN';

    if (bucket === 'today') return this.t('DUE_TODAY');
    if (bucket === 'tomorrow') return this.t('DUE_TOMORROW');
    if (bucket === 'overdue') return this.t('DUE_OVERDUE');

    if (task.isAllDay) {
      const dayKey = getTaskDayKey(task);
      if (!dayKey) return '';
      const [, month, day] = dayKey.split('-');
      return language.startsWith('zh')
        ? `${Number(month)}月${Number(day)}日`
        : `${Number(month)}/${Number(day)}`;
    }

    const date = parseDidaDate(raw);
    if (!date) return raw;
    return new Intl.DateTimeFormat(language, {
      month: 'numeric',
      day: 'numeric',
    }).format(date);
  }

  _visibleTasks() {
    const size = this.spCtx?.widgetInfo?.gridSize || '2x2';
    const capacity = SIZE_CAPACITY[size] || 4;
    return this._tasks.slice(0, Math.min(capacity, this._config.limit));
  }

  _renderHeader() {
    return html`
      <header class="widget-header">
        <button
          class="widget-brand"
          type="button"
          title=${this.t('ACTION_OPEN_MAIN')}
          @click=${() => this._openMain()}
        >
          <img src=${this.getAssetPath('/icon.png')} alt="">
          <span>${this.t('WIDGET_TITLE')}</span>
        </button>

        <div class="widget-header-actions">
          ${this._totalCount > 0
    ? html`<span class="widget-count">${this._totalCount}</span>`
    : ''}
          <button
            class="widget-icon-button"
            type="button"
            title=${this.t('COMMON_REFRESH')}
            aria-label=${this.t('COMMON_REFRESH')}
            ?disabled=${this._refreshing}
            @click=${() => this._loadTasks({ silent: true })}
          >
            ${renderIcon(
    RefreshCw,
    14,
    this._refreshing ? 'spin' : '',
  )}
          </button>
        </div>
      </header>
    `;
  }

  _renderState(iconNode, title, body, actionLabel = '', action = null) {
    return html`
      <div class="widget-state">
        ${iconNode}
        <strong>${title}</strong>
        <p>${body}</p>
        ${actionLabel
    ? html`
            <button
              class="widget-state-button"
              type="button"
              @click=${action}
            >
              ${actionLabel}
            </button>
          `
    : ''}
      </div>
    `;
  }

  _renderBody() {
    if (!this._hasToken) {
      return this._renderState(
        renderIcon(ListTodo, 22),
        this.t('WIDGET_NO_TOKEN_TITLE'),
        this.t('WIDGET_NO_TOKEN_BODY'),
        this.t('WIDGET_CONNECT'),
        () => this._openMain({ settings: true }),
      );
    }

    if (this._loading && this._tasks.length === 0) {
      return this._renderState(
        renderIcon(LoaderCircle, 22, 'spin'),
        this.t('WIDGET_LOADING'),
        '',
      );
    }

    if (this._error && this._tasks.length === 0) {
      return this._renderState(
        renderIcon(WifiOff, 22),
        this.t('WIDGET_ERROR_TITLE'),
        this.t('WIDGET_ERROR_BODY'),
        this.t('ACTION_OPEN_MAIN'),
        () => this._openMain({ settings: true }),
      );
    }

    if (this._tasks.length === 0) {
      return this._renderState(
        renderIcon(CheckCircle2, 24),
        this.t('WIDGET_EMPTY_TITLE'),
        this.t('WIDGET_EMPTY_BODY'),
      );
    }

    const visibleTasks = this._visibleTasks();
    const hiddenCount = Math.max(0, this._totalCount - visibleTasks.length);
    const size = this.spCtx?.widgetInfo?.gridSize || '2x2';
    const showProject = this._config.showProject
      && ['today', 'all'].includes(this._config.viewId);

    return html`
      ${this._error
    ? html`
          <button
            class="inline-error"
            type="button"
            @click=${() => this._openMain({ settings: true })}
          >
            ${this.t('WIDGET_ERROR_TITLE')}
          </button>
        `
    : ''}

      <div class="widget-tasks ${size === '1xfull' ? 'is-wide' : ''}">
        ${visibleTasks.map((task) => {
    const busy = this._busyTaskId === task.id;
    const dueLabel = this._formatDue(task);
    const bucket = getTaskBucket(task);
    return html`
            <div class="widget-task">
              <button
                class="widget-check"
                type="button"
                title=${this.t('ACTION_COMPLETE')}
                aria-label=${this.t('ACTION_COMPLETE')}
                ?disabled=${Boolean(this._busyTaskId)}
                @click=${(event) => this._completeTask(task, event)}
              >
                ${busy
    ? renderIcon(LoaderCircle, 12, 'spin')
    : renderIcon(Check, 12)}
              </button>

              <div class="widget-task-main">
                <button
                  class="widget-task-title"
                  type="button"
                  title=${task.title || ''}
                  @click=${() => this._openMain()}
                >
                  ${task.title || ''}
                </button>
                ${showProject || dueLabel
    ? html`
                    <div class="widget-task-meta">
                      ${showProject && task._projectName
    ? html`
                          <span class="widget-project">
                            <span
                              class="project-dot"
                              style=${`background:${safeColor(task._projectColor)}`}
                            ></span>
                            <span>${task._projectName}</span>
                          </span>
                        `
    : ''}
                      ${dueLabel
    ? html`
                          <span class="widget-due ${bucket}">
                            ${dueLabel}
                          </span>
                        `
    : ''}
                    </div>
                  `
    : ''}
              </div>
            </div>
          `;
  })}
      </div>

      ${hiddenCount > 0
    ? html`
          <button
            class="widget-more"
            type="button"
            @click=${() => this._openMain()}
          >
            ${this.t('WIDGET_MORE', { count: hiddenCount })}
          </button>
        `
    : ''}
    `;
  }

  render() {
    const darkClass = this.spCtx?.darkMode ? 'is-dark' : '';
    const size = this.spCtx?.widgetInfo?.gridSize || '2x2';
    const sizeClass = `size-${size}`;

    return html`
      <div class="widget ${darkClass} ${sizeClass}">
        ${this._renderHeader()}
        <div class="widget-body">
          ${this._renderBody()}
        </div>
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

    button {
      font: inherit;
      -webkit-tap-highlight-color: transparent;
    }

    button:focus-visible {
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

    .widget {
      --bg: #ffffff;
      --surface-soft: #edf3ef;
      --line: #dce5df;
      --text: #1e2a26;
      --muted: #6c7b75;
      --accent: #0f766e;
      --accent-soft: #e0f0ed;
      --danger: #b42318;
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
      overflow: hidden;
      padding: 12px 13px 10px;
      border-radius: 8px;
      background: var(--bg);
      color: var(--text);
    }

    .widget.is-dark {
      --bg: #17211d;
      --surface-soft: #21302a;
      --line: #2d4038;
      --text: #edf4f0;
      --muted: #98aaa2;
      --accent: #5cc9bd;
      --accent-soft: #173c36;
      --danger: #ff8d82;
    }

    .widget-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-height: 28px;
      flex: none;
    }

    .widget-brand {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      flex: 1 1 auto;
      min-width: 0;
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--text);
      cursor: pointer;
    }

    .widget-brand img {
      width: 22px;
      height: 22px;
      flex: none;
      border-radius: 6px;
      object-fit: cover;
    }

    .widget-brand span {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      font-size: 13px;
      font-weight: 680;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .widget-header-actions {
      display: flex;
      align-items: center;
      gap: 5px;
      flex: none;
    }

    .widget-count {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 22px;
      height: 20px;
      padding: 0 6px;
      border-radius: 999px;
      background: var(--accent-soft);
      color: var(--accent);
      font-size: 10px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }

    .widget-icon-button {
      display: grid;
      place-items: center;
      width: 27px;
      height: 27px;
      padding: 0;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
    }

    .widget-icon-button:hover:not(:disabled) {
      background: var(--surface-soft);
      color: var(--text);
    }

    button:disabled {
      cursor: default;
      opacity: 0.55;
    }

    .widget-body {
      display: flex;
      flex: 1;
      min-height: 0;
      flex-direction: column;
      margin-top: 5px;
    }

    .widget-state {
      display: flex;
      flex: 1;
      min-height: 0;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 6px 10px 10px;
      color: var(--muted);
      text-align: center;
    }

    .widget-state strong {
      margin-top: 7px;
      color: var(--text);
      font-size: 13px;
      font-weight: 680;
    }

    .widget-state p {
      max-width: 260px;
      margin: 4px 0 0;
      font-size: 11.5px;
      line-height: 1.45;
    }

    .widget-state p:empty {
      display: none;
    }

    .widget-state-button {
      margin-top: 9px;
      height: 30px;
      padding: 0 11px;
      border: 0;
      border-radius: 5px;
      background: var(--accent);
      color: #ffffff;
      font-size: 12px;
      font-weight: 650;
      cursor: pointer;
    }

    .widget.is-dark .widget-state-button {
      color: #08201c;
    }

    .inline-error {
      width: 100%;
      margin: 0 0 5px;
      padding: 4px 7px;
      border: 0;
      border-radius: 4px;
      background: color-mix(in srgb, var(--danger) 14%, transparent);
      color: var(--danger);
      font-size: 10.5px;
      text-align: left;
      cursor: pointer;
    }

    .widget-tasks {
      display: grid;
      min-height: 0;
      overflow: hidden;
    }

    .widget-tasks.is-wide {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      column-gap: 12px;
    }

    .widget-task {
      display: grid;
      grid-template-columns: 22px minmax(0, 1fr);
      gap: 7px;
      align-items: center;
      min-height: 31px;
      padding: 2px 0;
      border-top: 1px solid var(--line);
    }

    .widget-task:first-child {
      border-top: 0;
    }

    .widget-check {
      display: grid;
      place-items: center;
      width: 20px;
      height: 20px;
      padding: 0;
      border: 1.5px solid color-mix(in srgb, var(--muted) 48%, transparent);
      border-radius: 50%;
      background: transparent;
      color: var(--accent);
      cursor: pointer;
    }

    .widget-check .ui-icon {
      opacity: 0;
    }

    .widget-check:hover:not(:disabled) {
      border-color: var(--accent);
      background: var(--accent-soft);
    }

    .widget-check:hover:not(:disabled) .ui-icon {
      opacity: 1;
    }

    .widget-task-main {
      min-width: 0;
    }

    .widget-task-title {
      display: block;
      width: 100%;
      padding: 0;
      overflow: hidden;
      border: 0;
      background: transparent;
      color: var(--text);
      font-size: 12.5px;
      font-weight: 600;
      line-height: 1.35;
      text-align: left;
      text-overflow: ellipsis;
      white-space: nowrap;
      cursor: pointer;
    }

    .widget-task-title:hover {
      color: var(--accent);
    }

    .widget-task-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      margin-top: 1px;
      color: var(--muted);
      font-size: 10px;
      line-height: 1.3;
    }

    .widget-project {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .project-dot {
      width: 6px;
      height: 6px;
      flex: none;
      border-radius: 50%;
    }

    .widget-due {
      flex: none;
      white-space: nowrap;
    }

    .widget-due.overdue {
      color: var(--danger);
      font-weight: 650;
    }

    .widget-more {
      flex: none;
      width: 100%;
      min-height: 22px;
      margin-top: auto;
      padding: 2px 0 0;
      border: 0;
      background: transparent;
      color: var(--muted);
      font-size: 10.5px;
      text-align: right;
      cursor: pointer;
    }

    .widget-more:hover {
      color: var(--accent);
    }

    .size-2x2 .widget-task-meta .widget-project {
      display: none;
    }

    .size-2x2 .widget-count {
      display: none;
    }

    .size-4x4 .widget-task {
      min-height: 36px;
      grid-template-columns: 24px minmax(0, 1fr);
      gap: 8px;
    }

    .size-4x4 .widget-task-title {
      font-size: 13px;
    }

    .size-4x4 .widget-task-meta {
      font-size: 10.5px;
    }

    .size-1xfull .widget-tasks.is-wide {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .size-1xfull .widget-task {
      border-top: 0;
    }

    @media (max-width: 300px) {
      .size-2x4 .widget-task-meta .widget-project {
        display: none;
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
