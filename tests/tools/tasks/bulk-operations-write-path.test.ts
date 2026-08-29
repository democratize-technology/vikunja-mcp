/**
 * Write-path guarantees for bulk task operations.
 *
 * Vikunja's POST /tasks/bulk takes {task_ids, fields, values}: only the columns
 * named in `fields` are written, and they are read from `values`. When `fields`
 * is empty the server writes every mutable column from `values`, so a payload
 * that omits it erases title, description, done, due_date, priority, hex_color
 * and percent_done on every task in the list.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { bulkUpdateTasks } from '../../../src/tools/tasks/bulk-operations';
import { getClientFromContext } from '../../../src/client';
import { isAuthenticationError } from '../../../src/utils/auth-error-handler';
import { withRetry } from '../../../src/utils/retry';

jest.mock('../../../src/client');
jest.mock('../../../src/utils/auth-error-handler');
jest.mock('../../../src/utils/retry');
jest.mock('../../../src/utils/logger');

describe('bulk update write path', () => {
  const mockClient = {
    tasks: {
      bulkUpdateTasks: jest.fn(),
      getTask: jest.fn(),
      updateTask: jest.fn(),
      bulkAssignUsersToTask: jest.fn(),
      removeUserFromTask: jest.fn(),
      updateTaskLabels: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (getClientFromContext as jest.Mock).mockResolvedValue(mockClient);
    (isAuthenticationError as jest.Mock).mockReturnValue(false);
    (withRetry as jest.Mock).mockImplementation((fn) => fn());
  });

  it('names the column to write so the server leaves every other column alone', async () => {
    mockClient.tasks.bulkUpdateTasks.mockResolvedValue([
      { id: 1, title: 'A', description: 'DESC-A', project_id: 18 },
      { id: 2, title: 'B', description: 'DESC-B', project_id: 18 },
    ]);
    mockClient.tasks.getTask.mockImplementation(async (id: number) => ({
      id,
      title: `T${id}`,
      description: `DESC-${id}`,
      project_id: 18,
    }));

    await bulkUpdateTasks({ taskIds: [1, 2], field: 'project_id', value: 18 });

    expect(mockClient.tasks.bulkUpdateTasks).toHaveBeenCalledWith({
      task_ids: [1, 2],
      fields: ['project_id'],
      values: { project_id: 18 },
    });
  });

  it('fails loudly when a task did not take the value, whatever the server answered', async () => {
    mockClient.tasks.bulkUpdateTasks.mockResolvedValue([
      { id: 1, title: 'A', project_id: 18 },
      { id: 2, title: 'B', project_id: 18 },
    ]);
    // Task 2 never moved, whatever the response said.
    mockClient.tasks.getTask.mockImplementation(async (id: number) => ({
      id,
      title: `T${id}`,
      project_id: id === 2 ? 17 : 18,
    }));

    await expect(
      bulkUpdateTasks({ taskIds: [1, 2], field: 'project_id', value: 18 }),
    ).rejects.toThrow(/2/);
  });

  it('reads every task back rather than trusting a response that already looks right', async () => {
    mockClient.tasks.bulkUpdateTasks.mockResolvedValue([
      { id: 1, title: 'A', project_id: 18, done: true },
      { id: 2, title: 'B', project_id: 18, done: true },
    ]);
    mockClient.tasks.getTask.mockImplementation(async (id: number) => ({
      id,
      title: `T${id}`,
      project_id: 18,
      done: true,
    }));

    const result = await bulkUpdateTasks({ taskIds: [1, 2], field: 'done', value: true });

    expect(mockClient.tasks.getTask).toHaveBeenCalledWith(1);
    expect(mockClient.tasks.getTask).toHaveBeenCalledWith(2);
    expect(result.content[0].text).toContain('Successfully updated 2 tasks');
  });
});

describe('bulk update for fields that are not task columns', () => {
  const mockClient = {
    tasks: {
      bulkUpdateTasks: jest.fn(),
      getTask: jest.fn(),
      updateTask: jest.fn(),
      bulkAssignUsersToTask: jest.fn(),
      removeUserFromTask: jest.fn(),
      updateTaskLabels: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (getClientFromContext as jest.Mock).mockResolvedValue(mockClient);
    (isAuthenticationError as jest.Mock).mockReturnValue(false);
    (withRetry as jest.Mock).mockImplementation((fn) => fn());
    mockClient.tasks.getTask.mockImplementation(async (id: number) => ({ id, title: `T${id}`, assignees: [] }));
    mockClient.tasks.updateTask.mockImplementation(async (id: number) => ({ id, title: `T${id}` }));
  });

  it('assigns each task its own assignees rather than repeating the first', async () => {
    await bulkUpdateTasks({ taskIds: [1, 2], field: 'assignees', value: [7, 8] });

    expect(mockClient.tasks.bulkUpdateTasks).not.toHaveBeenCalled();
    expect(mockClient.tasks.bulkAssignUsersToTask).toHaveBeenCalledWith(1, { user_ids: [7, 8] });
    expect(mockClient.tasks.bulkAssignUsersToTask).toHaveBeenCalledWith(2, { user_ids: [7, 8] });
  });

  it('sets labels on each task', async () => {
    await bulkUpdateTasks({ taskIds: [1, 2], field: 'labels', value: [3] });

    expect(mockClient.tasks.bulkUpdateTasks).not.toHaveBeenCalled();
    expect(mockClient.tasks.updateTaskLabels).toHaveBeenCalledWith(1, { label_ids: [3] });
    expect(mockClient.tasks.updateTaskLabels).toHaveBeenCalledWith(2, { label_ids: [3] });
  });
});
