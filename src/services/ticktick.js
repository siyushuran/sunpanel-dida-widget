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

function isMissingDataNodeError(error) {
  const status = Number(error?.response?.status) || 0;
  if (status === 404) return true;

  const code = String(
    error?.code
    || error?.response?.data?.code
    || '',
  ).toUpperCase();
  if (['NOT_FOUND', 'NO_DATA', 'DATA_NOT_FOUND', 'EMPTY'].includes(code)) {
    return true;
  }

  const message = String(
    error?.message
    || error?.response?.data?.message
    || '',
  ).toLowerCase();
  return /(not found|does not exist|no data|未找到|不存在|没有数据|无数据)/.test(message);
}

function normalizeDataNodeError(error, fallbackMessage) {
  if (error instanceof TickTickError) return error;
  return new TickTickError(
    error?.message || fallbackMessage,
    {
      status: Number(error?.response?.status) || 0,
      type: 'microApp',
      cause: error,
    },
  );
}

export async function readToken(api) {
  try {
    const token = await getUserDataNode(api).getByKey(TOKEN_NODE, TOKEN_KEY);
    if (token === undefined || token === null || token === '') return '';
    if (typeof token !== 'string') {
      throw new TickTickError('Token 数据格式无效', { type: 'microApp' });
    }
    return token.trim();
  } catch (error) {
    if (isMissingDataNodeError(error)) return '';
    throw normalizeDataNodeError(error, '读取 Token 失败');
  }
}

export async function saveToken(api, token) {
  const normalized = String(token || '').trim();
  if (!normalized) {
    throw new TickTickError('Token 不能为空');
  }
  try {
    await getUserDataNode(api).setByKey(TOKEN_NODE, TOKEN_KEY, normalized);
  } catch (error) {
    throw normalizeDataNodeError(error, '保存 Token 失败');
  }
}

export async function clearToken(api) {
  try {
    await getUserDataNode(api).delByKey(TOKEN_NODE, TOKEN_KEY);
  } catch (error) {
    if (!isMissingDataNodeError(error)) {
      throw normalizeDataNodeError(error, '清除 Token 失败');
    }
  }

  const remaining = await readToken(api);
  if (remaining) {
    throw new TickTickError('Token 清除后仍然存在', { type: 'microApp' });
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

function normalizeNetworkPayload(response) {
  let value = response;
  const envelopeKeys = new Set([
    'data',
    'status',
    'statusText',
    'headers',
    'config',
    'request',
    'code',
    'success',
    'message',
    'msg',
  ]);

  for (let depth = 0; depth < 3; depth += 1) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) break;
      try {
        value = JSON.parse(trimmed);
      } catch {
        break;
      }
    }

    if (
      value
      && typeof value === 'object'
      && !Array.isArray(value)
      && Object.prototype.hasOwnProperty.call(value, 'data')
      && Object.keys(value).every((key) => envelopeKeys.has(key))
    ) {
      value = value.data;
      continue;
    }
    break;
  }

  return value;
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
      const response = await api.network.request({
        request: requestConfig,
        templateReplacements: [
          {
            placeholder: TOKEN_PLACEHOLDER,
            fields: ['headers'],
            dataNodeKey: `${TOKEN_NODE}.${TOKEN_KEY}`,
          },
        ],
      });
      return normalizeNetworkPayload(response);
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

    async getUndoneTasks({ startDate, endDate, projectIds } = {}) {
      const body = {
        startDate,
        endDate,
      };
      if (Array.isArray(projectIds) && projectIds.length > 0) {
        body.projectIds = projectIds;
      }
      const response = await request('/task/undone', {
        method: 'POST',
        body,
      });
      return Array.isArray(response) ? response : [];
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
