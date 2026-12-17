export const DIDA_API_BASE = 'https://api.dida365.com/open/v1';
export const TOKEN_NODE = 'ticktick';
export const TOKEN_KEY = 'token';
export const TOKEN_PLACEHOLDER = '{{ticktickToken}}';

export class TickTickError extends Error {
  constructor(message, { status = 0, type = 'unknown', cause = null } = {}) {
    super(message);
    this.name = 'TickTickError';
    this.status = status;
    this.type = type;
    this.cause = cause;
  }
}

function getUserDataNode(api) {
  const node = api?.dataNode?.user;
  if (!node) {
    throw new TickTickError('Sun-Panel 数据节点 API 不可用', { type: 'microApp' });
  }
  return node;
}

export async function readToken(api) {
  try {
    const token = await getUserDataNode(api).getByKey(TOKEN_NODE, TOKEN_KEY);
    return typeof token === 'string' ? token.trim() : '';
  } catch {
    return '';
  }
}

export async function saveToken(api, token) {
  const normalized = String(token || '').trim();
  if (!normalized) {
    throw new TickTickError('Token 不能为空');
  }
  await getUserDataNode(api).setByKey(TOKEN_NODE, TOKEN_KEY, normalized);
}

export async function clearToken(api) {
  try {
    await getUserDataNode(api).delByKey(TOKEN_NODE, TOKEN_KEY);
  } catch {
    // 未配置 Token 时删除失败无需阻断断开流程。
  }
}

function extractErrorDetail(data) {
  if (typeof data === 'string') return data.trim();
  if (!data || typeof data !== 'object') return '';
  return String(
    data.error_description
    || data.message
    || data.error
    || data.detail
    || '',
  ).trim();
}

function normalizeRequestError(error) {
  if (error instanceof TickTickError) return error;

  const response = error?.response;
  const status = Number(response?.status) || 0;
  const detail = extractErrorDetail(response?.data);
  return new TickTickError(
    detail || error?.message || '滴答清单请求失败',
    {
      status,
      type: error?.type || 'unknown',
      cause: error,
    },
  );
}

export function createTicktickClient(api) {
  async function request(path, { method = 'GET', body } = {}) {
    const headers = {
      Authorization: `Bearer ${TOKEN_PLACEHOLDER}`,
    };
    const requestConfig = {
      targetUrl: `${DIDA_API_BASE}${path}`,
      method,
      headers,
    };

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      requestConfig.body = JSON.stringify(body);
    }

    try {
      return await api.network.request({
        request: requestConfig,
        templateReplacements: [
          {
            placeholder: TOKEN_PLACEHOLDER,
            fields: ['headers'],
            dataNodeKey: `${TOKEN_NODE}.${TOKEN_KEY}`,
          },
        ],
      });
    } catch (error) {
      throw normalizeRequestError(error);
    }
  }

  return {
    async getProjects() {
      const response = await request('/project');
      if (Array.isArray(response)) return response;
      return Array.isArray(response?.projects) ? response.projects : [];
    },

    async getProjectData(projectId) {
      const response = await request(`/project/${encodeURIComponent(projectId)}/data`);
      return {
        project: response?.project || null,
        tasks: Array.isArray(response?.tasks) ? response.tasks : [],
        columns: Array.isArray(response?.columns) ? response.columns : [],
      };
    },

    async createTask(task) {
      return request('/task', { method: 'POST', body: task });
    },

    async updateTask(task) {
      const taskId = task?.id;
      if (!taskId) {
        throw new TickTickError('更新任务缺少 taskId');
      }
      return request(`/task/${encodeURIComponent(taskId)}`, {
        method: 'POST',
        body: task,
      });
    },

    async completeTask(projectId, taskId) {
      return request(
        `/project/${encodeURIComponent(projectId)}/task/${encodeURIComponent(taskId)}/complete`,
        { method: 'POST' },
      );
    },

    async deleteTask(projectId, taskId) {
      return request(
        `/project/${encodeURIComponent(projectId)}/task/${encodeURIComponent(taskId)}`,
        { method: 'DELETE' },
      );
    },
  };
}
