import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DIDA_API_BASE,
  TickTickError,
  clearToken,
  createTicktickClient,
  readToken,
} from '../src/services/ticktick.js';
import { loadWorkspace } from '../src/services/workspace.js';
import {
  buildSchedulePayload,
  buildScheduleRangePayload,
  buildTaskUpdatePayload,
  canWriteProject,
  collectTasks,
  getTaskBucket,
  taskToEditableForm,
  toDidaDate,
  toDateTimeLocal,
} from '../src/utils/tasks.js';

test('client injects token through data node template replacement', async () => {
  const calls = [];
  const api = {
    network: {
      request: async (options) => {
        calls.push(options);
        return [{ id: 'p1', name: 'Work' }];
      },
    },
  };

  const client = createTicktickClient(api);
  const projects = await client.getProjects();

  assert.equal(projects[0].id, 'p1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].request.targetUrl, `${DIDA_API_BASE}/project`);
  assert.equal(calls[0].request.method, 'GET');
  assert.equal(calls[0].request.headers.Authorization, 'Bearer {{ticktickToken}}');
  assert.deepEqual(calls[0].templateReplacements, [
    {
      placeholder: '{{ticktickToken}}',
      fields: ['headers'],
      dataNodeKey: 'ticktick.token',
    },
  ]);
});

test('client unwraps network proxy envelopes and JSON response bodies', async () => {
  let call = 0;
  const api = {
    network: {
      request: async () => {
        call += 1;
        if (call === 1) {
          return {
            data: [{ id: 'wrapped-project', name: 'Wrapped' }],
            status: 200,
            statusText: 'OK',
            headers: {},
          };
        }
        return JSON.stringify({
          data: {
            project: { id: 'wrapped-project' },
            tasks: [{ id: 'wrapped-task', title: 'Wrapped task' }],
          },
          status: 200,
        });
      },
    },
  };

  const client = createTicktickClient(api);
  const projects = await client.getProjects();
  const data = await client.getProjectData('wrapped-project');

  assert.deepEqual(projects, [
    { id: 'wrapped-project', name: 'Wrapped' },
  ]);
  assert.equal(data.tasks[0].id, 'wrapped-task');
});

test('client builds JSON write requests and encodes ids', async () => {
  const calls = [];
  const api = {
    network: {
      request: async (options) => {
        calls.push(options);
        return {};
      },
    },
  };
  const client = createTicktickClient(api);

  await client.createTask({ title: 'Write tests', projectId: 'inbox' });
  await client.updateTask({ id: 'task/a', projectId: 'p 1', title: 'Edit' });
  await client.completeTask('p/1', 'task 1');
  await client.deleteTask('p1', 'task2');

  assert.equal(calls[0].request.method, 'POST');
  assert.equal(calls[0].request.targetUrl, `${DIDA_API_BASE}/task`);
  assert.equal(calls[0].request.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[0].request.body), {
    title: 'Write tests',
    projectId: 'inbox',
  });

  assert.equal(calls[1].request.targetUrl, `${DIDA_API_BASE}/task/task%2Fa`);
  assert.equal(calls[2].request.targetUrl, `${DIDA_API_BASE}/project/p%2F1/task/task%201/complete`);
  assert.equal(calls[3].request.method, 'DELETE');
  assert.equal(calls[3].request.body, undefined);
});

test('client exposes HTTP status and server message', async () => {
  const api = {
    network: {
      request: async () => {
        const error = new Error('request failed');
        error.type = 'targetUrl';
        error.response = {
          status: 401,
          data: { message: 'invalid token' },
        };
        throw error;
      },
    },
  };

  await assert.rejects(
    createTicktickClient(api).getProjects(),
    (error) => {
      assert.ok(error instanceof TickTickError);
      assert.equal(error.status, 401);
      assert.equal(error.type, 'targetUrl');
      assert.equal(error.message, 'invalid token');
      return true;
    },
  );
});

test('date helpers produce Dida365-compatible values', () => {
  assert.match(
    toDidaDate('2026-12-18', { allDay: true }),
    /^2026-12-18T00:00:00[+-]\d{4}$/,
  );
  assert.match(
    toDidaDate('2026-12-18T15:30', { allDay: true }),
    /^2026-12-18T00:00:00[+-]\d{4}$/,
  );
  assert.match(
    toDidaDate('2026-12-18T09:45'),
    /^2026-12-18T09:45:00[+-]\d{4}$/,
  );
  assert.deepEqual(
    buildSchedulePayload('2026-12-18T09:45', false, 'Asia/Shanghai'),
    {
      isAllDay: false,
      startDate: toDidaDate('2026-12-18T09:45'),
      dueDate: toDidaDate('2026-12-18T09:45'),
      timeZone: 'Asia/Shanghai',
    },
  );
});

test('token reads distinguish missing data from data-node failures', async () => {
  const missingApi = {
    dataNode: {
      user: {
        getByKey: async () => {
          throw new Error('data not found');
        },
      },
    },
  };
  const brokenApi = {
    dataNode: {
      user: {
        getByKey: async () => {
          throw new Error('data-node backend unavailable');
        },
      },
    },
  };

  assert.equal(await readToken(missingApi), '');
  await assert.rejects(
    readToken(brokenApi),
    (error) => (
      error instanceof TickTickError
      && /backend unavailable/.test(error.message)
    ),
  );
});

test('token clearing propagates failures and verifies deletion', async () => {
  let deleted = false;
  const okApi = {
    dataNode: {
      user: {
        delByKey: async () => {
          deleted = true;
        },
        getByKey: async () => undefined,
      },
    },
  };
  await clearToken(okApi);
  assert.equal(deleted, true);

  const failingApi = {
    dataNode: {
      user: {
        delByKey: async () => {
          throw new Error('delete failed');
        },
      },
    },
  };
  await assert.rejects(clearToken(failingApi), /delete failed/);

  const stuckApi = {
    dataNode: {
      user: {
        delByKey: async () => {},
        getByKey: async () => 'still-there',
      },
    },
  };
  await assert.rejects(clearToken(stuckApi), /仍然存在/);
});

test('schedule ranges preserve multi-day spans and reject invalid ranges', () => {
  const range = buildScheduleRangePayload(
    '2026-12-15T09:00',
    '2026-12-18T18:00',
    false,
    'Asia/Shanghai',
  );

  assert.notEqual(range.startDate, range.dueDate);
  assert.equal(range.timeZone, 'Asia/Shanghai');
  assert.equal(
    buildScheduleRangePayload('2026-12-18', '2026-12-17', true),
    null,
  );
  assert.equal(
    buildScheduleRangePayload('2026-12-18', '', false),
    null,
  );
  assert.deepEqual(
    buildScheduleRangePayload('', '', false),
    {
      isAllDay: false,
      startDate: null,
      dueDate: null,
    },
  );

  const editable = taskToEditableForm({
    title: 'Span',
    startDate: '2026-12-15T09:00:00+0800',
    dueDate: '2026-12-18T18:00:00+0800',
    isAllDay: false,
    priority: 0,
  });
  assert.ok(editable.start);
  assert.ok(editable.due);
  assert.notEqual(editable.start, editable.due);
});

test('task buckets and views use local calendar days', () => {
  const now = new Date(2026, 11, 17, 12, 0, 0);
  const task = (value) => ({
    id: value,
    title: value,
    isAllDay: true,
    dueDate: value,
    status: 0,
  });

  assert.equal(getTaskBucket(task('2026-12-16T00:00:00+0800'), now), 'overdue');
  assert.equal(getTaskBucket(task('2026-12-17T00:00:00+0800'), now), 'today');
  assert.equal(getTaskBucket(task('2026-12-18T00:00:00+0800'), now), 'tomorrow');
  assert.equal(getTaskBucket({ id: 'none', title: 'none' }, now), 'none');
  assert.equal(getTaskBucket({
    id: 'active-span',
    title: 'active span',
    isAllDay: true,
    startDate: '2026-12-16T00:00:00+0800',
    dueDate: '2026-12-19T00:00:00+0800',
    status: 0,
  }, now), 'today');
  assert.equal(getTaskBucket({
    id: 'past-span',
    title: 'past span',
    isAllDay: true,
    startDate: '2026-12-14T00:00:00+0800',
    dueDate: '2026-12-16T00:00:00+0800',
    status: 0,
  }, now), 'overdue');
  assert.equal(getTaskBucket({
    id: 'future-span',
    title: 'future span',
    isAllDay: true,
    startDate: '2026-12-18T00:00:00+0800',
    dueDate: '2026-12-20T00:00:00+0800',
    status: 0,
  }, now), 'tomorrow');
  assert.equal(getTaskBucket({
    id: 'all-day-timezone',
    title: 'All day in Shanghai',
    isAllDay: true,
    dueDate: '2026-12-16T16:00:00+0000',
    timeZone: 'Asia/Shanghai',
    status: 0,
  }, now), 'today');

  const allDayForm = taskToEditableForm({
    title: 'All day in Shanghai',
    isAllDay: true,
    startDate: '2026-12-16T16:00:00+0000',
    dueDate: '2026-12-16T16:00:00+0000',
    timeZone: 'Asia/Shanghai',
    priority: 0,
  });
  assert.equal(allDayForm.start, '2026-12-17');
  assert.equal(allDayForm.due, '2026-12-17');

  const tasksByProject = {
    inbox: [
      task('2026-12-18T00:00:00+0800'),
      task('2026-12-16T00:00:00+0800'),
    ],
    work: [
      {
        id: 'today-work',
        title: 'Review launch notes',
        isAllDay: true,
        dueDate: '2026-12-17T00:00:00+0800',
        status: 0,
        tags: ['urgent'],
      },
    ],
  };
  const projects = [
    { id: 'inbox', name: 'Inbox' },
    { id: 'work', name: 'Work' },
  ];

  const today = collectTasks({
    tasksByProject,
    projects,
    viewId: 'today',
    now,
  });
  assert.deepEqual(today.map((item) => item.id), [
    '2026-12-16T00:00:00+0800',
    'today-work',
  ]);

  const work = collectTasks({
    tasksByProject,
    projects,
    viewId: 'work',
    query: 'urgent',
    now,
  });
  assert.deepEqual(work.map((item) => item.id), ['today-work']);
  assert.equal(work[0]._projectName, 'Work');
});

test('project permissions map to task write capability', () => {
  assert.equal(canWriteProject({ id: 'inbox' }), true);
  assert.equal(canWriteProject({ id: 'work', permission: 'write' }), true);
  assert.equal(canWriteProject({ id: 'shared', permission: 'read' }), false);
  assert.equal(canWriteProject({ id: 'comments', permission: 'comment' }), false);
  assert.equal(canWriteProject({ id: 'legacy' }), true);

  const selected = collectTasks({
    tasksByProject: {
      inbox: [{ id: 'inbox-task', title: 'Inbox', status: 0 }],
      shared: [{ id: 'shared-task', title: 'Shared', status: 0 }],
    },
    projects: [
      { id: 'inbox', name: 'Inbox', isInbox: true },
      { id: 'shared', name: 'Shared', permission: 'read' },
    ],
    viewId: 'all',
  });
  const byId = Object.fromEntries(
    selected.map((task) => [task.id, task._canWrite]),
  );
  assert.equal(byId['inbox-task'], true);
  assert.equal(byId['shared-task'], false);
});

test('update payload keeps writable fields and supports clearing dates', () => {
  const task = {
    id: 't1',
    projectId: 'inbox',
    title: 'Old',
    content: 'Body',
    status: 0,
    etag: 'abc',
    completedTime: '2026-12-17T10:00:00+0800',
    reminders: ['TRIGGER:PT0S'],
    childIds: ['c1'],
  };

  const payload = buildTaskUpdatePayload(task, {
    title: 'New',
    content: '',
    isAllDay: false,
    startDate: null,
    dueDate: null,
  });

  assert.equal(payload.id, 't1');
  assert.equal(payload.projectId, 'inbox');
  assert.equal(payload.title, 'New');
  assert.equal(payload.content, '');
  assert.equal(payload.dueDate, null);
  assert.equal(payload.startDate, null);
  assert.ok(Array.isArray(payload.reminders));
  assert.equal('status' in payload, false);
  assert.equal('etag' in payload, false);
  assert.equal('completedTime' in payload, false);
  assert.equal('childIds' in payload, false);
});

test('local date input round-trips all-day dates', () => {
  assert.equal(
    toDateTimeLocal('2026-12-18T00:00:00.000+0800', true),
    '2026-12-18',
  );
  assert.match(
    toDateTimeLocal('2026-12-18T09:45:00.000+0800', false),
    /^2026-12-18T\d{2}:\d{2}$/,
  );
});

test('workspace keeps partial list failures but rejects auth failures', async () => {
  const client = {
    getProjects: async () => [
      { id: 'work', name: 'Work' },
    ],
    getProjectData: async (projectId) => {
      if (projectId === 'inbox') return { tasks: [{ id: 'inbox-task' }] };
      const error = new Error('server error');
      error.status = 500;
      throw error;
    },
  };

  const workspace = await loadWorkspace(client);
  assert.deepEqual(workspace.projects.map((project) => project.id), ['inbox', 'work']);
  assert.equal(workspace.tasksByProject.inbox.length, 1);
  assert.deepEqual(workspace.tasksByProject.work, []);
  assert.equal(workspace.projectErrors.length, 1);

  const authClient = {
    getProjects: async () => [{ id: 'work', name: 'Work' }],
    getProjectData: async (projectId) => {
      if (projectId === 'inbox') return { tasks: [] };
      const error = new Error('unauthorized');
      error.status = 401;
      throw error;
    },
  };

  await assert.rejects(loadWorkspace(authClient), /unauthorized/);
});

test('workspace normalizes real inbox ids and merges undone fallback tasks', async () => {
  const inboxCalls = [];
  const client = {
    getProjects: async () => [
      { id: 'inbox123', name: 'Inbox', kind: 'INBOX' },
      { id: 'work', name: 'Work', permission: 'write' },
    ],
    getProjectData: async (projectId) => {
      if (projectId === 'inbox') {
        inboxCalls.push(projectId);
        const error = new Error('shortcut unavailable');
        error.status = 404;
        throw error;
      }
      if (projectId === 'inbox123') {
        inboxCalls.push(projectId);
        return {
          project: { id: 'inbox123', kind: 'INBOX' },
          tasks: [{ id: 'inbox-existing', projectId: 'inbox123', status: 0 }],
        };
      }
      if (projectId === 'work') {
        return {
          project: { id: 'work' },
          tasks: [{ id: 'work-existing', projectId: 'work', status: 0 }],
        };
      }
      throw new Error(`unexpected project ${projectId}`);
    },
    getUndoneTasks: async ({ startDate, endDate }) => {
      assert.ok(startDate);
      assert.ok(endDate);
      return [
        { id: 'work-existing', projectId: 'work', status: 0 },
        { id: 'undone-work', projectId: 'work', status: 0 },
        { id: 'undone-inbox', projectId: 'inbox123', status: 0 },
      ];
    },
  };

  const workspace = await loadWorkspace(client, { includeUndone: true });

  assert.deepEqual(
    workspace.projects.map((project) => project.id),
    ['inbox', 'work'],
  );
  assert.equal(workspace.projects[0].sourceId, 'inbox123');
  assert.deepEqual(inboxCalls, ['inbox', 'inbox123']);
  assert.deepEqual(
    workspace.tasksByProject.inbox.map((task) => task.id),
    ['inbox-existing', 'undone-inbox'],
  );
  assert.deepEqual(
    workspace.tasksByProject.work.map((task) => task.id),
    ['work-existing', 'undone-work'],
  );
  assert.equal(workspace.projectErrors.length, 0);
});
