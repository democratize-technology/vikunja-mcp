/**
 * Mentions in task comments.
 *
 * Vikunja notifies on a mention only when the comment carries the element its editor produces:
 *
 *   <mention-user data-id="jonisousa" data-label="Joni Sousa" data-mention-suggestion-char="@">
 *   </mention-user>
 *
 * Plain "@username" is prose to the notifier. Twenty comments naming a user were accepted and
 * reached nobody, which is why the caller no longer writes the markup by hand.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { handleComment } from '../../../src/tools/tasks/comments';
import { getClientFromContext } from '../../../src/client';

jest.mock('../../../src/client');
jest.mock('../../../src/utils/logger');

describe('comment mentions', () => {
  const mockClient = {
    tasks: {
      getTask: jest.fn(),
      createTaskComment: jest.fn(),
      getTaskComments: jest.fn(),
    },
    projects: {
      getProjectUsers: jest.fn(),
      getProject: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (getClientFromContext as jest.Mock).mockResolvedValue(mockClient);
    mockClient.tasks.getTask.mockResolvedValue({ id: 42, title: 'A task', project_id: 17 });
    mockClient.projects.getProjectUsers.mockResolvedValue([
      { id: 3, username: 'jonisousa', name: 'Joni Sousa' },
    ]);
    mockClient.projects.getProject.mockResolvedValue({ id: 17, parent_project_id: 0 });
    mockClient.tasks.createTaskComment.mockImplementation(async (_id: number, body: { comment: string }) => ({
      id: 1,
      comment: body.comment,
      author: { id: 2, username: 'jarvis' },
    }));
  });

  it('replaces the plain @name with the element Vikunja notifies on', async () => {
    await handleComment({ id: 42, comment: 'Ready for @jonisousa to review.', mentions: ['jonisousa'] });

    expect(mockClient.tasks.createTaskComment).toHaveBeenCalledWith(42, {
      task_id: 42,
      comment:
        'Ready for <mention-user data-id="jonisousa" data-label="Joni Sousa" data-mention-suggestion-char="@"></mention-user> to review.',
    });
  });

  it('refuses a username the project does not have', async () => {
    mockClient.projects.getProjectUsers.mockResolvedValue([]);

    await expect(
      handleComment({ id: 42, comment: 'Ping @nobody please.', mentions: ['nobody'] }),
    ).rejects.toThrow(/nobody/);

    expect(mockClient.tasks.createTaskComment).not.toHaveBeenCalled();
  });

  it('refuses a near miss rather than mentioning the wrong person', async () => {
    mockClient.projects.getProjectUsers.mockResolvedValue([
      { id: 3, username: 'jonisousa', name: 'Joni Sousa' },
    ]);
    mockClient.projects.getProject.mockResolvedValue({ id: 17, parent_project_id: 0 });

    await expect(
      handleComment({ id: 42, comment: 'Ping @joni please.', mentions: ['joni'] }),
    ).rejects.toThrow(/joni/);

    expect(mockClient.tasks.createTaskComment).not.toHaveBeenCalled();
  });

  it('refuses to mention someone the comment never names', async () => {
    await expect(
      handleComment({ id: 42, comment: 'No name in here.', mentions: ['jonisousa'] }),
    ).rejects.toThrow(/@jonisousa/);

    expect(mockClient.tasks.createTaskComment).not.toHaveBeenCalled();
  });

  it('resolves a user shared on a parent project, because access is inherited', async () => {
    // Vikunja shares cascade to child projects, but /projects/{id}/users lists only the shares
    // made on that project. Refusing a mention because the child does not repeat the parent's
    // share would reject every valid mention on a nested board.
    mockClient.projects.getProject.mockImplementation(async (id: number) =>
      id === 17 ? { id: 17, parent_project_id: 13 } : { id: 13, parent_project_id: 0 },
    );
    mockClient.projects.getProjectUsers.mockImplementation(async (id: number) =>
      id === 13 ? [{ id: 3, username: 'jonisousa', name: 'Joni Sousa' }] : [],
    );

    await handleComment({ id: 42, comment: 'Ready for @jonisousa.', mentions: ['jonisousa'] });

    expect(mockClient.tasks.createTaskComment).toHaveBeenCalledWith(42, {
      task_id: 42,
      comment:
        'Ready for <mention-user data-id="jonisousa" data-label="Joni Sousa" data-mention-suggestion-char="@"></mention-user>.',
    });
  });

  it('leaves a comment without mentions exactly as written', async () => {
    await handleComment({ id: 42, comment: 'An ordinary comment about @something.' });

    expect(mockClient.tasks.createTaskComment).toHaveBeenCalledWith(42, {
      task_id: 42,
      comment: 'An ordinary comment about @something.',
    });
    expect(mockClient.projects.getProjectUsers).not.toHaveBeenCalled();
  });
});
