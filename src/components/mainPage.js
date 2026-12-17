import { html, css } from 'lit';
import { SunPanelPageElement } from '@sun-panel/micro-app';
import {
  CalendarDays,
  Check,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Flag,
  Inbox,
  ListTodo,
  LoaderCircle,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  WifiOff,
  X,
} from 'lucide';
import { renderIcon } from './icon.js';
import appConfig from '../../config/app.config.js';
import {
  clearToken,
  createTicktickClient,
  readToken,
  saveToken,
  TickTickError,
} from '../services/ticktick.js';
import { loadWorkspace } from '../services/workspace.js';
import {
  buildSchedulePayload,
  buildScheduleRangePayload,
  buildTaskUpdatePayload,
  canWriteProject,
  collectTasks,
  getTaskBucket,
  getTaskDayKey,
  getTaskDueRaw,
  getTaskProjectId,
  getTaskStartDayKey,
  isTaskSpan,
  parseDidaDate,
  taskToEditableForm,
} from '../utils/tasks.js';

const BUCKETS = [
  { id: 'overdue', labelKey: 'GROUP_OVERDUE' },
  { id: 'today', labelKey: 'GROUP_TODAY' },
  { id: 'tomorrow', labelKey: 'GROUP_TOMORROW' },
  { id: 'upcoming', labelKey: 'GROUP_UPCOMING' },
  { id: 'none', labelKey: 'GROUP_NONE' },
];

const PRIORITIES = [0, 1, 3, 5];
const FALLBACK_PROJECT_COLOR = '#2f8f83';
const APP_VERSION = appConfig.version;

function safeColor(value) {
  const color = String(value || '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : FALLBACK_PROJECT_COLOR;
}

export class TickTickMainPage extends SunPanelPageElement {
  static properties = {
    _booting: { state: true },
    _hasToken: { state: true },
    _loading: { state: true },
    _refreshing: { state: true },
    _projects: { state: true },
    _tasksByProject: { state: true },
    _projectErrors: { state: true },
    _selectedView: { state: true },
    _query: { state: true },
    _error: { state: true },
    _notice: { state: true },
    _noticeTone: { state: true },
    _composerOpen: { state: true },
    _composer: { state: true },
    _savingTask: { state: true },
    _editingTask: { state: true },
    _editForm: { state: true },
    _savingEdit: { state: true },
    _busyTaskId: { state: true },
    _confirmDeleteId: { state: true },
    _settingsOpen: { state: true },
    _tokenDraft: { state: true },
    _tokenVisible: { state: true },
    _savingToken: { state: true },
    _lastSyncedAt: { state: true },
    _tokenReadFailed: { state: true },
  };

  constructor() {
    super();
    this._booting = true;
    this._hasToken = false;
    this._loading = false;
    this._refreshing = false;
    this._projects = [];
    this._tasksByProject = {};
    this._projectErrors = [];
    this._selectedView = 'today';
    this._query = '';
    this._error = '';
    this._notice = null;
    this._noticeTone = 'success';
    this._composerOpen = false;
    this._composer = this._createEmptyComposer();
    this._savingTask = false;
    this._editingTask = null;
    this._editForm = null;
    this._savingEdit = false;
    this._busyTaskId = null;
    this._confirmDeleteId = null;
    this._settingsOpen = false;
    this._tokenDraft = '';
    this._tokenVisible = false;
    this._savingToken = false;
    this._lastSyncedAt = null;
    this._tokenReadFailed = false;

    this._alive = false;
    this._pollTimer = null;
    this._noticeTimer = null;
    this._loadSequence = 0;
    this._mutationEpoch = 0;
    this._projectRequestSeq = {};
    this._editScheduleDirty = false;
    this._authError = false;
  }

  onInitialized(context = {}) {
    super.onInitialized(context);
    this._alive = true;
    this._bootstrap(context.customParam || {});
  }

  onDisconnected() {
    this._alive = false;
    this._clearTimers();
    super.onDisconnected();
  }

  _createEmptyComposer(projectId = 'inbox') {
    return {
      title: '',
      content: '',
      projectId,
      due: '',
      allDay: false,
      priority: 0,
    };
  }

  _stopPolling() {
    const timer = this.spCtx?.api?.timer;
    if (this._pollTimer !== null && timer?.clearInterval) {
      timer.clearInterval(this._pollTimer);
    }
    this._pollTimer = null;
  }

  _clearTimers() {
    const timer = this.spCtx?.api?.timer;
    this._stopPolling();
    if (this._noticeTimer !== null && timer?.clearTimeout) {
      timer.clearTimeout(this._noticeTimer);
    }
    this._noticeTimer = null;
  }

  async _bootstrap(customParam = {}) {
    this._booting = true;
    this._tokenReadFailed = false;

    try {
      let token = '';
      try {
        token = await readToken(this.spCtx.api);
      } catch (error) {
        if (!this._alive) return;
        this._hasToken = false;
        this._tokenReadFailed = true;
        this._handleError(error);
        return;
      }
      if (!this._alive) return;

      this._hasToken = Boolean(token);
      if (this._hasToken) {
        const loaded = await this._loadWorkspace();
        if (!this._alive) return;

        if (loaded) {
          this._startPolling();
        } else if (this._authError) {
          try {
            await clearToken(this.spCtx.api);
          } catch (clearError) {
            if (!this._alive) return;
            this._handleError(clearError);
          }
          if (!this._alive) return;
          this._hasToken = false;
        }
      } else {
        this._stopPolling();
      }

      if (this._alive && !this._tokenReadFailed && customParam?.settings) {
        this._openSettings();
      }
    } finally {
      if (this._alive) {
        this._booting = false;
      }
    }
  }

  _retryBootstrap() {
    if (this._booting) return;
    this._bootstrap({});
  }

  _startPolling() {
    const timer = this.spCtx?.api?.timer;
    if (!timer?.setInterval || !this._hasToken) return;

    this._stopPolling();
    this._pollTimer = timer.setInterval(() => {
      if (
        this._alive
        && this._hasToken
        && document.visibilityState === 'visible'
        && !this._savingTask
        && !this._savingEdit
        && !this._settingsOpen
      ) {
        this._loadWorkspace({ silent: true });
      }
    }, 60000);
  }

  async _loadWorkspace({ silent = false } = {}) {
    const sequence = ++this._loadSequence;
    const mutationEpoch = this._mutationEpoch;
    const client = createTicktickClient(this.spCtx.api);

    if (silent) {
      this._refreshing = true;
    } else {
      this._loading = true;
    }

    try {
      const data = await loadWorkspace(client, { includeUndone: true });
      if (
        !this._alive
        || sequence !== this._loadSequence
        || mutationEpoch !== this._mutationEpoch
      ) {
        return false;
      }

      this._projects = data.projects;
      this._tasksByProject = data.tasksByProject;
      this._projectErrors = data.projectErrors;
      this._error = '';
      this._authError = false;
      this._lastSyncedAt = new Date();
      this._ensureSelection();
      return true;
    } catch (error) {
      if (
        !this._alive
        || sequence !== this._loadSequence
        || mutationEpoch !== this._mutationEpoch
      ) {
        return false;
      }
      this._handleError(error);
      return false;
    } finally {
      if (this._alive && sequence === this._loadSequence) {
        this._loading = false;
        this._refreshing = false;
      }
    }
  }

  _handleError(error) {
    console.error('[Dida Tasks]', error);
    const status = Number(error?.status) || 0;
    this._authError = status === 401 || status === 403;

    if (this._authError) {
      this._error = this.t('ERR_AUTH');
      this._stopPolling();
      return;
    }

    if (status > 0 || error?.type === 'microApp') {
      this._error = this.t('ERR_UNKNOWN', {
        message: error?.message || 'unknown error',
      });
      return;
    }

    this._error = this.t('ERR_NETWORK');
  }

  _handleMutationError(error) {
    this._handleError(error);
    this._showNotice(this._error, 'error');
  }

  _ensureSelection() {
    const ids = new Set((this._projects || []).map((project) => project.id));
    if (
      !['today', 'all', 'inbox'].includes(this._selectedView)
      && !ids.has(this._selectedView)
    ) {
      this._selectedView = 'today';
    }

    if (!this._isWritableProject(this._composer?.projectId)) {
      this._composer = {
        ...this._composer,
        projectId: 'inbox',
      };
    }
  }

  _getProjects() {
    return (this._projects || []).map((project) => (
      project.id === 'inbox'
        ? { ...project, name: this.t('NAV_INBOX'), isInbox: true }
        : project
    ));
  }

  _isWritableProject(projectId) {
    const project = this._getProjects().find((item) => item.id === projectId);
    return Boolean(project) && canWriteProject(project);
  }

  _getWritableProjects() {
    return this._getProjects().filter(canWriteProject);
  }

  _resolveApiProjectId(projectId) {
    const project = this._getProjects().find((item) => item.id === projectId);
    return project?.sourceId || projectId;
  }

  _getProjectName(projectId) {
    const project = this._getProjects().find((item) => item.id === projectId);
    return project?.name || projectId;
  }

  _getTimeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone
        || 'Asia/Shanghai';
    } catch {
      return 'Asia/Shanghai';
    }
  }

  _countForView(viewId) {
    return collectTasks({
      tasksByProject: this._tasksByProject,
      projects: this._getProjects(),
      viewId,
      query: '',
    }).length;
  }

  _visibleTasks() {
    return collectTasks({
      tasksByProject: this._tasksByProject,
      projects: this._getProjects(),
      viewId: this._selectedView,
      query: this._query,
    });
  }

  _viewTitle() {
    if (this._selectedView === 'today') return this.t('HEADER_TODAY');
    if (this._selectedView === 'all') return this.t('HEADER_ALL');
    if (this._selectedView === 'inbox') return this.t('HEADER_INBOX');
    return this._getProjectName(this._selectedView);
  }

  _viewSubtitle(taskCount) {
    if (this._query.trim()) {
      return this.t('SUBTITLE_SEARCH_RESULT', { count: taskCount });
    }
    return this.t('SUBTITLE_TASK_COUNT', { count: taskCount });
  }

  _selectView(viewId) {
    this._selectedView = viewId;
    this._confirmDeleteId = null;
    this._editingTask = null;

    if (this._composerOpen) {
      const candidateProjectId = !['today', 'all'].includes(viewId)
        ? viewId
        : this._composer.projectId;
      const nextProjectId = this._isWritableProject(candidateProjectId)
        ? candidateProjectId
        : 'inbox';
      if (nextProjectId) {
        this._composer = {
          ...this._composer,
          projectId: nextProjectId,
        };
      }
    }
  }

  _handleSearch(event) {
    this._query = event.target.value;
  }

  _clearSearch() {
    this._query = '';
    this.updateComplete.then(() => {
      this.renderRoot.querySelector('#task-search')?.focus();
    });
  }

  _focusAfterUpdate(selector) {
    this.updateComplete.then(() => {
      this.renderRoot.querySelector(selector)?.focus();
    });
  }

  _refreshAll() {
    if (this._refreshing || this._loading) return;
    this._loadWorkspace({ silent: true });
  }

  _showNotice(message, tone = 'success') {
    this._notice = message;
    this._noticeTone = tone;

    const timer = this.spCtx?.api?.timer;
    if (this._noticeTimer !== null && timer?.clearTimeout) {
      timer.clearTimeout(this._noticeTimer);
    }

    if (timer?.setTimeout) {
      this._noticeTimer = timer.setTimeout(() => {
        if (!this._alive) return;
        this._notice = null;
        this._noticeTimer = null;
      }, 3600);
    }
  }

  _toggleComposer() {
    if (this._composerOpen) {
      this._closeComposer();
      return;
    }

    const selectedProjectId = !['today', 'all'].includes(this._selectedView)
      ? this._selectedView
      : (this._composer.projectId || 'inbox');
    const validProjectId = this._isWritableProject(selectedProjectId)
      ? selectedProjectId
      : 'inbox';

    this._composer = this._createEmptyComposer(validProjectId);
    this._composerOpen = true;
    this._editingTask = null;
    this._focusAfterUpdate('#new-task-title');
  }

  _closeComposer() {
    if (this._savingTask) return;
    this._composerOpen = false;
    this._composer = this._createEmptyComposer();
  }

  _updateComposer(field, value) {
    this._composer = {
      ...this._composer,
      [field]: value,
    };
  }

  _setComposerAllDay(checked) {
    let due = this._composer.due;
    if (checked && due.includes('T')) {
      due = due.slice(0, 10);
    } else if (!checked && due && !due.includes('T')) {
      due = `${due}T09:00`;
    }
    this._composer = {
      ...this._composer,
      allDay: checked,
      due,
    };
  }

  async _submitNewTask(event) {
    event.preventDefault();
    if (this._savingTask) return;

    const title = String(this._composer.title || '').trim();
    if (!title) {
      this._showNotice(this.t('ERR_TITLE_REQUIRED'), 'error');
      this._focusAfterUpdate('#new-task-title');
      return;
    }

    const projectId = this._composer.projectId || 'inbox';
    if (!this._isWritableProject(projectId)) {
      this._showNotice(this.t('READ_ONLY_LIST'), 'error');
      return;
    }
    const apiProjectId = this._resolveApiProjectId(projectId);
    const payload = {
      title,
      projectId: apiProjectId,
      priority: Number(this._composer.priority) || 0,
      ...buildSchedulePayload(
        this._composer.due,
        this._composer.allDay,
        this._getTimeZone(),
      ),
    };
    const content = String(this._composer.content || '').trim();
    if (content) payload.content = content;

    this._savingTask = true;
    try {
      await createTicktickClient(this.spCtx.api).createTask(payload);
      await this._refreshProject(projectId);
      if (!this._alive) return;

      this._composerOpen = false;
      this._composer = this._createEmptyComposer(projectId);
      this._showNotice(this.t('NOTICE_TASK_ADDED'));
    } catch (error) {
      if (this._alive) {
        this._handleMutationError(error);
      }
    } finally {
      if (this._alive) {
        this._savingTask = false;
      }
    }
  }

  async _refreshProject(projectId) {
    const projectSequence = (this._projectRequestSeq[projectId] || 0) + 1;
    this._projectRequestSeq[projectId] = projectSequence;
    const workspaceSequence = this._loadSequence;
    this._mutationEpoch += 1;

    try {
      const data = await createTicktickClient(this.spCtx.api)
        .getProjectData(this._resolveApiProjectId(projectId));
      if (
        !this._alive
        || this._projectRequestSeq[projectId] !== projectSequence
        || this._loadSequence !== workspaceSequence
      ) {
        return false;
      }

      this._tasksByProject = {
        ...this._tasksByProject,
        [projectId]: data.tasks,
      };
      this._lastSyncedAt = new Date();
      this._projectErrors = (this._projectErrors || []).filter(
        (item) => item.projectId !== projectId,
      );
      return true;
    } catch (error) {
      if (
        this._alive
        && this._projectRequestSeq[projectId] === projectSequence
        && this._loadSequence === workspaceSequence
      ) {
        this._handleError(error);
      }
      return false;
    }
  }

  _removeTaskFromState(task) {
    const projectId = task._projectId
      || task.projectId
      || this._selectedView;
    const current = this._tasksByProject[projectId] || [];
    this._tasksByProject = {
      ...this._tasksByProject,
      [projectId]: current.filter((item) => item.id !== task.id),
    };
  }

  async _completeTask(task, event) {
    event?.stopPropagation();
    if (this._busyTaskId) return;
    if (task._canWrite === false) {
      this._showNotice(this.t('READ_ONLY_LIST'), 'error');
      return;
    }

    const projectId = getTaskProjectId(task, task._projectId);
    this._busyTaskId = task.id;
    this._confirmDeleteId = null;

    try {
      await createTicktickClient(this.spCtx.api)
        .completeTask(projectId, task.id);
      if (!this._alive) return;

      this._removeTaskFromState(task);
      this._showNotice(this.t('NOTICE_TASK_COMPLETED'));
      await this._refreshProject(projectId);
    } catch (error) {
      if (this._alive) {
        this._handleMutationError(error);
      }
    } finally {
      if (this._alive) {
        this._busyTaskId = null;
      }
    }
  }

  _requestDelete(task, event) {
    event?.stopPropagation();
    if (task._canWrite === false) {
      this._showNotice(this.t('READ_ONLY_LIST'), 'error');
      return;
    }
    if (this._confirmDeleteId === task.id) {
      this._deleteTask(task);
      return;
    }
    this._confirmDeleteId = task.id;
  }

  _cancelDelete(event) {
    event?.stopPropagation();
    this._confirmDeleteId = null;
  }

  async _deleteTask(task) {
    if (this._busyTaskId) return;
    if (task._canWrite === false) {
      this._showNotice(this.t('READ_ONLY_LIST'), 'error');
      return;
    }

    const projectId = getTaskProjectId(task, task._projectId);
    this._busyTaskId = task.id;
    this._confirmDeleteId = null;

    try {
      await createTicktickClient(this.spCtx.api)
        .deleteTask(projectId, task.id);
      if (!this._alive) return;

      this._removeTaskFromState(task);
      this._showNotice(this.t('NOTICE_TASK_DELETED'));
      await this._refreshProject(projectId);
    } catch (error) {
      if (this._alive) {
        this._handleMutationError(error);
      }
    } finally {
      if (this._alive) {
        this._busyTaskId = null;
      }
    }
  }

  _openEdit(task, event) {
    event?.stopPropagation();
    if (task._canWrite === false) {
      this._showNotice(this.t('READ_ONLY_LIST'), 'error');
      return;
    }
    this._editingTask = task;
    this._editForm = taskToEditableForm(task);
    this._editScheduleDirty = false;
    this._composerOpen = false;
    this._confirmDeleteId = null;
    this._focusAfterUpdate('#edit-task-title');
  }

  _closeEdit() {
    if (this._savingEdit) return;
    this._editingTask = null;
    this._editForm = null;
    this._editScheduleDirty = false;
  }

  _updateEditForm(field, value) {
    if (field === 'start' || field === 'due') {
      this._editScheduleDirty = true;
    }
    this._editForm = {
      ...this._editForm,
      [field]: value,
    };
  }

  _normalizeEditDate(value, allDay) {
    if (!value) return '';
    if (allDay) return value.includes('T') ? value.slice(0, 10) : value;
    return value.includes('T') ? value : `${value}T09:00`;
  }

  _setEditAllDay(checked) {
    this._editForm = {
      ...this._editForm,
      allDay: checked,
      start: this._normalizeEditDate(this._editForm.start, checked),
      due: this._normalizeEditDate(this._editForm.due, checked),
    };
    this._editScheduleDirty = true;
  }

  async _saveEdit(event) {
    event.preventDefault();
    if (this._savingEdit || !this._editingTask) return;
    if (this._editingTask._canWrite === false) {
      this._showNotice(this.t('READ_ONLY_LIST'), 'error');
      return;
    }

    const title = String(this._editForm.title || '').trim();
    if (!title) {
      this._showNotice(this.t('ERR_TITLE_REQUIRED'), 'error');
      return;
    }

    const task = this._editingTask;
    const projectId = getTaskProjectId(task, task._projectId);
    const content = String(this._editForm.content || '').trim();
    const patch = {
      title,
      content,
      priority: Number(this._editForm.priority) || 0,
    };

    if (this._editScheduleDirty) {
      const start = String(this._editForm.start || '').trim();
      const due = String(this._editForm.due || '').trim();
      if (start && !due) {
        this._showNotice(this.t('ERR_DUE_REQUIRED'), 'error');
        return;
      }
      const schedule = buildScheduleRangePayload(
        start,
        due,
        this._editForm.allDay,
        this._getTimeZone(),
      );
      if (!schedule) {
        this._showNotice(this.t('ERR_DATE_RANGE'), 'error');
        return;
      }
      Object.assign(patch, schedule);
    }

    const payload = buildTaskUpdatePayload(task, patch);

    this._savingEdit = true;
    try {
      await createTicktickClient(this.spCtx.api).updateTask(payload);
      await this._refreshProject(projectId);
      if (!this._alive) return;

      this._editingTask = null;
      this._editForm = null;
      this._editScheduleDirty = false;
      this._showNotice(this.t('NOTICE_TASK_UPDATED'));
    } catch (error) {
      if (this._alive) {
        this._handleMutationError(error);
      }
    } finally {
      if (this._alive) {
        this._savingEdit = false;
      }
    }
  }

  _openSettings() {
    this._tokenDraft = '';
    this._tokenVisible = false;
    this._settingsOpen = true;
    this._focusAfterUpdate('#settings-token-input');
  }

  _closeSettings() {
    if (this._savingToken) return;
    this._settingsOpen = false;
    this._tokenDraft = '';
    this._tokenVisible = false;
  }

  async _saveTokenFromForm(event) {
    event.preventDefault();
    if (this._savingToken) return;

    const nextToken = String(this._tokenDraft || '').trim();
    if (!nextToken) {
      this._error = this.t('ERR_TOKEN_EMPTY');
      return;
    }

    const wasConnected = this._hasToken;
    let previousToken = '';
    let tokenReplaced = false;
    this._savingToken = true;
    this._error = '';

    try {
      if (wasConnected) {
        previousToken = await readToken(this.spCtx.api);
        if (!previousToken) {
          throw new TickTickError('无法读取当前 Token，已取消替换', {
            type: 'microApp',
          });
        }
      }

      await saveToken(this.spCtx.api, nextToken);
      tokenReplaced = true;
      const loaded = await this._loadWorkspace();
      if (!this._alive) return;

      if (loaded) {
        this._hasToken = true;
        this._tokenReadFailed = false;
        this._settingsOpen = false;
        this._tokenDraft = '';
        this._tokenVisible = false;
        tokenReplaced = false;
        this._startPolling();
        this._showNotice(this.t('NOTICE_TOKEN_SAVED'));
        return;
      }

      const failureMessage = this._error;
      if (wasConnected && previousToken) {
        await saveToken(this.spCtx.api, previousToken);
        tokenReplaced = false;
        await this._loadWorkspace({ silent: true });
        if (!this._alive) return;
        this._hasToken = true;
        this._startPolling();
      } else {
        await clearToken(this.spCtx.api);
        tokenReplaced = false;
        this._hasToken = false;
        this._stopPolling();
      }
      if (!this._alive) return;
      this._error = failureMessage || this.t('ERR_AUTH');
    } catch (error) {
      if (!this._alive) return;

      let finalError = error;
      if (tokenReplaced && wasConnected && previousToken) {
        try {
          await saveToken(this.spCtx.api, previousToken);
          await this._loadWorkspace({ silent: true });
          if (!this._alive) return;
          this._hasToken = true;
          this._startPolling();
        } catch (restoreError) {
          this._hasToken = false;
          this._stopPolling();
          finalError = restoreError;
        }
      } else if (tokenReplaced) {
        try {
          await clearToken(this.spCtx.api);
        } catch (clearError) {
          finalError = clearError;
        }
        if (!this._alive) return;
        this._hasToken = false;
        this._stopPolling();
      }

      this._handleError(finalError);
    } finally {
      if (this._alive) {
        this._savingToken = false;
      }
    }
  }

  async _disconnect() {
    if (this._savingToken) return;

    this._savingToken = true;
    try {
      await clearToken(this.spCtx.api);
      if (!this._alive) return;

      this._clearTimers();
      this._loadSequence += 1;
      this._mutationEpoch += 1;
      this._hasToken = false;
      this._tokenReadFailed = false;
      this._settingsOpen = false;
      this._tokenDraft = '';
      this._projects = [];
      this._tasksByProject = {};
      this._projectErrors = [];
      this._selectedView = 'today';
      this._query = '';
      this._error = '';
      this._authError = false;
      this._lastSyncedAt = null;
      this._composerOpen = false;
      this._editingTask = null;
      this._editForm = null;
      this._editScheduleDirty = false;
      this._showNotice(this.t('NOTICE_DISCONNECTED'));
    } catch (error) {
      if (this._alive) {
        this._handleError(error);
      }
    } finally {
      if (this._alive) {
        this._savingToken = false;
      }
    }
  }

  _handleDrawerBackdrop(event) {
    if (event.target === event.currentTarget) {
      this._closeEdit();
    }
  }

  _handleDialogBackdrop(event) {
    if (event.target === event.currentTarget) {
      this._closeSettings();
    }
  }

  _formatDue(task) {
    const raw = getTaskDueRaw(task);
    if (!raw) return this.t('DUE_NONE');

    const bucket = getTaskBucket(task);
    if (bucket === 'none') return this.t('DUE_NONE');

    const language = this.spCtx?.language || 'zh-CN';
    let date = null;
    let timeText = '';

    if (task.isAllDay) {
      const dayKey = getTaskDayKey(task);
      if (!dayKey) return raw;
      const [year, month, day] = dayKey.split('-').map(Number);
      date = new Date(year, month - 1, day);
    } else {
      date = parseDidaDate(raw);
      if (!date) return raw;
      timeText = new Intl.DateTimeFormat(language, {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(date);
    }

    const includeYear = date.getFullYear() !== new Date().getFullYear();
    const dateText = new Intl.DateTimeFormat(language, {
      month: 'short',
      day: 'numeric',
      ...(includeYear ? { year: 'numeric' } : {}),
    }).format(date);
    const timeSuffix = timeText ? ` ${timeText}` : '';

    if (
      bucket === 'today'
      && isTaskSpan(task)
      && getTaskStartDayKey(task) < getTaskDayKey(task)
    ) {
      return `${this.t('DUE_IN_PROGRESS')} · ${dateText}${timeSuffix}`;
    }
    if (bucket === 'today') return `${this.t('DUE_TODAY')}${timeSuffix}`;
    if (bucket === 'tomorrow') return `${this.t('DUE_TOMORROW')}${timeSuffix}`;
    if (bucket === 'overdue') {
      return `${this.t('DUE_OVERDUE')} · ${dateText}${timeSuffix}`;
    }
    return `${dateText}${timeSuffix}`;
  }

  _priorityLabel(priority) {
    const normalized = PRIORITIES.includes(Number(priority))
      ? Number(priority)
      : 0;
    return this.t(`PRIORITY_${normalized}`);
  }

  _renderLoadingScreen() {
    return html`
      <div class="loading-screen">
        <div class="center-state">
          ${renderIcon(LoaderCircle, 26, 'spin')}
          <h2>${this.t('LOADING_TITLE')}</h2>
          <p>${this.t('LOADING_SUBTITLE')}</p>
        </div>
      </div>
    `;
  }

  _renderAuthLoadError() {
    return html`
      <div class="auth-wrap">
        <section class="auth-panel auth-load-error">
          <div class="auth-brand">
            <img src=${this.getAssetPath('/icon.png')} alt="">
            <div>
              <div class="brand-name">${this.t('APP_NAME')}</div>
              <div class="brand-caption">Sun-Panel v${APP_VERSION}</div>
            </div>
          </div>

          <h1 class="auth-title">${this.t('ERR_TOKEN_LOAD_TITLE')}</h1>
          <p class="auth-subtitle">${this.t('ERR_TOKEN_LOAD_BODY')}</p>
          ${this._error
    ? html`
              <div class="banner error auth-error" role="alert">
                ${renderIcon(WifiOff, 16)}
                <span>${this._error}</span>
              </div>
            `
    : ''}
          <button
            class="btn-primary auth-submit"
            type="button"
            ?disabled=${this._booting}
            @click=${this._retryBootstrap}
          >
            ${renderIcon(RefreshCw, 16)}
            <span>${this.t('COMMON_RETRY')}</span>
          </button>
        </section>
      </div>
    `;
  }

  _renderAuth() {
    const error = this._error
      ? html`
        <div class="banner error auth-error" role="alert">
          ${renderIcon(WifiOff, 16)}
          <span>${this._error}</span>
        </div>
      `
      : '';

    return html`
      <div class="auth-wrap">
        <section class="auth-panel">
          <div class="auth-brand">
            <img src=${this.getAssetPath('/icon.png')} alt="">
            <div>
              <div class="brand-name">${this.t('APP_NAME')}</div>
              <div class="brand-caption">Sun-Panel v${APP_VERSION}</div>
            </div>
          </div>

          <h1 class="auth-title">${this.t('AUTH_TITLE')}</h1>
          <p class="auth-subtitle">${this.t('AUTH_SUBTITLE')}</p>

          <ol class="auth-steps">
            <li>
              <span class="step-number">1</span>
              <span>${this.t('AUTH_STEP_1')}</span>
            </li>
            <li>
              <span class="step-number">2</span>
              <span>${this.t('AUTH_STEP_2')}</span>
            </li>
            <li>
              <span class="step-number">3</span>
              <span>${this.t('AUTH_STEP_3')}</span>
            </li>
          </ol>

          <a
            class="auth-link"
            href="https://dida365.com/webapp/"
            target="_blank"
            rel="noopener noreferrer"
          >
            ${this.t('AUTH_OPEN_DIDA')}
            ${renderIcon(ExternalLink, 14)}
          </a>

          ${error}

          <form class="auth-form" @submit=${this._saveTokenFromForm}>
            <label class="field-label" for="auth-token-input">
              ${this.t('AUTH_TOKEN_LABEL')}
            </label>
            <div class="token-input-wrap">
              <input
                id="auth-token-input"
                class="token-input"
                type=${this._tokenVisible ? 'text' : 'password'}
                autocomplete="off"
                spellcheck="false"
                placeholder=${this.t('AUTH_TOKEN_PLACEHOLDER')}
                .value=${this._tokenDraft}
                @input=${(event) => {
    this._tokenDraft = event.target.value;
  }}
              >
              <button
                class="token-toggle"
                type="button"
                title=${this._tokenVisible
    ? this.t('AUTH_HIDE_TOKEN')
    : this.t('AUTH_SHOW_TOKEN')}
                aria-label=${this._tokenVisible
    ? this.t('AUTH_HIDE_TOKEN')
    : this.t('AUTH_SHOW_TOKEN')}
                @click=${() => {
    this._tokenVisible = !this._tokenVisible;
  }}
              >
                ${renderIcon(this._tokenVisible ? EyeOff : Eye, 17)}
              </button>
            </div>
            <p class="auth-hint">${this.t('AUTH_TOKEN_HINT')}</p>
            <button
              class="btn-primary auth-submit"
              type="submit"
              ?disabled=${this._savingToken}
            >
              ${this._savingToken
    ? renderIcon(LoaderCircle, 16, 'spin')
    : renderIcon(Plus, 16)}
              <span>${this._savingToken
    ? this.t('AUTH_CONNECTING')
    : this.t('AUTH_CONNECT')}</span>
            </button>
          </form>
        </section>
      </div>
    `;
  }

  _renderSidebar() {
    const mainViews = [
      {
        id: 'today',
        label: this.t('NAV_TODAY'),
        icon: CalendarDays,
        count: this._countForView('today'),
      },
      {
        id: 'all',
        label: this.t('NAV_ALL'),
        icon: ListTodo,
        count: this._countForView('all'),
      },
      {
        id: 'inbox',
        label: this.t('NAV_INBOX'),
        icon: Inbox,
        count: this._countForView('inbox'),
      },
    ];
    const projects = this._getProjects()
      .filter((project) => !project.isInbox && project.id !== 'inbox');

    return html`
      <aside class="sidebar">
        <div class="brand">
          <img class="brand-logo" src=${this.getAssetPath('/icon.png')} alt="">
          <div class="brand-copy">
            <div class="brand-name">${this.t('APP_NAME')}</div>
            <div class="brand-status">
              <span class="status-dot"></span>
              <span>${this.t('NAV_CONNECTED')}</span>
            </div>
          </div>
        </div>

        <div class="nav-scroll">
          <nav class="nav-list" aria-label=${this.t('APP_NAME')}>
            ${mainViews.map((view) => this._renderNavItem({
    ...view,
    leading: renderIcon(view.icon, 17),
    key: view.id,
  }))}
          </nav>

          <div class="nav-section-label">${this.t('NAV_PROJECTS')}</div>
          <nav class="nav-list">
            ${projects.map((project) => this._renderNavItem({
    key: project.id,
    label: project.name,
    count: this._countForView(project.id),
    leading: html`
                <span
                  class="project-dot"
                  style=${`background:${safeColor(project.color)}`}
                ></span>
              `,
  }))}
          </nav>
        </div>

        <div class="sidebar-footer">
          <button
            class="side-button"
            type="button"
            @click=${this._openSettings}
          >
            ${renderIcon(Settings, 17)}
            <span>${this.t('COMMON_SETTINGS')}</span>
          </button>
        </div>
      </aside>
    `;
  }

  _renderNavItem({ key, label, count, leading }) {
    const active = this._selectedView === key;
    return html`
      <button
        class="nav-item ${active ? 'active' : ''}"
        type="button"
        title=${label}
        aria-current=${active ? 'page' : 'false'}
        @click=${() => this._selectView(key)}
      >
        ${leading}
        <span class="nav-label">${label}</span>
        <span class="nav-count">${count}</span>
      </button>
    `;
  }

  _renderTopbar(tasks) {
    return html`
      <header class="topbar">
        <div class="title-block">
          <div class="title-line">
            <h1 class="page-title">${this._viewTitle()}</h1>
            <span class="version-badge">v${APP_VERSION}</span>
          </div>
          <div class="page-subtitle">${this._viewSubtitle(tasks.length)}</div>
        </div>

        <div class="top-actions">
          <div class="search-box">
            ${renderIcon(Search, 16)}
            <input
              id="task-search"
              class="search-input"
              type="search"
              spellcheck="false"
              aria-label=${this.t('SEARCH_PLACEHOLDER')}
              placeholder=${this.t('SEARCH_PLACEHOLDER')}
              .value=${this._query}
              @input=${this._handleSearch}
            >
            ${this._query
    ? html`
                <button
                  class="search-clear"
                  type="button"
                  title=${this.t('SEARCH_CLEAR')}
                  aria-label=${this.t('SEARCH_CLEAR')}
                  @click=${this._clearSearch}
                >
                  ${renderIcon(X, 14)}
                </button>
              `
    : ''}
          </div>

          <button
            class="btn-icon"
            type="button"
            title=${this.t('ACTION_REFRESH')}
            aria-label=${this.t('ACTION_REFRESH')}
            ?disabled=${this._refreshing}
            @click=${this._refreshAll}
          >
            ${renderIcon(
    RefreshCw,
    17,
    this._refreshing ? 'spin' : '',
  )}
          </button>

          <button
            class="btn-primary"
            type="button"
            @click=${this._toggleComposer}
          >
            ${renderIcon(this._composerOpen ? X : Plus, 16)}
            <span>${this._composerOpen
    ? this.t('COMMON_CANCEL')
    : this.t('ACTION_ADD')}</span>
          </button>
        </div>
      </header>
    `;
  }

  _renderAlerts() {
    const errorBanner = this._error
      ? html`
        <div class="banner error" role="alert">
          ${renderIcon(WifiOff, 16)}
          <span>${this._error}</span>
          ${this._authError
    ? html`
              <button
                class="btn-text"
                type="button"
                @click=${this._openSettings}
              >
                ${this.t('COMMON_SETTINGS')}
              </button>
            `
    : html`
              <button
                class="btn-text"
                type="button"
                @click=${this._refreshAll}
              >
                ${this.t('COMMON_RETRY')}
              </button>
            `}
        </div>
      `
      : '';

    const partialBanner = !this._error && this._projectErrors?.length
      ? html`
        <div class="banner warning" role="status">
          ${renderIcon(WifiOff, 16)}
          <span>${this.t('ERR_PARTIAL_PROJECTS', {
    count: this._projectErrors.length,
  })}</span>
        </div>
      `
      : '';

    return html`${errorBanner}${partialBanner}`;
  }

  _renderComposer() {
    const projects = this._getWritableProjects();
    return html`
      <form class="composer" @submit=${this._submitNewTask}>
        <div class="composer-title-row">
          <input
            id="new-task-title"
            class="composer-title"
            type="text"
            maxlength="300"
            autocomplete="off"
            placeholder=${this.t('COMPOSER_PLACEHOLDER')}
            .value=${this._composer.title}
            @input=${(event) => {
    this._composer.title = event.target.value;
  }}
          >
          <button
            class="btn-primary"
            type="submit"
            ?disabled=${this._savingTask}
          >
            ${this._savingTask
    ? renderIcon(LoaderCircle, 16, 'spin')
    : renderIcon(Plus, 16)}
            <span>${this._savingTask
    ? this.t('COMPOSER_SAVING')
    : this.t('COMPOSER_ADD')}</span>
          </button>
          <button
            class="btn-icon"
            type="button"
            title=${this.t('COMMON_CLOSE')}
            aria-label=${this.t('COMMON_CLOSE')}
            @click=${this._closeComposer}
          >
            ${renderIcon(X, 17)}
          </button>
        </div>

        <input
          class="composer-note"
          type="text"
          autocomplete="off"
          placeholder=${this.t('COMPOSER_CONTENT_PLACEHOLDER')}
          .value=${this._composer.content}
          @input=${(event) => {
    this._composer.content = event.target.value;
  }}
        >

        <div class="composer-fields">
          <label class="composer-field">
            <span class="composer-field-label">
              ${this.t('COMPOSER_LIST')}
            </span>
            <select
              class="field"
              .value=${this._composer.projectId}
              @change=${(event) => {
    this._updateComposer('projectId', event.target.value);
  }}
            >
              ${projects.map((project) => html`
                <option value=${project.id} ?selected=${project.id === this._composer.projectId}>
                  ${project.name}
                </option>
              `)}
            </select>
          </label>

          <label class="composer-field">
            <span class="composer-field-label">
              ${this.t('COMPOSER_DUE')}
            </span>
            <input
              class="field"
              type=${this._composer.allDay ? 'date' : 'datetime-local'}
              .value=${this._composer.due}
              @input=${(event) => {
    this._updateComposer('due', event.target.value);
  }}
            >
          </label>

          <label class="check-pill composer-check">
            <input
              type="checkbox"
              .checked=${this._composer.allDay}
              @change=${(event) => {
    this._setComposerAllDay(event.target.checked);
  }}
            >
            <span>${this.t('COMPOSER_ALL_DAY')}</span>
          </label>

          <label class="composer-field">
            <span class="composer-field-label">
              ${this.t('COMPOSER_PRIORITY')}
            </span>
            <select
              class="field"
              .value=${String(this._composer.priority)}
              @change=${(event) => {
    this._updateComposer('priority', Number(event.target.value));
  }}
            >
              ${PRIORITIES.map((priority) => html`
                <option value=${priority} ?selected=${Number(this._composer.priority) === priority}>
                  ${this._priorityLabel(priority)}
                </option>
              `)}
            </select>
          </label>
        </div>
      </form>
    `;
  }

  _renderTaskGroups(tasks) {
    const groups = BUCKETS
      .map((bucket) => ({
        ...bucket,
        tasks: tasks.filter((task) => getTaskBucket(task) === bucket.id),
      }))
      .filter((group) => group.tasks.length > 0);

    return html`
      <div class="task-board">
        ${groups.map((group) => html`
          <section class="task-group">
            <div class="group-heading">
              <span>${this.t(group.labelKey)}</span>
              <span class="group-count">${group.tasks.length}</span>
            </div>
            ${group.tasks.map((task) => this._renderTaskRow(task))}
          </section>
        `)}
      </div>
    `;
  }

  _renderTaskRow(task) {
    const busy = this._busyTaskId === task.id;
    const confirming = this._confirmDeleteId === task.id;
    const bucket = getTaskBucket(task);
    const priority = Number(task.priority || 0);
    const tags = Array.isArray(task.tags) ? task.tags : [];
    const showProject = ['today', 'all'].includes(this._selectedView);
    const editable = task._canWrite !== false;
    const completeLabel = editable
      ? this.t('ACTION_COMPLETE')
      : this.t('READ_ONLY_LIST');

    return html`
      <div class="task-row ${busy ? 'is-busy' : ''} ${editable ? '' : 'is-readonly'}">
        <button
          class="task-check"
          type="button"
          title=${completeLabel}
          aria-label=${completeLabel}
          ?disabled=${Boolean(this._busyTaskId) || !editable}
          @click=${(event) => this._completeTask(task, event)}
        >
          ${busy
    ? renderIcon(LoaderCircle, 15, 'spin')
    : renderIcon(Check, 15)}
        </button>

        <div class="task-main">
          ${editable
    ? html`
              <button
                class="task-title"
                type="button"
                title=${task.title || ''}
                @click=${(event) => this._openEdit(task, event)}
              >
                ${task.title || ''}
              </button>
            `
    : html`
              <span class="task-title task-title-static" title=${task.title || ''}>
                ${task.title || ''}
              </span>
            `}

          <div class="task-meta">
            ${showProject && task._projectName
    ? html`
                <span class="meta-item">
                  <span
                    class="project-dot"
                    style=${`background:${safeColor(task._projectColor)}`}
                  ></span>
                  <span class="meta-project-name">${task._projectName}</span>
                </span>
              `
    : ''}

            <span class="meta-item due ${bucket}">
              ${renderIcon(CalendarDays, 12)}
              <span>${this._formatDue(task)}</span>
            </span>

            ${priority > 0
    ? html`
                <span class="meta-item priority p${priority}">
                  ${renderIcon(Flag, 12)}
                  <span>${this._priorityLabel(priority)}</span>
                </span>
              `
    : ''}

            ${tags.slice(0, 2).map((tag) => html`
              <span class="meta-item meta-tag">#${tag}</span>
            `)}
          </div>
        </div>

        <div class="task-actions">
          ${!editable
    ? html`
              <span class="readonly-badge" title=${this.t('READ_ONLY_LIST')}>
                ${renderIcon(Lock, 13)}
                <span>${this.t('READ_ONLY_LIST')}</span>
              </span>
            `
    : confirming
      ? html`
              <div class="confirm-box">
                <span class="confirm-text">${this.t('DELETE_CONFIRM')}</span>
                <button
                  class="btn-text danger"
                  type="button"
                  @click=${(event) => this._requestDelete(task, event)}
                >
                  ${this.t('DELETE_CONFIRM_ACTION')}
                </button>
                <button
                  class="btn-text"
                  type="button"
                  @click=${this._cancelDelete}
                >
                  ${this.t('COMMON_CANCEL')}
                </button>
              </div>
            `
      : html`
              <button
                class="row-action"
                type="button"
                title=${this.t('ACTION_EDIT')}
                aria-label=${this.t('ACTION_EDIT')}
                @click=${(event) => this._openEdit(task, event)}
              >
                ${renderIcon(Pencil, 15)}
              </button>
              <button
                class="row-action danger"
                type="button"
                title=${this.t('ACTION_DELETE')}
                aria-label=${this.t('ACTION_DELETE')}
                @click=${(event) => this._requestDelete(task, event)}
              >
                ${renderIcon(Trash2, 15)}
              </button>
            `}
        </div>
      </div>
    `;
  }

  _renderEmptyState() {
    const hasQuery = Boolean(this._query.trim());
    const isToday = this._selectedView === 'today';
    const iconNode = hasQuery ? Search : (isToday ? CheckCircle2 : ListTodo);
    const title = hasQuery
      ? this.t('EMPTY_SEARCH_TITLE')
      : (isToday
        ? this.t('EMPTY_TODAY_TITLE')
        : this.t('EMPTY_VIEW_TITLE'));
    const body = hasQuery
      ? this.t('EMPTY_SEARCH_BODY')
      : (isToday
        ? this.t('EMPTY_TODAY_BODY')
        : this.t('EMPTY_VIEW_BODY'));

    return html`
      <div class="task-board">
        <div class="center-state">
          ${renderIcon(iconNode, 28)}
          <h2>${title}</h2>
          <p>${body}</p>
          ${hasQuery
    ? html`
              <button
                class="btn-text empty-action"
                type="button"
                @click=${this._clearSearch}
              >
                ${this.t('SEARCH_CLEAR')}
              </button>
            `
    : html`
              <button
                class="btn-primary empty-action"
                type="button"
                @click=${this._toggleComposer}
              >
                ${renderIcon(Plus, 16)}
                <span>${this.t('ACTION_ADD')}</span>
              </button>
            `}
        </div>
      </div>
    `;
  }

  _renderErrorState() {
    return html`
      <div class="task-board">
        <div class="center-state">
          ${renderIcon(WifiOff, 28)}
          <h2>${this.t('WIDGET_ERROR_TITLE')}</h2>
          <p>${this._error}</p>
          <div class="empty-actions">
            <button
              class="btn-primary empty-action"
              type="button"
              @click=${this._refreshAll}
            >
              ${renderIcon(RefreshCw, 16)}
              <span>${this.t('COMMON_RETRY')}</span>
            </button>
            <button
              class="btn-text empty-action"
              type="button"
              @click=${this._openSettings}
            >
              ${this.t('COMMON_SETTINGS')}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  _renderContent(tasks) {
    if (this._loading && (this._projects || []).length === 0) {
      return html`
        <div class="task-board">
          <div class="center-state">
            ${renderIcon(LoaderCircle, 26, 'spin')}
            <h2>${this.t('LOADING_TITLE')}</h2>
            <p>${this.t('LOADING_SUBTITLE')}</p>
          </div>
        </div>
      `;
    }

    if (this._error && (this._projects || []).length === 0) {
      return this._renderErrorState();
    }

    if (!tasks.length) {
      return this._renderEmptyState();
    }

    return this._renderTaskGroups(tasks);
  }

  _renderEditDrawer() {
    if (!this._editingTask || !this._editForm) return '';

    const priorities = PRIORITIES;
    return html`
      <div class="overlay drawer-overlay" @click=${this._handleDrawerBackdrop}>
        <aside
          class="drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-task-heading"
        >
          <div class="dialog-header">
            <div>
              <h2 id="edit-task-heading" class="dialog-title">
                ${this.t('EDIT_TITLE')}
              </h2>
              <p class="dialog-subtitle">${this.t('EDIT_SUBTITLE')}</p>
            </div>
            <button
              class="btn-icon"
              type="button"
              title=${this.t('COMMON_CLOSE')}
              aria-label=${this.t('COMMON_CLOSE')}
              @click=${this._closeEdit}
            >
              ${renderIcon(X, 17)}
            </button>
          </div>

          <form class="drawer-form" @submit=${this._saveEdit}>
            <div class="drawer-body">
              <div class="form-field">
                <label for="edit-task-title">${this.t('COMPOSER_PLACEHOLDER')}</label>
                <input
                  id="edit-task-title"
                  class="input"
                  type="text"
                  maxlength="300"
                  autocomplete="off"
                  .value=${this._editForm.title}
                  @input=${(event) => {
    this._editForm.title = event.target.value;
  }}
                >
              </div>

              <div class="form-field">
                <label for="edit-task-content">
                  ${this.t('COMPOSER_CONTENT_PLACEHOLDER')}
                </label>
                <textarea
                  id="edit-task-content"
                  class="input"
                  rows="5"
                  .value=${this._editForm.content}
                  @input=${(event) => {
    this._editForm.content = event.target.value;
  }}
                ></textarea>
              </div>

              <div class="form-field">
                <label for="edit-task-start">${this.t('EDIT_START')}</label>
                <input
                  id="edit-task-start"
                  class="input"
                  type=${this._editForm.allDay ? 'date' : 'datetime-local'}
                  .value=${this._editForm.start}
                  @input=${(event) => {
    this._updateEditForm('start', event.target.value);
  }}
                >
              </div>

              <div class="form-field">
                <label for="edit-task-due">${this.t('EDIT_DUE')}</label>
                <input
                  id="edit-task-due"
                  class="input"
                  type=${this._editForm.allDay ? 'date' : 'datetime-local'}
                  .value=${this._editForm.due}
                  @input=${(event) => {
    this._updateEditForm('due', event.target.value);
  }}
                >
              </div>

              <label class="check-pill">
                <input
                  type="checkbox"
                  .checked=${this._editForm.allDay}
                  @change=${(event) => {
    this._setEditAllDay(event.target.checked);
  }}
                >
                <span>${this.t('COMPOSER_ALL_DAY')}</span>
              </label>

              <div class="form-field">
                <label for="edit-task-priority">${this.t('COMPOSER_PRIORITY')}</label>
                <select
                  id="edit-task-priority"
                  class="input"
                  .value=${String(this._editForm.priority)}
                  @change=${(event) => {
    this._updateEditForm('priority', Number(event.target.value));
  }}
                >
                  ${priorities.map((priority) => html`
                    <option
                      value=${priority}
                      ?selected=${Number(this._editForm.priority) === priority}
                    >
                      ${this._priorityLabel(priority)}
                    </option>
                  `)}
                </select>
              </div>
            </div>

            <div class="drawer-actions">
              <button
                class="btn-text"
                type="button"
                ?disabled=${this._savingEdit}
                @click=${this._closeEdit}
              >
                ${this.t('COMMON_CANCEL')}
              </button>
              <button
                class="btn-primary"
                type="submit"
                ?disabled=${this._savingEdit}
              >
                ${this._savingEdit
    ? renderIcon(LoaderCircle, 16, 'spin')
    : renderIcon(Check, 16)}
                <span>${this._savingEdit
    ? this.t('EDIT_SAVING')
    : this.t('EDIT_SAVE')}</span>
              </button>
            </div>
          </form>
        </aside>
      </div>
    `;
  }

  _renderSettingsDialog() {
    if (!this._settingsOpen) return '';

    const language = this.spCtx?.language || 'zh-CN';
    const lastSyncText = this._lastSyncedAt
      ? new Intl.DateTimeFormat(language, {
        hour: '2-digit',
        minute: '2-digit',
        month: 'short',
        day: 'numeric',
      }).format(this._lastSyncedAt)
      : '';

    return html`
      <div class="overlay" @click=${this._handleDialogBackdrop}>
        <section
          class="dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-heading"
        >
          <div class="dialog-header">
            <div>
              <h2 id="settings-heading" class="dialog-title">
                ${this.t('SETTINGS_TITLE')}
              </h2>
              <p class="dialog-subtitle">${this.t('SETTINGS_SUBTITLE')}</p>
            </div>
            <button
              class="btn-icon"
              type="button"
              title=${this.t('COMMON_CLOSE')}
              aria-label=${this.t('COMMON_CLOSE')}
              @click=${this._closeSettings}
            >
              ${renderIcon(X, 17)}
            </button>
          </div>

          ${this._error
    ? html`
              <div class="banner error dialog-error" role="alert">
                ${renderIcon(WifiOff, 16)}
                <span>${this._error}</span>
              </div>
            `
    : ''}

          <form class="auth-form" @submit=${this._saveTokenFromForm}>
            <label class="field-label" for="settings-token-input">
              ${this.t('SETTINGS_TOKEN_LABEL')}
            </label>
            <div class="token-input-wrap">
              <input
                id="settings-token-input"
                class="token-input"
                type=${this._tokenVisible ? 'text' : 'password'}
                autocomplete="off"
                spellcheck="false"
                placeholder=${this.t('SETTINGS_TOKEN_PLACEHOLDER')}
                .value=${this._tokenDraft}
                @input=${(event) => {
    this._tokenDraft = event.target.value;
  }}
              >
              <button
                class="token-toggle"
                type="button"
                title=${this._tokenVisible
    ? this.t('AUTH_HIDE_TOKEN')
    : this.t('AUTH_SHOW_TOKEN')}
                aria-label=${this._tokenVisible
    ? this.t('AUTH_HIDE_TOKEN')
    : this.t('AUTH_SHOW_TOKEN')}
                @click=${() => {
    this._tokenVisible = !this._tokenVisible;
  }}
              >
                ${renderIcon(this._tokenVisible ? EyeOff : Eye, 17)}
              </button>
            </div>
            <p class="auth-hint">${this.t('SETTINGS_TOKEN_HINT')}</p>

            <button
              class="btn-primary auth-submit"
              type="submit"
              ?disabled=${this._savingToken}
            >
              ${this._savingToken
    ? renderIcon(LoaderCircle, 16, 'spin')
    : renderIcon(Check, 16)}
              <span>${this._savingToken
    ? this.t('SETTINGS_SAVING')
    : this.t('SETTINGS_SAVE')}</span>
            </button>
          </form>

          <div class="sync-line">
            ${lastSyncText
    ? this.t('SETTINGS_LAST_SYNC', { time: lastSyncText })
    : this.t('SETTINGS_NEVER_SYNCED')}
          </div>

          <div class="dialog-actions">
            <button
              class="btn-text danger-text"
              type="button"
              ?disabled=${this._savingToken}
              @click=${this._disconnect}
            >
              ${this.t('SETTINGS_DISCONNECT')}
            </button>
            <button
              class="btn-text"
              type="button"
              ?disabled=${this._savingToken}
              @click=${this._closeSettings}
            >
              ${this.t('COMMON_CLOSE')}
            </button>
          </div>
        </section>
      </div>
    `;
  }

  _renderNotice() {
    if (!this._notice) return '';
    return html`
      <div
        class="notice ${this._noticeTone === 'error' ? 'error' : ''}"
        role="status"
        aria-live="polite"
      >
        ${this._notice}
      </div>
    `;
  }

  render() {
    const darkClass = this.spCtx?.darkMode ? 'is-dark' : '';

    if (this._booting) {
      return html`
        <div class="app is-auth ${darkClass}">
          ${this._renderLoadingScreen()}
        </div>
      `;
    }

    if (!this._hasToken) {
      if (this._tokenReadFailed) {
        return html`
          <div class="app is-auth ${darkClass}">
            ${this._renderAuthLoadError()}
            ${this._renderNotice()}
          </div>
        `;
      }
      return html`
        <div class="app is-auth ${darkClass}">
          ${this._renderAuth()}
          ${this._renderNotice()}
        </div>
      `;
    }

    const tasks = this._visibleTasks();
    return html`
      <div class="app ${darkClass}">
        ${this._renderSidebar()}

        <main class="main">
          ${this._renderTopbar(tasks)}
          ${this._renderAlerts()}
          ${this._composerOpen ? this._renderComposer() : ''}
          <div class="content">
            ${this._renderContent(tasks)}
          </div>
        </main>

        ${this._renderEditDrawer()}
        ${this._renderSettingsDialog()}
        ${this._renderNotice()}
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
    input,
    select,
    textarea {
      font: inherit;
    }

    button {
      -webkit-tap-highlight-color: transparent;
    }

    button:focus-visible,
    input:focus-visible,
    select:focus-visible,
    textarea:focus-visible,
    a:focus-visible {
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

    .app {
      --bg: #f4f6f4;
      --surface: #ffffff;
      --surface-soft: #edf2ef;
      --line: #dce5df;
      --text: #1e2a26;
      --muted: #66766f;
      --accent: #0f766e;
      --accent-strong: #0a5d57;
      --accent-soft: #dff0ed;
      --sidebar: #15332d;
      --sidebar-muted: #a8c0b7;
      --sidebar-text: #f4fbf8;
      --sidebar-active: rgba(255, 255, 255, 0.1);
      --danger: #b42318;
      --danger-soft: #fbe9e7;
      --warning: #9a5a0b;
      --warning-soft: #fff1db;
      --shadow: 0 18px 50px rgba(12, 35, 29, 0.18);
      position: relative;
      display: grid;
      grid-template-columns: 252px minmax(0, 1fr);
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: var(--bg);
      color: var(--text);
    }

    .app.is-auth {
      display: block;
      overflow: auto;
    }

    .app.is-dark {
      --bg: #101613;
      --surface: #17211d;
      --surface-soft: #1d2a25;
      --line: #2c3d36;
      --text: #edf4f0;
      --muted: #99aca4;
      --accent: #5cc9bd;
      --accent-strong: #7bd9d0;
      --accent-soft: #173b35;
      --sidebar: #0b1411;
      --sidebar-muted: #89a69b;
      --sidebar-text: #eff8f4;
      --sidebar-active: rgba(255, 255, 255, 0.075);
      --danger: #ff8d82;
      --danger-soft: #3b201d;
      --warning: #f1b35b;
      --warning-soft: #3b2a16;
      --shadow: 0 18px 50px rgba(0, 0, 0, 0.45);
    }

    .loading-screen {
      min-height: 100%;
      display: grid;
      place-items: center;
      padding: 28px;
    }

    .center-state {
      min-height: 300px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 36px 24px;
      text-align: center;
      color: var(--muted);
    }

    .center-state h2 {
      margin: 12px 0 5px;
      color: var(--text);
      font-size: 16px;
      font-weight: 650;
    }

    .center-state p {
      max-width: 390px;
      margin: 0;
      font-size: 13px;
      line-height: 1.6;
    }

    .empty-action {
      margin-top: 16px;
    }

    .empty-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      flex-wrap: wrap;
    }

    .sidebar {
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
      padding: 20px 14px 14px;
      background: var(--sidebar);
      color: var(--sidebar-text);
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 2px 7px 18px;
    }

    .brand-logo {
      width: 36px;
      height: 36px;
      flex: none;
      border-radius: 8px;
      object-fit: cover;
    }

    .brand-copy {
      min-width: 0;
    }

    .brand-name {
      overflow: hidden;
      color: var(--sidebar-text);
      font-size: 15px;
      font-weight: 680;
      line-height: 1.25;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .brand-status {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 4px;
      color: var(--sidebar-muted);
      font-size: 11px;
    }

    .status-dot {
      width: 7px;
      height: 7px;
      flex: none;
      border-radius: 50%;
      background: #63d3a3;
    }

    .nav-scroll {
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding-right: 2px;
    }

    .nav-list {
      display: grid;
      gap: 3px;
    }

    .nav-section-label {
      margin: 18px 10px 7px;
      color: var(--sidebar-muted);
      font-size: 11px;
      font-weight: 650;
      text-transform: uppercase;
    }

    .nav-item {
      display: flex;
      align-items: center;
      gap: 9px;
      width: 100%;
      min-height: 37px;
      padding: 7px 10px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--sidebar-text);
      text-align: left;
      cursor: pointer;
      transition: background-color 0.16s ease;
    }

    .nav-item:hover {
      background: var(--sidebar-active);
    }

    .nav-item.active {
      background: var(--sidebar-active);
      font-weight: 650;
    }

    .nav-label {
      min-width: 0;
      flex: 1;
      overflow: hidden;
      font-size: 13px;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .nav-count {
      flex: none;
      color: var(--sidebar-muted);
      font-size: 11px;
      font-variant-numeric: tabular-nums;
    }

    .project-dot {
      width: 8px;
      height: 8px;
      flex: none;
      border-radius: 50%;
    }

    .sidebar-footer {
      margin-top: 10px;
      padding-top: 11px;
      border-top: 1px solid rgba(255, 255, 255, 0.12);
    }

    .side-button {
      display: flex;
      align-items: center;
      gap: 9px;
      width: 100%;
      min-height: 37px;
      padding: 7px 10px;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--sidebar-text);
      font-size: 13px;
      text-align: left;
      cursor: pointer;
    }

    .side-button:hover {
      background: var(--sidebar-active);
    }

    .sidebar :focus-visible {
      outline-color: #91e2d7;
    }

    .main {
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background: var(--bg);
    }

    .topbar {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 18px;
      padding: 20px 26px 16px;
      border-bottom: 1px solid var(--line);
      background: var(--surface);
    }

    .title-block {
      min-width: 0;
      padding-top: 1px;
    }

    .title-line {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      min-width: 0;
    }

    .page-title {
      margin: 0;
      color: var(--text);
      font-size: 22px;
      font-weight: 690;
      line-height: 1.25;
    }

    .version-badge {
      display: inline-flex;
      align-items: center;
      height: 20px;
      padding: 0 6px;
      border: 1px solid var(--line);
      border-radius: 4px;
      background: var(--surface-soft);
      color: var(--muted);
      font-size: 10.5px;
      font-weight: 650;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .page-subtitle {
      margin-top: 5px;
      color: var(--muted);
      font-size: 12px;
    }

    .top-actions {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
      flex-wrap: wrap;
      min-width: 0;
    }

    .search-box {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 232px;
      height: 36px;
      padding: 0 7px 0 10px;
      border: 1px solid var(--line);
      border-radius: 6px;
      background: var(--surface);
      color: var(--muted);
    }

    .search-box:focus-within {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--accent-soft);
    }

    .search-input {
      width: 100%;
      min-width: 0;
      height: 100%;
      border: 0;
      outline: 0;
      background: transparent;
      color: var(--text);
      font-size: 13px;
    }

    .search-input::placeholder {
      color: var(--muted);
    }

    .search-clear {
      display: grid;
      place-items: center;
      width: 26px;
      height: 26px;
      flex: none;
      border: 0;
      border-radius: 4px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
    }

    .search-clear:hover {
      background: var(--surface-soft);
      color: var(--text);
    }

    .btn-primary,
    .btn-icon,
    .btn-text {
      border-radius: 6px;
      cursor: pointer;
      transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
    }

    .btn-primary {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      height: 36px;
      padding: 0 12px;
      border: 0;
      background: var(--accent);
      color: #ffffff;
      font-size: 13px;
      font-weight: 650;
      white-space: nowrap;
    }

    .btn-primary:hover:not(:disabled) {
      background: var(--accent-strong);
    }

    .app.is-dark .btn-primary {
      color: #07201c;
    }

    .btn-icon {
      display: grid;
      place-items: center;
      width: 36px;
      height: 36px;
      flex: none;
      padding: 0;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--muted);
    }

    .btn-icon:hover:not(:disabled) {
      background: var(--surface-soft);
      color: var(--text);
    }

    .btn-text {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 30px;
      padding: 0 9px;
      border: 1px solid var(--line);
      background: var(--surface);
      color: var(--text);
      font-size: 12px;
      white-space: nowrap;
    }

    .btn-text:hover:not(:disabled) {
      background: var(--surface-soft);
    }

    .btn-text.danger {
      border-color: var(--danger);
      background: var(--danger);
      color: #ffffff;
    }

    .app.is-dark .btn-text.danger {
      color: #2a0b08;
    }

    .btn-text.danger-text {
      color: var(--danger);
    }

    .btn-text.danger-text:hover:not(:disabled) {
      background: var(--danger-soft);
    }

    button:disabled {
      cursor: default;
      opacity: 0.55;
    }

    .banner {
      display: flex;
      align-items: center;
      gap: 9px;
      margin: 13px 26px 0;
      padding: 9px 11px;
      border: 1px solid transparent;
      border-radius: 6px;
      font-size: 12.5px;
      line-height: 1.4;
    }

    .banner > span {
      min-width: 0;
      flex: 1;
    }

    .banner.error {
      border-color: color-mix(in srgb, var(--danger) 28%, transparent);
      background: var(--danger-soft);
      color: var(--danger);
    }

    .banner.warning {
      border-color: color-mix(in srgb, var(--warning) 25%, transparent);
      background: var(--warning-soft);
      color: var(--warning);
    }

    .composer {
      display: grid;
      gap: 9px;
      padding: 14px 26px 16px;
      border-bottom: 1px solid var(--line);
      background: var(--surface-soft);
    }

    .composer-title-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .composer-title,
    .composer-note,
    .field,
    .input {
      border: 1px solid var(--line);
      border-radius: 6px;
      background: var(--surface);
      color: var(--text);
      outline: none;
    }

    .composer-title {
      flex: 1;
      min-width: 0;
      height: 40px;
      padding: 0 11px;
      font-size: 15px;
      font-weight: 600;
    }

    .composer-title:focus,
    .composer-note:focus,
    .field:focus,
    .input:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--accent-soft);
    }

    .composer-note {
      width: 100%;
      height: 36px;
      padding: 0 10px;
      font-size: 13px;
    }

    .composer-fields {
      display: grid;
      grid-template-columns: minmax(140px, 1fr) minmax(170px, 1.15fr) auto minmax(125px, 0.8fr);
      gap: 9px;
      align-items: end;
    }

    .composer-field {
      display: grid;
      gap: 4px;
      min-width: 0;
    }

    .composer-field-label,
    .field-label {
      color: var(--muted);
      font-size: 11px;
      font-weight: 650;
    }

    .field {
      width: 100%;
      min-width: 0;
      height: 36px;
      padding: 0 8px;
      font-size: 13px;
    }

    .composer-check {
      height: 36px;
      padding: 0 6px;
    }

    .check-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      color: var(--muted);
      font-size: 13px;
      white-space: nowrap;
    }

    .check-pill input {
      width: 15px;
      height: 15px;
      margin: 0;
      accent-color: var(--accent);
    }

    .content {
      flex: 1;
      min-height: 0;
      overflow: auto;
      padding: 18px 26px 28px;
    }

    .task-board {
      overflow: hidden;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--surface);
    }

    .task-group + .task-group {
      border-top: 1px solid var(--line);
    }

    .group-heading {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 12px 16px 8px;
      color: var(--muted);
      font-size: 11px;
      font-weight: 680;
    }

    .group-heading::after {
      content: "";
      height: 1px;
      flex: 1;
      background: var(--line);
    }

    .group-count {
      font-variant-numeric: tabular-nums;
    }

    .task-row {
      display: grid;
      grid-template-columns: 30px minmax(0, 1fr) auto;
      gap: 10px;
      align-items: center;
      min-height: 62px;
      padding: 10px 14px 10px 16px;
      border-top: 1px solid var(--line);
    }

    .task-group .group-heading + .task-row {
      border-top: 0;
    }

    .task-row.is-busy {
      background: var(--surface-soft);
    }

    .task-check {
      display: grid;
      place-items: center;
      width: 26px;
      height: 26px;
      padding: 0;
      border: 1.5px solid color-mix(in srgb, var(--muted) 45%, transparent);
      border-radius: 50%;
      background: transparent;
      color: var(--accent);
      cursor: pointer;
    }

    .task-check .ui-icon {
      opacity: 0;
      transition: opacity 0.12s ease;
    }

    .task-check:hover:not(:disabled) {
      border-color: var(--accent);
      background: var(--accent-soft);
    }

    .task-check:hover:not(:disabled) .ui-icon,
    .task-row.is-busy .task-check .ui-icon {
      opacity: 1;
    }

    .task-main {
      min-width: 0;
    }

    .task-title {
      display: block;
      max-width: 100%;
      padding: 0;
      overflow: hidden;
      border: 0;
      background: transparent;
      color: var(--text);
      font-size: 14px;
      font-weight: 620;
      line-height: 1.4;
      text-align: left;
      text-overflow: ellipsis;
      white-space: nowrap;
      cursor: pointer;
    }

    .task-title:hover {
      color: var(--accent);
    }

    .task-title-static {
      cursor: default;
    }

    .task-title-static:hover {
      color: var(--text);
    }

    .task-meta {
      display: flex;
      align-items: center;
      gap: 5px 10px;
      flex-wrap: wrap;
      min-width: 0;
      margin-top: 5px;
      color: var(--muted);
      font-size: 11.5px;
    }

    .meta-item {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
      white-space: nowrap;
    }

    .meta-project-name {
      max-width: 130px;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .meta-item.due.overdue {
      color: var(--danger);
      font-weight: 650;
    }

    .meta-item.priority.p1 {
      color: #3b82f6;
    }

    .meta-item.priority.p3 {
      color: #d97706;
    }

    .meta-item.priority.p5 {
      color: #c92a2a;
    }

    .task-actions {
      display: flex;
      align-items: center;
      gap: 3px;
    }

    .row-action {
      display: grid;
      place-items: center;
      width: 30px;
      height: 30px;
      padding: 0;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--muted);
      opacity: 0.64;
      cursor: pointer;
    }

    .task-row:hover .row-action,
    .row-action:focus-visible {
      opacity: 1;
    }

    .row-action:hover {
      background: var(--surface-soft);
      color: var(--text);
    }

    .row-action.danger:hover {
      background: var(--danger-soft);
      color: var(--danger);
    }

    .confirm-box {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 6px;
      flex-wrap: wrap;
    }

    .confirm-text {
      color: var(--danger);
      font-size: 12px;
      white-space: nowrap;
    }

    .readonly-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      color: var(--muted);
      font-size: 11px;
      white-space: nowrap;
    }

    .auth-wrap {
      min-height: 100%;
      display: grid;
      place-items: center;
      padding: 28px;
    }

    .auth-panel {
      width: min(560px, 100%);
      padding: 30px;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--surface);
    }

    .auth-brand {
      display: flex;
      align-items: center;
      gap: 11px;
      margin-bottom: 22px;
    }

    .auth-brand img {
      width: 44px;
      height: 44px;
      border-radius: 8px;
      object-fit: cover;
    }

    .auth-brand .brand-name {
      color: var(--text);
      font-size: 16px;
    }

    .brand-caption {
      margin-top: 2px;
      color: var(--muted);
      font-size: 11px;
    }

    .auth-title {
      margin: 0 0 8px;
      color: var(--text);
      font-size: 24px;
      font-weight: 700;
      line-height: 1.3;
    }

    .auth-subtitle {
      margin: 0 0 18px;
      color: var(--muted);
      font-size: 14px;
      line-height: 1.65;
    }

    .auth-steps {
      display: grid;
      gap: 9px;
      margin: 0 0 17px;
      padding: 0;
      list-style: none;
    }

    .auth-steps li {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      color: var(--text);
      font-size: 13px;
      line-height: 1.5;
    }

    .step-number {
      display: grid;
      place-items: center;
      width: 22px;
      height: 22px;
      flex: none;
      border-radius: 50%;
      background: var(--accent-soft);
      color: var(--accent);
      font-size: 11px;
      font-weight: 700;
    }

    .auth-link {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 16px;
      color: var(--accent);
      font-size: 13px;
      font-weight: 650;
      text-decoration: none;
    }

    .auth-link:hover {
      color: var(--accent-strong);
    }

    .auth-error {
      margin: 0 0 14px;
    }

    .auth-form {
      display: grid;
      gap: 7px;
    }

    .token-input-wrap {
      display: flex;
      align-items: center;
      height: 40px;
      padding-left: 11px;
      border: 1px solid var(--line);
      border-radius: 6px;
      background: var(--surface);
    }

    .token-input-wrap:focus-within {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--accent-soft);
    }

    .token-input {
      flex: 1;
      min-width: 0;
      height: 100%;
      padding: 0;
      border: 0;
      outline: 0;
      background: transparent;
      color: var(--text);
      font-size: 13px;
    }

    .token-toggle {
      display: grid;
      place-items: center;
      width: 36px;
      height: 38px;
      flex: none;
      padding: 0;
      border: 0;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
    }

    .token-toggle:hover {
      color: var(--text);
    }

    .auth-hint {
      margin: 0;
      color: var(--muted);
      font-size: 11.5px;
      line-height: 1.5;
    }

    .auth-submit {
      width: 100%;
      height: 40px;
      margin-top: 5px;
    }

    .overlay {
      position: absolute;
      inset: 0;
      z-index: 30;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: rgba(9, 20, 16, 0.5);
    }

    .dialog {
      width: min(470px, 100%);
      max-height: 100%;
      overflow: auto;
      padding: 22px;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--surface);
      box-shadow: var(--shadow);
    }

    .dialog-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 14px;
    }

    .dialog-title {
      margin: 0;
      color: var(--text);
      font-size: 18px;
      font-weight: 690;
      line-height: 1.3;
    }

    .dialog-subtitle {
      margin: 6px 0 18px;
      color: var(--muted);
      font-size: 13px;
      line-height: 1.55;
    }

    .dialog-error {
      margin: 0 0 14px;
    }

    .sync-line {
      margin-top: 12px;
      color: var(--muted);
      font-size: 11.5px;
    }

    .dialog-actions {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      margin-top: 17px;
      padding-top: 14px;
      border-top: 1px solid var(--line);
    }

    .drawer-overlay {
      justify-content: flex-end;
      padding: 0;
    }

    .drawer {
      display: flex;
      flex-direction: column;
      width: min(410px, 100%);
      height: 100%;
      padding: 22px;
      border-left: 1px solid var(--line);
      background: var(--surface);
      box-shadow: var(--shadow);
    }

    .drawer-form {
      display: flex;
      flex: 1;
      min-height: 0;
      flex-direction: column;
    }

    .drawer-body {
      display: grid;
      gap: 14px;
      flex: 1;
      min-height: 0;
      align-content: start;
      overflow: auto;
      padding: 2px 2px 16px;
    }

    .form-field {
      display: grid;
      gap: 6px;
    }

    .form-field label {
      color: var(--muted);
      font-size: 12px;
      font-weight: 650;
    }

    .input {
      width: 100%;
      min-width: 0;
      min-height: 38px;
      padding: 8px 10px;
      font-size: 13px;
      line-height: 1.45;
    }

    textarea.input {
      min-height: 96px;
      resize: vertical;
    }

    .drawer-actions {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
      padding-top: 14px;
      border-top: 1px solid var(--line);
    }

    .notice {
      position: absolute;
      left: 50%;
      bottom: 22px;
      z-index: 50;
      max-width: calc(100% - 40px);
      padding: 10px 14px;
      border-radius: 6px;
      background: #1c302a;
      color: #ffffff;
      box-shadow: 0 12px 34px rgba(0, 0, 0, 0.24);
      font-size: 13px;
      line-height: 1.4;
      transform: translateX(-50%);
    }

    .notice.error {
      background: var(--danger);
      color: #ffffff;
    }

    @media (hover: none) {
      .row-action {
        opacity: 1;
      }
    }

    @media (max-width: 820px) {
      .app {
        grid-template-columns: 1fr;
        grid-template-rows: auto minmax(0, 1fr);
      }

      .sidebar {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        align-items: center;
        gap: 10px;
        padding: 10px 12px;
      }

      .brand {
        padding: 0;
      }

      .brand-copy {
        display: none;
      }

      .brand-logo {
        width: 32px;
        height: 32px;
      }

      .nav-scroll {
        display: flex;
        align-items: center;
        gap: 5px;
        overflow-x: auto;
        overflow-y: hidden;
        padding: 0;
      }

      .nav-list {
        display: flex;
        gap: 4px;
      }

      .nav-section-label {
        margin: 0 4px 0 8px;
        white-space: nowrap;
      }

      .nav-item {
        flex: none;
        width: auto;
        min-height: 34px;
        padding: 6px 9px;
      }

      .nav-label {
        max-width: 120px;
      }

      .nav-count {
        margin-left: 2px;
      }

      .sidebar-footer {
        margin: 0;
        padding: 0;
        border: 0;
      }

      .side-button {
        width: 34px;
        min-height: 34px;
        padding: 7px;
      }

      .side-button span {
        display: none;
      }
    }

    @media (max-width: 680px) {
      .topbar {
        align-items: stretch;
        flex-direction: column;
        gap: 12px;
        padding: 15px 16px 13px;
      }

      .top-actions {
        justify-content: flex-start;
      }

      .search-box {
        width: 100%;
        flex: 1 1 220px;
      }

      .content {
        padding: 14px 16px 24px;
      }

      .composer {
        padding: 13px 16px 15px;
      }

      .composer-fields {
        grid-template-columns: 1fr 1fr;
      }

      .composer-check {
        align-self: end;
      }

      .banner {
        margin-right: 16px;
        margin-left: 16px;
      }

      .task-row {
        grid-template-columns: 28px minmax(0, 1fr);
      }

      .task-actions {
        grid-column: 2;
        justify-content: flex-start;
      }

      .confirm-box {
        justify-content: flex-start;
      }
    }

    @media (max-width: 440px) {
      .composer-title-row {
        flex-wrap: wrap;
      }

      .composer-title {
        flex-basis: 100%;
      }

      .composer-title-row .btn-primary {
        flex: 1;
      }

      .composer-fields {
        grid-template-columns: 1fr;
      }

      .auth-wrap {
        padding: 14px;
      }

      .auth-panel {
        padding: 22px 18px;
      }

      .overlay {
        padding: 14px;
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
