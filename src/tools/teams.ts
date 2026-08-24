/**
 * Teams Tool
 * Handles team operations for Vikunja
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AuthManager } from '../auth/AuthManager';
import type { VikunjaClientFactory } from '../client/VikunjaClientFactory';
import { MCPError, ErrorCode, createStandardResponse } from '../types';
import { getClientFromContext } from '../client';
import { wrapToolError, handleStatusCodeError } from '../utils/error-handler';
import type { Team, JSONObject } from 'node-vikunja';
import type { TypedVikunjaClient } from '../types/node-vikunja-extended';
import { validateAndConvertId } from '../utils/validation';
import { formatAorpAsMarkdown } from '../utils/response-factory';

interface TeamListParams {
  page?: number;
  per_page?: number;
  s?: string;
}

interface TeamMemberView extends JSONObject {
  id: number;
  username: string;
  admin: boolean;
  created?: string;
}

interface TeamWithMembers extends Team {
  members?: TeamMemberView[];
  is_public?: boolean;
}

// Use shared validateAndConvertId from utils/validation

export function registerTeamsTool(server: McpServer, authManager: AuthManager, _clientFactory?: VikunjaClientFactory): void {
  server.tool(
    'vikunja_teams',
    'Manage teams and team memberships for collaborative project management',
    {
      // List all teams
      subcommand: z.enum(['list', 'create', 'get', 'update', 'delete', 'members']),

      // List parameters
      page: z.number().int().positive().optional(),
      perPage: z.number().int().positive().max(100).optional(),
      search: z.string().optional(),

      // Team fields for create/update
      id: z.union([z.string(), z.number()]).optional(),
      name: z.string().min(1).max(250).optional(),
      description: z.string().optional(),
      isPublic: z.boolean().optional(),

      // Member operations
      memberSubcommand: z.enum(['list', 'add', 'remove', 'update']).optional(),
      username: z.string().min(1).max(250).optional(),
      admin: z.boolean().optional(),
    },
    async (args) => {
      if (!authManager.isAuthenticated()) {
        throw new MCPError(
          ErrorCode.AUTH_REQUIRED,
          'Authentication required. Please use vikunja_auth.connect first.',
        );
      }

      const client = await getClientFromContext() as TypedVikunjaClient;
      const subcommand = args.subcommand;

      try {
        const session = authManager.getSession();
        const apiUrl = session.apiUrl.replace(/\/+$/, '');
        const fetchTeam = async (teamId: number, operation: string): Promise<TeamWithMembers> => {
          const response = await fetch(`${apiUrl}/teams/${teamId}`, {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${session.apiToken}`,
              'Content-Type': 'application/json',
            },
          });
          if (!response.ok) {
            const errorText = await response.text();
            throw handleStatusCodeError(
              { statusCode: response.status, message: errorText },
              operation,
              teamId,
              `Failed to ${operation} ${teamId}: ${errorText}`,
            );
          }
          return (await response.json()) as TeamWithMembers;
        };

        switch (subcommand) {
          case 'list': {
            const params: TeamListParams = {};
            if (args.page !== undefined) params.page = args.page;
            if (args.perPage !== undefined) params.per_page = args.perPage;
            if (args.search !== undefined) params.s = args.search;

            const teams = await client.teams.getTeams(params);

            const response = createStandardResponse(
              'list-teams',
              `Retrieved ${teams.length} team${teams.length !== 1 ? 's' : ''}`,
              { teams },
              { count: teams.length, params },
            );

            return {
              content: [
                {
                  type: 'text',
                  text: formatAorpAsMarkdown(response),
                },
              ],
            };
          }

          case 'create': {
            if (!args.name) {
              throw new MCPError(ErrorCode.VALIDATION_ERROR, 'Team name is required');
            }

            const teamData: Partial<Team> & { is_public?: boolean } = {
              name: args.name,
            };
            if (args.description !== undefined) teamData.description = args.description;
            if (args.isPublic !== undefined) teamData.is_public = args.isPublic;

            const team = await client.teams.createTeam(teamData as Team);

            const response = createStandardResponse(
              'create-team',
              `Team "${team.name}" created successfully`,
              { team },
              { affectedFields: Object.keys(teamData).filter(key => typeof key === 'string') },
            );

            return {
              content: [
                {
                  type: 'text',
                  text: formatAorpAsMarkdown(response),
                },
              ],
            };
          }

          case 'get': {
            if (args.id === undefined) {
              throw new MCPError(ErrorCode.VALIDATION_ERROR, 'Team ID is required');
            }

            const teamId = validateAndConvertId(args.id, 'id');
            const team = await fetchTeam(teamId, 'get team');
            const standardResponse = createStandardResponse(
              'get-team',
              `Retrieved team "${team.name}"`,
              { team },
              { teamId },
            );

            return {
              content: [{ type: 'text', text: formatAorpAsMarkdown(standardResponse) }],
            };
          }

          case 'update': {
            if (args.id === undefined) {
              throw new MCPError(ErrorCode.VALIDATION_ERROR, 'Team ID is required');
            }
            if (args.name === undefined && args.description === undefined && args.isPublic === undefined) {
              throw new MCPError(ErrorCode.VALIDATION_ERROR, 'At least one field to update is required');
            }

            const teamId = validateAndConvertId(args.id, 'id');
            const currentTeam = await fetchTeam(teamId, 'get team for update');
            const updateData = {
              name: args.name ?? currentTeam.name,
              description: args.description ?? currentTeam.description ?? '',
              is_public: args.isPublic ?? currentTeam.is_public ?? false,
            };
            const affectedFields: string[] = [];
            if (args.name !== undefined) affectedFields.push('name');
            if (args.description !== undefined) affectedFields.push('description');
            if (args.isPublic !== undefined) affectedFields.push('isPublic');

            const response = await fetch(`${apiUrl}/teams/${teamId}`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${session.apiToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(updateData),
            });
            if (!response.ok) {
              const errorText = await response.text();
              throw handleStatusCodeError(
                { statusCode: response.status, message: errorText },
                'update team',
                teamId,
                `Failed to update team ${teamId}: ${errorText}`,
              );
            }

            const team = (await response.json()) as TeamWithMembers;
            const standardResponse = createStandardResponse(
              'update-team',
              `Team "${team.name}" updated successfully`,
              { team },
              { teamId, affectedFields },
            );
            return {
              content: [{ type: 'text', text: formatAorpAsMarkdown(standardResponse) }],
            };
          }

          case 'delete': {
            if (args.id === undefined) {
              throw new MCPError(ErrorCode.VALIDATION_ERROR, 'Team ID is required');
            }

            const teamId = validateAndConvertId(args.id, 'id');

            // Check if deleteTeam method exists and is a function
            if (!client.teams.deleteTeam || typeof client.teams.deleteTeam !== 'function') {
              // Fallback: Make direct API call if method doesn't exist
              const response = await fetch(`${apiUrl}/teams/${teamId}`, {
                method: 'DELETE',
                headers: {
                  Authorization: `Bearer ${session.apiToken}`,
                  'Content-Type': 'application/json',
                },
              });

              if (!response.ok) {
                const errorText = await response.text();
                throw handleStatusCodeError(
                  { statusCode: response.status, message: errorText },
                  'delete team',
                  teamId,
                  `Failed to delete team ${teamId}: ${errorText}`
                );
              }

              const result = (await response.json()) as { message: string };

              const standardResponse = createStandardResponse(
                'delete-team',
                `Team deleted successfully`,
                { message: result.message },
                { teamId },
              );

              return {
                content: [
                  {
                    type: 'text',
                    text: formatAorpAsMarkdown(standardResponse),
                  },
                ],
              };
            }

            // Use the existing method if available
            const result = await client.teams.deleteTeam(teamId);

            const response = createStandardResponse(
              'delete-team',
              `Team deleted successfully`,
              { message: result.message },
              { teamId },
            );

            return {
              content: [
                {
                  type: 'text',
                  text: formatAorpAsMarkdown(response),
                },
              ],
            };
          }

          case 'members': {
            if (args.id === undefined) {
              throw new MCPError(ErrorCode.VALIDATION_ERROR, 'Team ID is required');
            }

            const teamId = validateAndConvertId(args.id, 'id');
            const memberSubcommand = args.memberSubcommand || 'list';

            switch (memberSubcommand) {
              case 'list': {
                const team = await fetchTeam(teamId, 'list members for team');
                const members = team.members ?? [];
                const standardResponse = createStandardResponse(
                  'list-team-members',
                  `Retrieved ${members.length} member${members.length !== 1 ? 's' : ''}`,
                  { members },
                  { teamId, count: members.length },
                );
                return {
                  content: [{ type: 'text', text: formatAorpAsMarkdown(standardResponse) }],
                };
              }

              case 'add': {
                if (args.username === undefined) {
                  throw new MCPError(ErrorCode.VALIDATION_ERROR, 'Username is required');
                }

                const username = args.username;

                // Make direct API call to add member to team
                const memberData: { username: string; admin?: boolean } = {
                  username,
                };
                if (args.admin !== undefined) memberData.admin = args.admin;

                const response = await fetch(`${apiUrl}/teams/${teamId}/members`, {
                  method: 'PUT',
                  headers: {
                    Authorization: `Bearer ${session.apiToken}`,
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify(memberData),
                });

                if (!response.ok) {
                  const errorText = await response.text();
                  throw handleStatusCodeError(
                    { statusCode: response.status, message: errorText },
                    'add team member',
                    teamId,
                    `Failed to add user ${username} to team ${teamId}: ${errorText}`
                  );
                }

                const member = await response.json();

                const standardResponse = createStandardResponse(
                  'add-team-member',
                  `User ${username} added to team successfully`,
                  { member },
                  { teamId, username, admin: args.admin },
                );

                return {
                  content: [
                    {
                      type: 'text',
                      text: formatAorpAsMarkdown(standardResponse),
                    },
                  ],
                };
              }

              case 'remove': {
                if (args.username === undefined) {
                  throw new MCPError(ErrorCode.VALIDATION_ERROR, 'Username is required');
                }

                const username = args.username;

                // Make direct API call to remove member from team
                const response = await fetch(`${apiUrl}/teams/${teamId}/members/${encodeURIComponent(username)}`, {
                  method: 'DELETE',
                  headers: {
                    Authorization: `Bearer ${session.apiToken}`,
                    'Content-Type': 'application/json',
                  },
                });

                if (!response.ok) {
                  const errorText = await response.text();
                  throw handleStatusCodeError(
                    { statusCode: response.status, message: errorText },
                    'remove team member',
                    teamId,
                    `Failed to remove user ${username} from team ${teamId}: ${errorText}`
                  );
                }

                const result = (await response.json()) as { message: string };

                const standardResponse = createStandardResponse(
                  'remove-team-member',
                  `User ${username} removed from team successfully`,
                  { message: result.message },
                  { teamId, username },
                );

                return {
                  content: [
                    {
                      type: 'text',
                      text: formatAorpAsMarkdown(standardResponse),
                    },
                  ],
                };
              }

              case 'update': {
                if (args.username === undefined) {
                  throw new MCPError(ErrorCode.VALIDATION_ERROR, 'Username is required');
                }
                if (args.admin === undefined) {
                  throw new MCPError(ErrorCode.VALIDATION_ERROR, 'Admin flag is required for updating member');
                }

                const username = args.username;
                const team = await fetchTeam(teamId, 'get team member from team');
                const currentMember = team.members?.find(member => member.username === username);
                if (!currentMember) {
                  throw new MCPError(ErrorCode.NOT_FOUND, `User "${username}" is not a member of team ${teamId}`);
                }

                const changed = currentMember.admin !== args.admin;
                let member = currentMember;
                if (changed) {
                  const response = await fetch(
                    `${apiUrl}/teams/${teamId}/members/${encodeURIComponent(username)}/admin`,
                    {
                      method: 'POST',
                      headers: {
                        Authorization: `Bearer ${session.apiToken}`,
                        'Content-Type': 'application/json',
                      },
                    },
                  );
                  if (!response.ok) {
                    const errorText = await response.text();
                    throw handleStatusCodeError(
                      { statusCode: response.status, message: errorText },
                      'update team member',
                      teamId,
                      `Failed to update user ${username} in team ${teamId}: ${errorText}`,
                    );
                  }
                  const updatedTeam = await fetchTeam(teamId, 'verify team member in team');
                  const updatedMember = updatedTeam.members?.find(item => item.username === username);
                  if (!updatedMember) {
                    throw new MCPError(ErrorCode.NOT_FOUND, `User "${username}" is not a member of team ${teamId}`);
                  }
                  if (updatedMember.admin !== args.admin) {
                    throw new MCPError(
                      ErrorCode.API_ERROR,
                      `Admin status for user "${username}" did not reach the requested state`,
                    );
                  }
                  member = updatedMember;
                }

                const standardResponse = createStandardResponse(
                  'update-team-member',
                  `Admin status for user "${username}" is now ${args.admin ? 'enabled' : 'disabled'}`,
                  { member },
                  { teamId, username, admin: args.admin, changed },
                );
                return {
                  content: [{ type: 'text', text: formatAorpAsMarkdown(standardResponse) }],
                };
              }

              default:
                throw new MCPError(
                  ErrorCode.VALIDATION_ERROR,
                  `Invalid member subcommand: ${String(memberSubcommand)}`,
                );
            }
          }

          default:
            throw new MCPError(
              ErrorCode.VALIDATION_ERROR,
              `Invalid subcommand: ${String(subcommand)}`,
            );
        }
      } catch (error) {
        throw wrapToolError(error, 'vikunja_teams', `${subcommand} team`, args.id);
      }
    },
  );
}
