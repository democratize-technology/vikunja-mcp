import { describe, expect, it, jest } from '@jest/globals';
import type { TaskService } from 'node-vikunja';
import { configureTaskServiceCompatibility } from '../../src/client/configureTaskServiceCompatibility';

describe('configureTaskServiceCompatibility', () => {
  it('uses the current all-tasks route while preserving query parameters', async () => {
    const request = jest.fn<() => Promise<unknown[]>>().mockResolvedValue([]);
    const tasks = {
      request,
      getAllTasks: jest.fn(),
    } as unknown as TaskService;

    configureTaskServiceCompatibility(tasks);
    await tasks.getAllTasks({ page: 2, per_page: 25 });

    expect(request).toHaveBeenCalledWith('/tasks', 'GET', undefined, {
      params: { page: 2, per_page: 25 },
    });
  });

  it('leaves incomplete test doubles untouched', () => {
    const getAllTasks = jest.fn();
    const tasks = { getAllTasks } as unknown as TaskService;

    configureTaskServiceCompatibility(tasks);

    expect(tasks.getAllTasks).toBe(getAllTasks);
    expect(() => configureTaskServiceCompatibility(undefined)).not.toThrow();
  });
});
