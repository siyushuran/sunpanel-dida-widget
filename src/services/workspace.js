import {
  buildUndoneRange,
  isOpenTask,
} from '../utils/tasks.js';

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }

  const runners = Array.from(
    { length: Math.min(limit, items.length) },
    () => run(),
  );
  await Promise.all(runners);
  return results;
}

export function isInboxProjectId(id) {
  return id === 'inbox' || /^inbox\d+$/i.test(String(id || ''));
}

export function isInboxProject(project) {
  if (!project || !project.id) return false;
  if (isInboxProjectId(project.id)) return true;
  return String(project.kind || '').toUpperCase() === 'INBOX';
}

export async function loadWorkspace(
  client,
  { remoteProjects = null, includeUndone = false } = {},
) {
  const projectsFromApi = remoteProjects || await client.getProjects();
  const inboxFromApi = projectsFromApi.find(isInboxProject);
  const projects = [
    {
      id: 'inbox',
      name: inboxFromApi?.name || 'Inbox',
      color: inboxFromApi?.color || '#0f766e',
      isInbox: true,
      sourceId: inboxFromApi?.id || 'inbox',
    },
    ...projectsFromApi.filter((project) => (
      project && project.id && !isInboxProject(project)
    )),
  ];

  const loaded = await mapWithConcurrency(projects, 4, async (project) => {
    const candidates = project.isInbox && project.sourceId !== 'inbox'
      ? ['inbox', project.sourceId]
      : [project.id];
    let data = null;
    let lastError = null;

    for (const candidate of candidates) {
      try {
        data = await client.getProjectData(candidate);
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (error?.status === 401 || error?.status === 403) break;
      }
    }

    if (data) {
      let sourceId = project.sourceId;
      const taskInboxId = Array.isArray(data.tasks)
        ? data.tasks.find((task) => /^inbox\d+$/i.test(task?.projectId || ''))?.projectId
        : '';
      if (project.isInbox) {
        sourceId = data.project?.id || taskInboxId || sourceId;
        project.sourceId = sourceId;
      }
      return {
        projectId: project.id,
        sourceId,
        tasks: data.tasks,
        error: null,
      };
    }

    return {
      projectId: project.id,
      sourceId: project.sourceId,
      tasks: [],
      error: lastError,
    };
  });

  const authError = loaded.find((item) => (
    item.error && (item.error.status === 401 || item.error.status === 403)
  ));
  if (authError) {
    throw authError.error;
  }

  const tasksByProject = {};
  const projectErrors = [];
  for (const item of loaded) {
    tasksByProject[item.projectId] = item.tasks;
    if (item.projectId === 'inbox' && item.sourceId) {
      const inboxProject = projects.find((project) => project.isInbox);
      if (inboxProject) inboxProject.sourceId = item.sourceId;
    }
    if (item.error) {
      projectErrors.push({
        projectId: item.projectId,
        error: item.error,
      });
    }
  }

  if (includeUndone && typeof client.getUndoneTasks === 'function') {
    let undone = [];
    try {
      undone = await client.getUndoneTasks(buildUndoneRange());
    } catch (error) {
      if (error?.status === 401 || error?.status === 403) throw error;
    }

    const existingIds = new Set(
      Object.values(tasksByProject)
        .flat()
        .map((task) => task?.id)
        .filter(Boolean),
    );

    for (const task of Array.isArray(undone) ? undone : []) {
      if (!task?.id || !isOpenTask(task) || existingIds.has(task.id)) continue;
      const rawProjectId = task.projectId || 'inbox';
      const key = isInboxProjectId(rawProjectId) ? 'inbox' : rawProjectId;
      if (!tasksByProject[key]) tasksByProject[key] = [];
      tasksByProject[key].push(task);
      existingIds.add(task.id);
    }
  }

  return {
    projects,
    tasksByProject,
    projectErrors,
  };
}
