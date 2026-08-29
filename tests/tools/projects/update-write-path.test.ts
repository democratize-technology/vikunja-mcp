/**
 * Write-path guarantees for updating a project.
 *
 * Vikunja's UpdateProject writes title, is_archived, identifier, hex_color and position on every
 * call, whether or not the caller sent them. A body carrying only the new title therefore clears
 * the colour, the identifier and the position. Renaming project 16 to fix an escaped ampersand
 * is what surfaced it.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { updateProject, archiveProject, unarchiveProject } from '../../../src/tools/projects/crud';
import { getClientFromContext } from '../../../src/client';

jest.mock('../../../src/client');
jest.mock('../../../src/utils/logger');

describe('project update write path', () => {
  const storedProject = {
    id: 17,
    title: 'ZZ Scratch',
    description: 'A scratch project',
    identifier: 'SCRATCH',
    hex_color: 'ff8800',
    position: 1114112,
    is_archived: false,
    parent_project_id: 0,
  };

  const mockClient = {
    projects: {
      getProject: jest.fn(),
      getProjects: jest.fn(),
      updateProject: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (getClientFromContext as jest.Mock).mockResolvedValue(mockClient);
    mockClient.projects.getProject.mockResolvedValue(storedProject);
    mockClient.projects.getProjects.mockResolvedValue([storedProject]);
    mockClient.projects.updateProject.mockImplementation(async (_id: number, data: Record<string, unknown>) => ({
      ...storedProject,
      ...data,
    }));
  });

  it('keeps the colour, the identifier and the position when only the title changes', async () => {
    await updateProject({ id: 17, title: 'ZZ Scratch renamed' });

    expect(mockClient.projects.updateProject).toHaveBeenCalledWith(
      17,
      expect.objectContaining({
        title: 'ZZ Scratch renamed',
        hex_color: 'ff8800',
        identifier: 'SCRATCH',
        position: 1114112,
      }),
    );
  });

  it('does not send parent_project_id when the caller did not ask to reparent', async () => {
    await updateProject({ id: 17, title: 'ZZ Scratch renamed' });

    const sent = mockClient.projects.updateProject.mock.calls[0][1] as Record<string, unknown>;
    expect(sent).not.toHaveProperty('parent_project_id');
  });

  it('refuses to write when the project could not be read back first', async () => {
    mockClient.projects.getProject.mockResolvedValue(undefined);

    await expect(updateProject({ id: 17, title: 'ZZ Scratch renamed' })).rejects.toThrow(
      'Project with ID 17 not found',
    );
    expect(mockClient.projects.updateProject).not.toHaveBeenCalled();
  });

  it('keeps the colour and the position when archiving', async () => {
    await archiveProject({ id: 17 });

    expect(mockClient.projects.updateProject).toHaveBeenCalledWith(
      17,
      expect.objectContaining({ is_archived: true, hex_color: 'ff8800', position: 1114112 }),
    );
  });

  it('keeps the colour and the position when unarchiving', async () => {
    mockClient.projects.getProject.mockResolvedValue({ ...storedProject, is_archived: true });

    await unarchiveProject({ id: 17 });

    expect(mockClient.projects.updateProject).toHaveBeenCalledWith(
      17,
      expect.objectContaining({ is_archived: false, hex_color: 'ff8800', position: 1114112 }),
    );
  });
});
