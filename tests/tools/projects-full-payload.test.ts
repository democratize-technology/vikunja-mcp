/**
 * Regression: a project update must not wipe the fields it does not carry.
 *
 * Real scenario, measured against a live Vikunja v2.4.0 instance: a project with
 * identifier "ZZCAN", hex_color "1973ff", parent 16 and position 8, updated with ONLY a
 * new description. Vikunja's update is not a PATCH -- fields absent from the body are
 * stored as their zero value -- so the project came back with identifier "" and
 * hex_color "". Losing the identifier breaks every task reference of that project
 * (ZZCAN-1, ZZCAN-2, ...), which on a hand-written board is unrecoverable.
 *
 * Moving a project had the same defect: only {parent_project_id} travelled, taking the
 * title, colour and identifier down with it.
 */
import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { updateProject } from '../../src/tools/projects/crud';
import { moveProject } from '../../src/tools/projects/hierarchy';
import type { Project, User } from 'node-vikunja';

jest.mock('../../src/client', () => ({
  getClientFromContext: jest.fn(),
}));

import { getClientFromContext } from '../../src/client';

describe('project updates must not wipe omitted fields', () => {
  let mockClient: any;

  const mockUser: User = {
    id: 1,
    username: 'mario',
    email: 'mario@example.com',
    name: 'Mario',
    created: new Date().toISOString(),
    updated: new Date().toISOString(),
  };

  // Mirror of the project the bug was reproduced on.
  const currentProject: Project = {
    id: 34,
    title: 'Sandbox',
    description: 'Original description',
    parent_project_id: 16,
    is_archived: false,
    hex_color: '1973ff',
    identifier: 'ZZCAN',
    position: 8,
    owner: mockUser,
    created: '2026-08-01T10:00:00Z',
    updated: '2026-08-01T10:00:00Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();

    mockClient = {
      projects: {
        getProject: jest.fn().mockResolvedValue(currentProject),
        getProjects: jest.fn().mockResolvedValue([
          currentProject,
          { id: 16, title: 'Padre', parent_project_id: undefined, owner: mockUser },
        ]),
        updateProject: jest.fn().mockResolvedValue(currentProject),
      },
    };

    (getClientFromContext as jest.Mock).mockResolvedValue(mockClient);
  });

  function sentBody(): Record<string, unknown> {
    expect(mockClient.projects.updateProject).toHaveBeenCalledTimes(1);
    return (mockClient.projects.updateProject as jest.Mock).mock.calls[0][1] as Record<string, unknown>;
  }

  describe('updateProject', () => {
    it('keeps title, identifier, hex_color, parent_project_id and position when only the description changes', async () => {
      await updateProject({ id: 34, description: 'New description' });

      const cuerpo = sentBody();
      expect(cuerpo).toMatchObject({
        title: 'Sandbox',
        identifier: 'ZZCAN',
        hex_color: '1973ff',
        parent_project_id: 16,
        position: 8,
        description: 'New description',
      });
    });

    it('overlays the requested change on top of the current state (the new colour wins)', async () => {
      await updateProject({ id: 34, hexColor: '#FF0000' });

      const cuerpo = sentBody();
      expect(cuerpo.hex_color).toBe('#ff0000');
      // ...and the rest is untouched
      expect(cuerpo.identifier).toBe('ZZCAN');
      expect(cuerpo.title).toBe('Sandbox');
      expect(cuerpo.parent_project_id).toBe(16);
    });

    it('does not resend server-computed fields nor keys holding undefined', async () => {
      await updateProject({ id: 34, description: 'otra' });

      const cuerpo = sentBody();
      expect(cuerpo).not.toHaveProperty('id');
      expect(cuerpo).not.toHaveProperty('created');
      expect(cuerpo).not.toHaveProperty('updated');
      expect(cuerpo).not.toHaveProperty('owner');
      expect(Object.values(cuerpo)).not.toContain(undefined);
    });
  });

  describe('moveProject', () => {
    it('keeps title, identifier, hex_color and position when changing parent', async () => {
      await moveProject({ id: 34, parentProjectId: 16 }, null);

      const cuerpo = sentBody();
      expect(cuerpo).toMatchObject({
        title: 'Sandbox',
        identifier: 'ZZCAN',
        hex_color: '1973ff',
        position: 8,
        parent_project_id: 16,
      });
    });

    it('sends an explicit parent_project_id 0 when moving to the root, without losing the other fields', async () => {
      // Omitting the key would keep the current parent (16), because the payload now
      // starts from the project's current state: moving to the root must be explicit.
      await moveProject({ id: 34, parentProjectId: undefined }, null);

      const cuerpo = sentBody();
      expect(cuerpo.parent_project_id).toBe(0);
      expect(cuerpo.identifier).toBe('ZZCAN');
      expect(cuerpo.hex_color).toBe('1973ff');
      expect(cuerpo.title).toBe('Sandbox');
    });
  });
});
