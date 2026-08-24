import type {
  GetTasksParams,
  HttpMethod,
  RequestOptions,
  RequestParams,
  Task,
  TaskService,
} from 'node-vikunja';

interface RequestableTaskService {
  request<T>(
    endpoint: string,
    method: HttpMethod,
    body?: unknown,
    options?: RequestOptions,
  ): Promise<T>;
}

/**
 * Keep node-vikunja 0.4.0 compatible with Vikunja's current all-tasks route.
 * The library still requests the removed `/tasks/all` endpoint.
 */
export function configureTaskServiceCompatibility(tasks: TaskService | undefined): void {
  if (!tasks) return;
  const requestable = tasks as unknown as RequestableTaskService;
  if (typeof requestable.request !== 'function') return;
  const request = requestable.request.bind(tasks);

  tasks.getAllTasks = (params?: GetTasksParams): Promise<Task[]> =>
    request<Task[]>('/tasks', 'GET', undefined, params ? { params: params as RequestParams } : undefined);
}
