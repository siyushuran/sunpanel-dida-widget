const pad2 = (value) => String(value).padStart(2, '0');

export const PRIORITY_VALUES = [0, 1, 3, 5];

export function toDidaDate(value, { allDay = false } = {}) {
  if (!value) return null;

  const [datePart, rawTime = '00:00:00'] = String(value).split('T');
  const datePieces = datePart.split('-').map(Number);
  const timePieces = rawTime.split(':').map(Number);
  const [year, month, day] = datePieces;
  const [hour = 0, minute = 0, second = 0] = timePieces;

  if (![year, month, day].every(Number.isFinite)) return null;

  const safeHour = allDay ? 0 : hour;
  const safeMinute = allDay ? 0 : minute;
  const safeSecond = allDay ? 0 : second;
  const date = new Date(
    year,
    month - 1,
    day,
    safeHour,
    safeMinute,
    safeSecond,
    0,
  );
  if (Number.isNaN(date.getTime())) return null;

  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absoluteOffset = Math.abs(offsetMinutes);
  const offset = `${sign}${pad2(Math.floor(absoluteOffset / 60))}${pad2(absoluteOffset % 60)}`;

  return `${year}-${pad2(month)}-${pad2(day)}T${pad2(safeHour)}:${pad2(safeMinute)}:${pad2(safeSecond)}${offset}`;
}

export function parseDidaDate(value) {
  if (!value) return null;
  const normalized = String(value)
    .trim()
    .replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function getTaskDueRaw(task) {
  return task?.dueDate || task?.startDate || '';
}

export function getTaskStartRaw(task) {
  return task?.startDate || '';
}

export function getLocalDateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function buildUndoneRange(now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
  return {
    startDate: toDidaDate(`${getLocalDateKey(start)}T00:00:00`),
    endDate: toDidaDate(`${getLocalDateKey(end)}T23:59:59`),
  };
}

function getDateKeyInTimeZone(date, timeZone) {
  if (!timeZone) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const values = Object.fromEntries(
      parts
        .filter((part) => part.type !== 'literal')
        .map((part) => [part.type, part.value]),
    );
    if (!values.year || !values.month || !values.day) return '';
    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    return '';
  }
}

function rawToDayKey(raw, allDay, timeZone = '') {
  if (!raw) return '';

  if (allDay) {
    const parsed = parseDidaDate(raw);
    if (parsed) {
      const zoned = getDateKeyInTimeZone(parsed, timeZone);
      if (zoned) return zoned;
    }
    const match = String(raw).match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : '';
  }

  const date = parseDidaDate(raw);
  return date ? getLocalDateKey(date) : '';
}

export function getTaskStartDateKey(task) {
  const raw = task?.startDate || '';
  if (!raw) return '';
  return rawToDayKey(raw, Boolean(task?.isAllDay), task?.timeZone);
}

export function getTaskStartDayKey(task) {
  return getTaskStartDateKey(task) || getTaskDayKey(task);
}

export function getTaskDayKey(task) {
  const raw = getTaskDueRaw(task);
  return rawToDayKey(raw, Boolean(task?.isAllDay), task?.timeZone);
}

export function isTaskSpan(task) {
  const startRaw = task?.startDate || '';
  const dueRaw = task?.dueDate || '';
  if (!startRaw || !dueRaw) return false;

  const start = parseDidaDate(startRaw);
  const due = parseDidaDate(dueRaw);
  if (start && due) return start.getTime() !== due.getTime();
  return String(startRaw) !== String(dueRaw);
}

export function getTaskBucket(task, now = new Date()) {
  const endKey = getTaskDayKey(task);
  if (!endKey) return 'none';

  const todayKey = getLocalDateKey(now);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const tomorrowKey = getLocalDateKey(tomorrow);
  const startKey = getTaskStartDayKey(task) || endKey;

  if (startKey < endKey) {
    if (endKey < todayKey) return 'overdue';
    if (startKey <= todayKey && endKey >= todayKey) return 'today';
    if (startKey === tomorrowKey) return 'tomorrow';
    return 'upcoming';
  }

  if (endKey < todayKey) return 'overdue';
  if (endKey === todayKey) return 'today';
  if (endKey === tomorrowKey) return 'tomorrow';
  return 'upcoming';
}

export function isOpenTask(task) {
  return task.status === undefined || task.status === null || task.status === 0;
}

export function countOpenTasks(tasks = []) {
  return tasks.filter(isOpenTask).length;
}

export function canWriteProject(project) {
  if (!project) return true;
  if (project.id === 'inbox' || project.isInbox) return true;

  const permission = String(project.permission || '').trim().toLowerCase();
  return !permission || permission === 'write';
}

function taskSortTime(task) {
  const raw = getTaskDueRaw(task);
  if (!raw) return Number.POSITIVE_INFINITY;

  if (task.isAllDay) {
    const dayKey = getTaskDayKey(task);
    if (!dayKey) return Number.POSITIVE_INFINITY;
    const [year, month, day] = dayKey.split('-').map(Number);
    return new Date(year, month - 1, day).getTime();
  }

  const date = parseDidaDate(raw);
  return date ? date.getTime() : Number.POSITIVE_INFINITY;
}

const BUCKET_ORDER = {
  overdue: 0,
  today: 1,
  tomorrow: 2,
  upcoming: 3,
  none: 4,
};

export function sortTasks(tasks, now = new Date()) {
  return [...tasks].sort((left, right) => {
    const bucketDelta = BUCKET_ORDER[getTaskBucket(left, now)] - BUCKET_ORDER[getTaskBucket(right, now)];
    if (bucketDelta !== 0) return bucketDelta;

    const timeDelta = taskSortTime(left) - taskSortTime(right);
    if (Number.isFinite(timeDelta) && timeDelta !== 0) return timeDelta;

    const priorityDelta = Number(right.priority || 0) - Number(left.priority || 0);
    if (priorityDelta !== 0) return priorityDelta;

    const sortDelta = Number(right.sortOrder || 0) - Number(left.sortOrder || 0);
    if (sortDelta !== 0) return sortDelta;

    return String(left.title || '').localeCompare(String(right.title || ''));
  });
}

export function collectTasks({
  tasksByProject,
  projects,
  viewId,
  query = '',
  now = new Date(),
}) {
  const projectMap = new Map(
    projects.map((project) => [project.id, project]),
  );
  const normalizedQuery = String(query || '').trim().toLocaleLowerCase();
  const collected = [];

  for (const [projectId, tasks] of Object.entries(tasksByProject || {})) {
    const isAggregateView = viewId === 'today' || viewId === 'all';
    if (!isAggregateView && viewId !== projectId) continue;

    const project = projectMap.get(projectId) || {
      id: projectId,
      name: projectId,
    };

    for (const task of Array.isArray(tasks) ? tasks : []) {
      if (!isOpenTask(task)) continue;

      if (viewId === 'today') {
        const bucket = getTaskBucket(task, now);
        if (bucket !== 'today' && bucket !== 'overdue') continue;
      }

      const tags = Array.isArray(task.tags) ? task.tags : [];
      const searchable = [
        task.title,
        task.content,
        task.desc,
        tags.join(' '),
        project.name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase();

      if (normalizedQuery && !searchable.includes(normalizedQuery)) continue;

      collected.push({
        ...task,
        _projectId: projectId,
        _projectSourceId: project.sourceId || projectId,
        _projectName: project.name,
        _projectColor: project.color || '',
        _canWrite: canWriteProject(project),
      });
    }
  }

  return sortTasks(collected, now);
}

export function buildSchedulePayload(value, allDay = false, timeZone = '') {
  if (!value) return {};
  const formatted = toDidaDate(value, { allDay });
  if (!formatted) return {};

  const payload = {
    isAllDay: Boolean(allDay),
    startDate: formatted,
    dueDate: formatted,
  };
  if (timeZone) payload.timeZone = timeZone;
  return payload;
}

export function buildScheduleRangePayload(
  startValue,
  dueValue,
  allDay = false,
  timeZone = '',
) {
  const startText = String(startValue || '').trim();
  const dueText = String(dueValue || '').trim();

  if (!dueText) {
    if (startText) return null;
    return {
      isAllDay: false,
      startDate: null,
      dueDate: null,
    };
  }

  const due = toDidaDate(dueText, { allDay });
  if (!due) return null;

  const start = startText ? toDidaDate(startText, { allDay }) : due;
  if (!start) return null;

  const startDate = parseDidaDate(start);
  const dueDate = parseDidaDate(due);
  if (startDate && dueDate && startDate.getTime() > dueDate.getTime()) {
    return null;
  }

  const payload = {
    isAllDay: Boolean(allDay),
    startDate: start,
    dueDate: due,
  };
  if (timeZone) payload.timeZone = timeZone;
  return payload;
}

export function buildTaskUpdatePayload(task, patch = {}) {
  const merged = {
    ...task,
    ...patch,
    projectId: patch.projectId || task.projectId || task._projectId,
  };

  const payload = {
    id: task.id,
    projectId: merged.projectId,
    title: merged.title,
  };

  const optionalFields = [
    'content',
    'desc',
    'isAllDay',
    'startDate',
    'dueDate',
    'timeZone',
    'reminders',
    'tags',
    'repeatFlag',
    'priority',
    'sortOrder',
    'items',
    'columnId',
  ];

  for (const field of optionalFields) {
    if (Object.prototype.hasOwnProperty.call(merged, field)) {
      payload[field] = merged[field];
    }
  }

  return payload;
}

export function toDateTimeLocal(value, allDay = false) {
  if (!value) return '';
  if (allDay) {
    const match = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : '';
  }

  const date = parseDidaDate(value);
  if (!date) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function taskToEditableForm(task) {
  const allDay = Boolean(task?.isAllDay);
  return {
    title: task?.title || '',
    content: task?.content || '',
    start: allDay
      ? getTaskStartDateKey(task)
      : toDateTimeLocal(getTaskStartRaw(task), false),
    due: allDay
      ? getTaskDayKey(task)
      : toDateTimeLocal(getTaskDueRaw(task), false),
    allDay,
    priority: Number(task?.priority || 0),
  };
}

export function getTaskProjectId(task, fallback = 'inbox') {
  const projectId = task?.projectId || '';
  if (projectId && projectId !== 'inbox') return projectId;
  return task?._projectSourceId || projectId || task?._projectId || fallback;
}
