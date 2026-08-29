/**
 * A colour read from the API has to be writable back to it.
 *
 * list and get return hex_color as "ff8800", while create and update rejected anything without a
 * leading "#", so a value taken straight from a read could not be sent back. Both forms are
 * accepted now and normalised on the way out.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { updateProject } from '../../../src/tools/projects/crud';
import { getClientFromContext } from '../../../src/client';

jest.mock('../../../src/client');
jest.mock('../../../src/utils/logger');

describe('hex colour round trip', () => {
  const storedProject = {
    id: 17,
    title: 'ZZ Scratch',
    description: '',
    identifier: '',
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

  it('accepts the bare form the API hands back', async () => {
    await updateProject({ id: 17, hexColor: 'AABBCC' });

    expect(mockClient.projects.updateProject).toHaveBeenCalledWith(
      17,
      expect.objectContaining({ hex_color: '#aabbcc' }),
    );
  });

  it('still accepts the #RRGGBB form', async () => {
    await updateProject({ id: 17, hexColor: '#AABBCC' });

    expect(mockClient.projects.updateProject).toHaveBeenCalledWith(
      17,
      expect.objectContaining({ hex_color: '#aabbcc' }),
    );
  });

  it('still rejects a colour that is not six hex digits', async () => {
    await expect(updateProject({ id: 17, hexColor: '#fff' })).rejects.toThrow('Invalid hex color format');
    await expect(updateProject({ id: 17, hexColor: 'GGGGGG' })).rejects.toThrow('Invalid hex color format');
  });
});
