import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AuthManager } from '../../src/auth/AuthManager';
import { registerTeamsTool } from '../../src/tools/teams';
import { MCPError, ErrorCode } from '../../src/types';
import type { Team } from 'node-vikunja';
import type { MockVikunjaClient, MockAuthManager, MockServer } from '../types/mocks';
import { parseMarkdown } from '../utils/markdown';

// Import the function we're mocking
import { getClientFromContext } from '../../src/client';

// Mock the modules
jest.mock('../../src/client', () => ({
  getClientFromContext: jest.fn(),
  setGlobalClientFactory: jest.fn(),
  clearGlobalClientFactory: jest.fn(),
}));
jest.mock('../../src/auth/AuthManager');

describe('Teams Tool', () => {
  let mockClient: MockVikunjaClient;
  let mockAuthManager: MockAuthManager;
  let mockServer: MockServer;
  let toolHandler: (args: any) => Promise<any>;

  // Helper function to call a tool
  async function callTool(subcommand?: string, args: Record<string, any> = {}) {
    return toolHandler({
      subcommand,
      ...args,
    });
  }

  // Mock data
  const mockTeam: Team = {
    id: 1,
    name: 'Test Team',
    description: 'Test team description',
    created: '2025-01-01T00:00:00Z',
    updated: '2025-01-01T00:00:00Z',
  };

  beforeEach(() => {
    // Setup mock client
    mockClient = {
      getToken: jest.fn().mockReturnValue('test-token'),
      tasks: {
        getAllTasks: jest.fn(),
        getProjectTasks: jest.fn(),
        createTask: jest.fn(),
        getTask: jest.fn(),
        updateTask: jest.fn(),
        deleteTask: jest.fn(),
        getTaskComments: jest.fn(),
        createTaskComment: jest.fn(),
        updateTaskLabels: jest.fn(),
        bulkAssignUsersToTask: jest.fn(),
        removeUserFromTask: jest.fn(),
        bulkUpdateTasks: jest.fn(),
      },
      projects: {
        getProjects: jest.fn(),
        createProject: jest.fn(),
        getProject: jest.fn(),
        updateProject: jest.fn(),
        deleteProject: jest.fn(),
        createLinkShare: jest.fn(),
        getLinkShares: jest.fn(),
        getLinkShare: jest.fn(),
        deleteLinkShare: jest.fn(),
      },
      labels: {
        getLabels: jest.fn(),
        getLabel: jest.fn(),
        createLabel: jest.fn(),
        updateLabel: jest.fn(),
        deleteLabel: jest.fn(),
      },
      users: {
        getAll: jest.fn(),
      },
      teams: {
        getAll: jest.fn(),
        create: jest.fn(),
        delete: jest.fn(),
        getTeams: jest.fn(),
        createTeam: jest.fn(),
      },
      shares: {
        getShareAuth: jest.fn(),
      },
    } as MockVikunjaClient;

    // Setup mock auth manager
    mockAuthManager = {
      isAuthenticated: jest.fn().mockReturnValue(true),
      getSession: jest.fn().mockReturnValue({
        apiUrl: 'https://vikunja.example.com',
        apiToken: 'test-token',
      }),
      setSession: jest.fn(),
      clearSession: jest.fn(),
      connect: jest.fn(),
      getStatus: jest.fn(),
      isConnected: jest.fn(),
      disconnect: jest.fn(),
    } as MockAuthManager;

    // Mock getClientFromContext
    (getClientFromContext as jest.Mock).mockReturnValue(mockClient);
    (getClientFromContext as jest.Mock).mockResolvedValue(mockClient);

    // Setup mock server
    mockServer = {
      tool: jest.fn() as jest.MockedFunction<(name: string, description: string, schema: any, handler: any) => void>,
    } as MockServer;

    // Register the tool
    registerTeamsTool(mockServer, mockAuthManager);

    // Get the tool handler
    expect(mockServer.tool).toHaveBeenCalledWith(
      'vikunja_teams',
      expect.any(String),
      expect.any(Object),
      expect.any(Function),
    );
    const calls = mockServer.tool.mock.calls;
    if (calls.length > 0 && calls[0] && calls[0].length > 3) {
      toolHandler = calls[0][3];
    } else {
      throw new Error('Tool handler not found');
    }
  });

  describe('Authentication', () => {
    it('should require authentication for all operations', async () => {
      mockAuthManager.isAuthenticated.mockReturnValue(false);

      await expect(callTool('list')).rejects.toThrow(
        'Authentication required. Please use vikunja_auth.connect first.',
      );
    });
  });

  describe('list subcommand', () => {
    it('should list all teams', async () => {
      const mockTeams = [mockTeam, { ...mockTeam, id: 2, name: 'Team 2' }];
      mockClient.teams.getTeams.mockResolvedValue(mockTeams);

      const result = await callTool('list');

      expect(mockClient.teams.getTeams).toHaveBeenCalledWith({});
      expect(result.content[0].type).toBe('text');
      const markdown = result.content[0].text;
      const parsed = parseMarkdown(markdown);
      expect(markdown).toContain("## ✅ Success");
      expect(markdown).toContain("**Operation:** list-teams");
      expect(markdown).toContain('Retrieved 2 teams');
    });

    it('should support pagination parameters', async () => {
      mockClient.teams.getTeams.mockResolvedValue([mockTeam]);

      await callTool('list', { page: 2, perPage: 10 });

      expect(mockClient.teams.getTeams).toHaveBeenCalledWith({
        page: 2,
        per_page: 10,
      });
    });

    it('should support search parameter', async () => {
      mockClient.teams.getTeams.mockResolvedValue([mockTeam]);

      await callTool('list', { search: 'test' });

      expect(mockClient.teams.getTeams).toHaveBeenCalledWith({
        s: 'test',
      });
    });

    it('should handle API errors', async () => {
      mockClient.teams.getTeams.mockRejectedValue(new Error('API Error'));

      await expect(callTool('list')).rejects.toThrow('vikunja_teams.list team failed: API Error');
    });

    it('should handle non-Error API errors', async () => {
      mockClient.teams.getTeams.mockRejectedValue('String error');

      await expect(callTool('list')).rejects.toThrow('vikunja_teams.list team failed: Unknown error');
    });
  });

  describe('create subcommand', () => {
    it('should create a team and map isPublic to the Vikunja API field', async () => {
      const publicTeam = { ...mockTeam, is_public: true };
      mockClient.teams.createTeam.mockResolvedValue(publicTeam);

      const result = await callTool('create', {
        name: 'Test Team',
        description: 'Test team description',
        isPublic: true,
      });

      expect(mockClient.teams.createTeam).toHaveBeenCalledWith({
        name: 'Test Team',
        description: 'Test team description',
        is_public: true,
      });
      expect(result.content[0].type).toBe('text');
      const markdown = result.content[0].text;
      const parsed = parseMarkdown(markdown);
      expect(markdown).toContain("## ✅ Success");
      expect(markdown).toContain("**Operation:** create-team");
      expect(markdown).toContain('Team "Test Team" created successfully');
    });

    it('should require team name', async () => {
      await expect(callTool('create')).rejects.toThrow('Team name is required');
    });

    it('should handle API errors', async () => {
      mockClient.teams.createTeam.mockRejectedValue(new Error('Creation failed'));

      await expect(callTool('create', { name: 'New Team' })).rejects.toThrow(
        'vikunja_teams.create team failed: Creation failed',
      );
    });
  });

  describe('get subcommand', () => {
    it('should require team ID', async () => {
      await expect(callTool('get')).rejects.toThrow('Team ID is required');
    });

    it('should validate team ID', async () => {
      await expect(callTool('get', { id: -1 })).rejects.toThrow('id must be a positive integer');
      await expect(callTool('get', { id: 0 })).rejects.toThrow('id must be a positive integer');
      await expect(callTool('get', { id: 1.5 })).rejects.toThrow('id must be a positive integer');
      await expect(callTool('get', { id: 'invalid' })).rejects.toThrow(
        'id must be a positive integer',
      );
    });

    it('should get a team by ID', async () => {
      // Mock fetch for the API call
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue(mockTeam),
      } as any);

      const result = await callTool('get', { id: 1 });

      expect(global.fetch).toHaveBeenCalledWith('https://vikunja.example.com/teams/1', {
        method: 'GET',
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
      });

      const markdown = result.content[0].text;
      expect(markdown).toContain("## ✅ Success");
      expect(markdown).toContain("**Operation:** get-team");
      expect(markdown).toContain('Retrieved team "Test Team"');
    });

    it('should handle API errors when getting team', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 404,
        text: jest.fn().mockResolvedValue('Team not found'),
      } as any);

      await expect(callTool('get', { id: 999 })).rejects.toThrow('Failed to get team 999');
    });
  });

  describe('update subcommand', () => {
    it('should require team ID', async () => {
      await expect(callTool('update')).rejects.toThrow('Team ID is required');
    });

    it('should validate team ID', async () => {
      await expect(callTool('update', { id: -1, name: 'New Name' })).rejects.toThrow(
        'id must be a positive integer',
      );
    });

    it('should require at least one field to update', async () => {
      await expect(callTool('update', { id: 1 })).rejects.toThrow(
        'At least one field to update is required',
      );
    });

    it('should GET the current team and POST a complete update payload', async () => {
      const currentTeam = { ...mockTeam, is_public: true };
      const updatedTeam = { ...currentTeam, name: 'Updated Team Name' };
      global.fetch = jest.fn()
        .mockResolvedValueOnce({
          ok: true,
          json: jest.fn().mockResolvedValue(currentTeam),
        } as any)
        .mockResolvedValueOnce({
          ok: true,
          json: jest.fn().mockResolvedValue(updatedTeam),
        } as any);

      const result = await callTool('update', { id: 1, name: 'Updated Team Name' });

      expect(global.fetch).toHaveBeenNthCalledWith(1, 'https://vikunja.example.com/teams/1', {
        method: 'GET',
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
      });
      expect(global.fetch).toHaveBeenNthCalledWith(2, 'https://vikunja.example.com/teams/1', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Updated Team Name',
          description: 'Test team description',
          is_public: true,
        }),
      });

      const markdown = result.content[0].text;
      expect(markdown).toContain("## ✅ Success");
      expect(markdown).toContain("**Operation:** update-team");
      expect(markdown).toContain('Team "Updated Team Name" updated successfully');
    });

    it('should map isPublic and send all required fields', async () => {
      const currentTeam = { ...mockTeam, is_public: false };
      const updatedTeam = {
        ...currentTeam,
        name: 'Updated',
        description: 'Updated desc',
        is_public: true,
      };
      global.fetch = jest.fn()
        .mockResolvedValueOnce({
          ok: true,
          json: jest.fn().mockResolvedValue(currentTeam),
        } as any)
        .mockResolvedValueOnce({
          ok: true,
          json: jest.fn().mockResolvedValue(updatedTeam),
        } as any);

      await callTool('update', {
        id: 1,
        name: 'Updated',
        description: 'Updated desc',
        isPublic: true,
      });

      expect(global.fetch).toHaveBeenNthCalledWith(2, 'https://vikunja.example.com/teams/1', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Updated',
          description: 'Updated desc',
          is_public: true,
        }),
      });
    });

    it('should handle API errors when posting the update', async () => {
      global.fetch = jest.fn()
        .mockResolvedValueOnce({
          ok: true,
          json: jest.fn().mockResolvedValue(mockTeam),
        } as any)
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
          text: jest.fn().mockResolvedValue('Team not found'),
        } as any);

      await expect(callTool('update', { id: 999, name: 'New Name' })).rejects.toThrow(
        'Failed to update team 999',
      );
    });
  });

  describe('delete subcommand', () => {
    it('should require team ID', async () => {
      await expect(callTool('delete')).rejects.toThrow('Team ID is required');
    });

    it('should validate team ID', async () => {
      await expect(callTool('delete', { id: -1 })).rejects.toThrow('id must be a positive integer');
    });

    it('should delete a team successfully', async () => {
      const mockResponse = { message: 'The team was successfully deleted.' };
      mockClient.teams.deleteTeam = jest.fn().mockResolvedValue(mockResponse);

      const result = await callTool('delete', { id: 1 });

      expect(mockClient.teams.deleteTeam).toHaveBeenCalledWith(1);
      const markdown = result.content[0].text;
      const parsed = parseMarkdown(markdown);
      expect(markdown).toContain("## ✅ Success");
      expect(markdown).toContain("**Operation:** delete-team");
      expect(markdown).toContain('Team deleted successfully');
    });

    it('should handle string ID', async () => {
      const mockResponse = { message: 'The team was successfully deleted.' };
      mockClient.teams.deleteTeam = jest.fn().mockResolvedValue(mockResponse);

      const result = await callTool('delete', { id: '5' });

      expect(mockClient.teams.deleteTeam).toHaveBeenCalledWith(5);
      const markdown = result.content[0].text;
      const parsed = parseMarkdown(markdown);
      expect(markdown).toContain("## ✅ Success");
      expect(markdown).toContain("**Operation:** delete-team");
    });

    it('should handle team not found error', async () => {
      mockClient.teams.deleteTeam = jest.fn().mockRejectedValue(new Error('Team not found'));

      await expect(callTool('delete', { id: 999 })).rejects.toThrow(
        'vikunja_teams.delete team failed: Team not found',
      );
    });

    it('should use fallback API call when deleteTeam method does not exist', async () => {
      // Remove deleteTeam method to simulate it not being available
      delete (mockClient.teams as any).deleteTeam;

      // Mock fetch for the fallback API call
      const mockResponse = { message: 'The team was successfully deleted.' };
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue(mockResponse),
        text: jest.fn().mockResolvedValue(''),
      });

      const result = await callTool('delete', { id: 1 });

      expect(global.fetch).toHaveBeenCalledWith('https://vikunja.example.com/teams/1', {
        method: 'DELETE',
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
      });

      const markdown = result.content[0].text;
      const parsed = parseMarkdown(markdown);
      expect(markdown).toContain("## ✅ Success");
      expect(markdown).toContain("**Operation:** delete-team");
      expect(markdown).toContain('Team deleted successfully');
    });

    it('should handle API error in fallback method', async () => {
      // Remove deleteTeam method
      delete (mockClient.teams as any).deleteTeam;

      // Mock fetch to return an error
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 404,
        text: jest.fn().mockResolvedValue('Team not found'),
      } as any);

      await expect(callTool('delete', { id: 999 })).rejects.toThrow(
        'Failed to delete team 999: Team not found',
      );
    });

    it('should handle TypeError when method is not a function', async () => {
      // Set deleteTeam to something that's not a function
      mockClient.teams.deleteTeam = 'not a function' as any;

      // Mock fetch for the fallback
      const mockResponse = { message: 'The team was successfully deleted.' };
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: jest.fn().mockResolvedValue(mockResponse),
      } as any);

      const result = await callTool('delete', { id: 1 });

      expect(global.fetch).toHaveBeenCalled();
      const markdown = result.content[0].text;
      const parsed = parseMarkdown(markdown);
      expect(markdown).toContain("## ✅ Success");
      expect(markdown).toContain("**Operation:** delete-team");
    });
  });

  describe('members subcommand', () => {
    const mockMembers = [
      { id: 1, username: 'user1', admin: true, email: 'user1@example.com', created: '2025-01-01T00:00:00Z' },
      { id: 2, username: 'user2', admin: false, email: 'user2@example.com', created: '2025-01-01T00:00:00Z' },
    ];

    it('should require team ID', async () => {
      await expect(callTool('members')).rejects.toThrow('Team ID is required');
    });

    it('should validate team ID', async () => {
      await expect(callTool('members', { id: 'invalid' })).rejects.toThrow(
        'id must be a positive integer',
      );
    });

    describe('members list subcommand', () => {
      it('should list team members by default', async () => {
        global.fetch = jest.fn().mockResolvedValue({
          ok: true,
          json: jest.fn().mockResolvedValue({ ...mockTeam, members: mockMembers }),
        } as any);

        const result = await callTool('members', { id: 1 });

        expect(global.fetch).toHaveBeenCalledWith('https://vikunja.example.com/teams/1', {
          method: 'GET',
          headers: {
            Authorization: 'Bearer test-token',
            'Content-Type': 'application/json',
          },
        });

        const markdown = result.content[0].text;
        expect(markdown).toContain("## ✅ Success");
        expect(markdown).toContain("**Operation:** list-team-members");
        expect(markdown).toContain('Retrieved 2 members');
      });

      it('should list team members explicitly', async () => {
        global.fetch = jest.fn().mockResolvedValue({
          ok: true,
          json: jest.fn().mockResolvedValue({ ...mockTeam, members: mockMembers }),
        } as any);

        const result = await callTool('members', { id: 1, memberSubcommand: 'list' });

        expect(global.fetch).toHaveBeenCalledWith('https://vikunja.example.com/teams/1', {
          method: 'GET',
          headers: {
            Authorization: 'Bearer test-token',
            'Content-Type': 'application/json',
          },
        });

        const markdown = result.content[0].text;
        expect(markdown).toContain('Retrieved 2 members');
      });

      it('should handle single member response', async () => {
        global.fetch = jest.fn().mockResolvedValue({
          ok: true,
          json: jest.fn().mockResolvedValue({ ...mockTeam, members: [mockMembers[0]] }),
        } as any);

        const result = await callTool('members', { id: 1, memberSubcommand: 'list' });

        const markdown = result.content[0].text;
        expect(markdown).toContain('Retrieved 1 member');
      });

      it('should handle API errors when listing members', async () => {
        global.fetch = jest.fn().mockResolvedValue({
          ok: false,
          status: 404,
          text: jest.fn().mockResolvedValue('Team not found'),
        } as any);

        await expect(callTool('members', { id: 999, memberSubcommand: 'list' })).rejects.toThrow(
          'Failed to list members for team 999',
        );
      });
    });

    describe('members add subcommand', () => {
      it('should require a username', async () => {
        await expect(callTool('members', { id: 1, memberSubcommand: 'add' })).rejects.toThrow(
          'Username is required',
        );
      });

      it('should add a member by username', async () => {
        const newMember = { ...mockMembers[0], id: 3, username: 'new-user' };
        global.fetch = jest.fn().mockResolvedValue({
          ok: true,
          json: jest.fn().mockResolvedValue(newMember),
        } as any);

        const result = await callTool('members', {
          id: 1,
          memberSubcommand: 'add',
          username: 'new-user',
        });

        expect(global.fetch).toHaveBeenCalledWith('https://vikunja.example.com/teams/1/members', {
          method: 'PUT',
          headers: {
            Authorization: 'Bearer test-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ username: 'new-user' }),
        });

        const markdown = result.content[0].text;
        expect(markdown).toContain("## ✅ Success");
        expect(markdown).toContain("**Operation:** add-team-member");
        expect(markdown).toContain('User new-user added to team successfully');
      });

      it('should add a member as admin', async () => {
        const newMember = { ...mockMembers[0], id: 3, username: 'new-admin', admin: true };
        global.fetch = jest.fn().mockResolvedValue({
          ok: true,
          json: jest.fn().mockResolvedValue(newMember),
        } as any);

        const result = await callTool('members', {
          id: 1,
          memberSubcommand: 'add',
          username: 'new-admin',
          admin: true,
        });

        expect(global.fetch).toHaveBeenCalledWith('https://vikunja.example.com/teams/1/members', {
          method: 'PUT',
          headers: {
            Authorization: 'Bearer test-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ username: 'new-admin', admin: true }),
        });

        const markdown = result.content[0].text;
        expect(markdown).toContain('User new-admin added to team successfully');
      });

      it('should handle API errors when adding member', async () => {
        global.fetch = jest.fn().mockResolvedValue({
          ok: false,
          status: 404,
          text: jest.fn().mockResolvedValue('User not found'),
        } as any);

        await expect(
          callTool('members', { id: 1, memberSubcommand: 'add', username: 'missing-user' }),
        ).rejects.toThrow('Failed to add user missing-user to team 1');
      });
    });

    describe('members remove subcommand', () => {
      it('should require a username', async () => {
        await expect(callTool('members', { id: 1, memberSubcommand: 'remove' })).rejects.toThrow(
          'Username is required',
        );
      });

      it('should remove a member by URL-encoded username', async () => {
        const deleteResult = { message: 'The team member was successfully deleted.' };
        global.fetch = jest.fn().mockResolvedValue({
          ok: true,
          json: jest.fn().mockResolvedValue(deleteResult),
        } as any);

        const result = await callTool('members', {
          id: 1,
          memberSubcommand: 'remove',
          username: 'user/name',
        });

        expect(global.fetch).toHaveBeenCalledWith('https://vikunja.example.com/teams/1/members/user%2Fname', {
          method: 'DELETE',
          headers: {
            Authorization: 'Bearer test-token',
            'Content-Type': 'application/json',
          },
        });

        const markdown = result.content[0].text;
        expect(markdown).toContain("## ✅ Success");
        expect(markdown).toContain("**Operation:** remove-team-member");
        expect(markdown).toContain('User user/name removed from team successfully');
      });

      it('should handle API errors when removing member', async () => {
        global.fetch = jest.fn().mockResolvedValue({
          ok: false,
          status: 404,
          text: jest.fn().mockResolvedValue('Member not found'),
        } as any);

        await expect(
          callTool('members', { id: 1, memberSubcommand: 'remove', username: 'missing-user' }),
        ).rejects.toThrow('Failed to remove user missing-user from team 1');
      });
    });

    describe('members update subcommand', () => {
      it('should require a username', async () => {
        await expect(callTool('members', { id: 1, memberSubcommand: 'update', admin: true })).rejects.toThrow(
          'Username is required',
        );
      });

      it('should require admin flag', async () => {
        await expect(
          callTool('members', { id: 1, memberSubcommand: 'update', username: 'user2' }),
        ).rejects.toThrow('Admin flag is required for updating member');
      });

      it('should toggle admin status and verify the updated team member', async () => {
        const username = 'user/name';
        const currentMember = { ...mockMembers[1], username, admin: false };
        const updatedMember = { ...currentMember, admin: true };
        global.fetch = jest.fn()
          .mockResolvedValueOnce({
            ok: true,
            json: jest.fn().mockResolvedValue({ ...mockTeam, members: [currentMember] }),
          } as any)
          .mockResolvedValueOnce({ ok: true } as any)
          .mockResolvedValueOnce({
            ok: true,
            json: jest.fn().mockResolvedValue({ ...mockTeam, members: [updatedMember] }),
          } as any);

        const result = await callTool('members', {
          id: 1,
          memberSubcommand: 'update',
          username,
          admin: true,
        });

        expect(global.fetch).toHaveBeenNthCalledWith(1, 'https://vikunja.example.com/teams/1', {
          method: 'GET',
          headers: {
            Authorization: 'Bearer test-token',
            'Content-Type': 'application/json',
          },
        });
        expect(global.fetch).toHaveBeenNthCalledWith(2, 'https://vikunja.example.com/teams/1/members/user%2Fname/admin', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer test-token',
            'Content-Type': 'application/json',
          },
        });
        expect(global.fetch).toHaveBeenNthCalledWith(3, 'https://vikunja.example.com/teams/1', {
          method: 'GET',
          headers: {
            Authorization: 'Bearer test-token',
            'Content-Type': 'application/json',
          },
        });

        const markdown = result.content[0].text;
        expect(markdown).toContain("## ✅ Success");
        expect(markdown).toContain("**Operation:** update-team-member");
        expect(markdown).toContain('Admin status for user "user/name" is now enabled');
      });

      it('should fail when the verified admin status did not reach the requested state', async () => {
        const unchangedMember = { ...mockMembers[1], admin: false };
        global.fetch = jest.fn()
          .mockResolvedValueOnce({
            ok: true,
            json: jest.fn().mockResolvedValue({ ...mockTeam, members: [unchangedMember] }),
          } as any)
          .mockResolvedValueOnce({ ok: true } as any)
          .mockResolvedValueOnce({
            ok: true,
            json: jest.fn().mockResolvedValue({ ...mockTeam, members: [unchangedMember] }),
          } as any);

        await expect(callTool('members', {
          id: 1,
          memberSubcommand: 'update',
          username: 'user2',
          admin: true,
        })).rejects.toThrow('did not reach the requested state');

        expect(global.fetch).toHaveBeenCalledTimes(3);
      });

      it('should be idempotent when the requested admin status is already set', async () => {
        const currentMember = { ...mockMembers[0], admin: true };
        global.fetch = jest.fn().mockResolvedValue({
          ok: true,
          json: jest.fn().mockResolvedValue({ ...mockTeam, members: [currentMember] }),
        } as any);

        const result = await callTool('members', {
          id: 1,
          memberSubcommand: 'update',
          username: 'user1',
          admin: true,
        });

        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(global.fetch).toHaveBeenCalledWith('https://vikunja.example.com/teams/1', expect.objectContaining({
          method: 'GET',
        }));

        const markdown = result.content[0].text;
        expect(markdown).toContain('Admin status for user "user1" is now enabled');
        expect(markdown).toContain('**changed:** false');
      });

      it('should handle API errors when updating member', async () => {
        global.fetch = jest.fn()
          .mockResolvedValueOnce({
            ok: true,
            json: jest.fn().mockResolvedValue({ ...mockTeam, members: [mockMembers[1]] }),
          } as any)
          .mockResolvedValueOnce({
            ok: false,
            status: 404,
            text: jest.fn().mockResolvedValue('Member not found'),
          } as any);

        await expect(
          callTool('members', { id: 1, memberSubcommand: 'update', username: 'user2', admin: true }),
        ).rejects.toThrow('Failed to update user user2 in team 1');
      });
    });

    describe('members invalid subcommand', () => {
      it('should reject invalid member subcommands', async () => {
        await expect(
          callTool('members', { id: 1, memberSubcommand: 'invalid' }),
        ).rejects.toThrow('Invalid member subcommand: invalid');
      });
    });
  });

  describe('invalid subcommand', () => {
    it('should reject invalid subcommands', async () => {
      await expect(callTool('invalid')).rejects.toThrow('Invalid subcommand: invalid');
    });
  });

  describe('error handling', () => {
    it('should pass through MCPError instances', async () => {
      const customError = new MCPError(ErrorCode.API_ERROR, 'Custom error');
      mockClient.teams.getTeams.mockRejectedValue(customError);

      await expect(callTool('list')).rejects.toThrow('Custom error');
    });

    it('should handle non-MCPError objects in catch block', async () => {
      // Mock getTeams to throw a non-MCPError
      mockClient.teams.getTeams = jest.fn().mockImplementation(() => {
        throw new Error('Unexpected error');
      });

      await expect(callTool('list')).rejects.toThrow('vikunja_teams.list team failed: Unexpected error');
    });

    it('should handle non-Error thrown values in main handler', async () => {
      // Mock getTeams to throw a non-Error value
      mockClient.teams.getTeams = jest.fn().mockImplementation(() => {
        throw 'String error thrown';
      });

      await expect(callTool('list')).rejects.toThrow('vikunja_teams.list team failed: Unknown error');
    });
  });

  describe('required subcommand', () => {
    it('should reject calls without a subcommand', async () => {
      await expect(callTool()).rejects.toThrow('Invalid subcommand: undefined');
      expect(mockClient.teams.getTeams).not.toHaveBeenCalled();
    });
  });

  describe('tool registration', () => {
    it('should register the vikunja_teams tool', () => {
      expect(mockServer.tool).toHaveBeenCalledWith(
        'vikunja_teams',
        'Manage teams and team memberships for collaborative project management',
        expect.any(Object), // Zod schema
        expect.any(Function), // Handler function
      );
    });

    it('should have the correct tool handler', () => {
      expect(toolHandler).toBeDefined();
      expect(typeof toolHandler).toBe('function');
    });
  });
});
