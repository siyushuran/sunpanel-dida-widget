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

export async function loadWorkspace(client, { remoteProjects = null } = {}) {
  const projectsFromApi = remoteProjects || await client.getProjects();
  const projects = [
    {
      id: 'inbox',
      name: 'Inbox',
      color: '#0f766e',
      isInbox: true,
    },
    ...projectsFromApi.filter((project) => project && project.id && project.id !== 'inbox'),
  ];

  const loaded = await mapWithConcurrency(projects, 4, async (project) => {
    try {
      const data = await client.getProjectData(project.id);
      return {
        projectId: project.id,
        tasks: data.tasks,
        error: null,
      };
    } catch (error) {
      return {
        projectId: project.id,
        tasks: [],
        error,
      };
    }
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
    if (item.error) {
      projectErrors.push({
        projectId: item.projectId,
        error: item.error,
      });
    }
  }

  return {
    projects,
    tasksByProject,
    projectErrors,
  };
}
