/**
 * Write-path guarantees for updating a single task.
 *
 * Moving a task between projects is a normal edit: POST /tasks/{id} writes project_id and
 * recalculates the task's index and bucket. The MCP accepted projectId in its schema and then
 * dropped it, answering "Task updated successfully" with an empty affectedFields list.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { updateTask } from '../../../src/tools/tasks/crud';
import { getClientFromContext } from '../../../src/client';

jest.mock('../../../src/client');
jest.mock('../../../src/utils/auth-error-handler');
jest.mock('../../../src/utils/logger');

describe('task update write path', () => {
  const storedTask = {
    id: 1,
    title: 'Scratch A',
    description: 'DESC-A',
    done: false,
    priority: 3,
    project_id: 17,
  };

  const mockClient = {
    tasks: {
      getTask: jest.fn(),
      updateTask: jest.fn(),
      updateTaskLabels: jest.fn(),
      bulkAssignUsersToTask: jest.fn(),
      removeUserFromTask: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (getClientFromContext as jest.Mock).mockResolvedValue(mockClient);
    mockClient.tasks.getTask.mockResolvedValue(storedTask);
    mockClient.tasks.updateTask.mockResolvedValue({ ...storedTask, project_id: 18 });
  });

  it('sends project_id when asked to move a task, and keeps the rest of the task', async () => {
    await updateTask({ id: 1, projectId: 18 });

    expect(mockClient.tasks.updateTask).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        project_id: 18,
        title: 'Scratch A',
        description: 'DESC-A',
        priority: 3,
      }),
    );
  });

  it('reports the move as an affected field', async () => {
    const result = await updateTask({ id: 1, projectId: 18 });

    expect(result.content[0].text).toContain('projectId');
  });

  it('leaves project_id alone when the caller did not ask for a move', async () => {
    await updateTask({ id: 1, title: 'Renamed' });

    expect(mockClient.tasks.updateTask).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ project_id: 17, title: 'Renamed' }),
    );
  });
});
