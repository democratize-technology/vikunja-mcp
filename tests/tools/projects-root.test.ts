/**
 * Regression: a ROOT project (one with no parent) must be editable.
 *
 * Vikunja represents "no parent" as `parent_project_id: 0`. `updateProject` inherited that
 * 0 from the current project and passed it to validation, where `validateId` requires a
 * POSITIVE integer. The result was that ANY update of a top-level project failed with
 * "parentProjectId must be a positive integer" -- and top-level projects are exactly the
 * ones users organise their board around, so they were permanently uneditable.
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { updateProject } from '../../src/tools/projects/crud';
import type { Project, User } from 'node-vikunja';

jest.mock('../../src/client', () => ({
  getClientFromContext: jest.fn(),
}));

import { getClientFromContext } from '../../src/client';

describe('editing a root project (no parent)', () => {
  let mockClient: any;

  const mockUser: User = {
    id: 1,
    username: 'mario',
    email: 'mario@example.com',
    name: 'Mario',
    created: new Date().toISOString(),
    updated: new Date().toISOString(),
  };

  // A top-level project, hence parent_project_id = 0.
  const rootProject: Project = {
    id: 23,
    title: 'Vikunja',
    description: '',
    parent_project_id: 0,
    is_archived: false,
    hex_color: '',
    identifier: 'VIK',
    position: 16,
    owner: mockUser,
    created: '2026-07-29T10:00:00Z',
    updated: '2026-07-29T10:00:00Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = {
      projects: {
        getProject: jest.fn().mockResolvedValue(rootProject),
        getProjects: jest.fn().mockResolvedValue([rootProject]),
        updateProject: jest.fn().mockResolvedValue(rootProject),
      },
    };
    (getClientFromContext as jest.Mock).mockResolvedValue(mockClient);
  });

  it('writing the description of a ROOT project no longer fails on the parent', async () => {
    // Before: MCPError "parentProjectId must be a positive integer".
    await expect(
      updateProject({ id: 23, description: '<p>What this project is…</p>' }),
    ).resolves.toBeDefined();

    expect(mockClient.projects.updateProject).toHaveBeenCalledTimes(1);
  });

  it('keeps the root project identifier when only the description changes', async () => {
    await updateProject({ id: 23, description: '<p>new</p>' });

    const cuerpo = (mockClient.projects.updateProject as jest.Mock).mock.calls[0][1] as Record<string, unknown>;
    expect(cuerpo.identifier).toBe('VIK');
    expect(cuerpo.title).toBe('Vikunja');
    expect(cuerpo.description).toBe('<p>new</p>');
  });

  it('a REAL parent (id > 0) is still validated: a non-existent one is rejected', async () => {
    await expect(updateProject({ id: 23, parentProjectId: 9999 })).rejects.toThrow(
      /Parent project with ID 9999 not found/,
    );
  });
});
