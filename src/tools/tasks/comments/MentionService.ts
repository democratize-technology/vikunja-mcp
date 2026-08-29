/**
 * Mention service
 *
 * Vikunja stores a mention as an empty custom element carrying the identity in its attributes:
 *
 *   <mention-user data-id="jonisousa" data-label="Joni Sousa" data-mention-suggestion-char="@">
 *   </mention-user>
 *
 * The notifier reads that element. Plain "@username" is prose to it, accepted without complaint
 * and delivered to nobody, so callers name the users they mean and this builds the markup.
 */

import { MCPError, ErrorCode } from '../../../types';
import { getClientFromContext } from '../../../client';

interface ProjectUser {
  id?: number;
  username?: string;
  name?: string;
}

/** Attribute values go inside double quotes, so the five XML entities have to be escaped. */
function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The users who can read a project, its own shares plus every share it inherits.
 *
 * Vikunja cascades a share down to child projects, but /projects/{id}/users lists only the shares
 * made on that project. Checking the task's project alone would refuse every valid mention on a
 * nested board, where the share usually sits on the parent.
 */
async function usersWhoCanRead(
  client: Awaited<ReturnType<typeof getClientFromContext>>,
  projectId: number,
): Promise<ProjectUser[]> {
  const found = new Map<string, ProjectUser>();
  const visited = new Set<number>();
  let current: number | undefined = projectId;

  while (typeof current === 'number' && current > 0 && !visited.has(current)) {
    visited.add(current);

    try {
      const shares = (await client.projects.getProjectUsers(current)) as unknown as ProjectUser[];
      for (const user of shares ?? []) {
        if (user.username && !found.has(user.username)) found.set(user.username, user);
      }
    } catch {
      // A project whose shares cannot be read contributes nobody. It must not end the walk,
      // because the share that matters may be further up.
    }

    const project = (await client.projects.getProject(current)) as { parent_project_id?: number } | undefined;
    current = project?.parent_project_id;
  }

  return [...found.values()];
}

export function buildMentionElement(username: string, label: string): string {
  return (
    `<mention-user data-id="${escapeAttribute(username)}" ` +
    `data-label="${escapeAttribute(label)}" ` +
    `data-mention-suggestion-char="@"></mention-user>`
  );
}

/**
 * Replaces each "@username" in the comment with the element Vikunja notifies on.
 *
 * Every failure here is loud on purpose. A mention that silently does nothing is the fault this
 * exists to close, so an unknown username and an unnamed user both stop the comment being posted
 * rather than posting one that reaches nobody.
 */
export async function applyMentions(
  taskId: number,
  commentText: string,
  mentions: string[],
): Promise<string> {
  if (mentions.length === 0) return commentText;

  const client = await getClientFromContext();

  const task = await client.tasks.getTask(taskId);
  const projectId = task?.project_id;
  if (typeof projectId !== 'number') {
    throw new MCPError(
      ErrorCode.API_ERROR,
      `Cannot resolve mentions: task ${taskId} did not come back with a project, and mentions are checked against the users who can read the project.`,
    );
  }

  const candidates = await usersWhoCanRead(client, projectId);

  let result = commentText;

  for (const username of mentions) {
    // Only an exact username is the person the caller named. A substring match would put the
    // wrong person's name in the comment, which is worse than refusing.
    const user = candidates.find((candidate) => candidate.username === username);

    if (!user) {
      const offered = candidates
        .map((candidate) => candidate.username)
        .filter(Boolean)
        .join(', ');
      throw new MCPError(
        ErrorCode.VALIDATION_ERROR,
        `Cannot mention "${username}": no user with that exact username can read project ${projectId}.` +
          (offered ? ` The users who can are: ${offered}.` : ''),
      );
    }

    const token = new RegExp(`@${escapeForRegExp(username)}\\b`, 'g');
    if (!token.test(result)) {
      throw new MCPError(
        ErrorCode.VALIDATION_ERROR,
        `Cannot mention "${username}": the comment does not contain @${username}, and a mention is only delivered where it appears in the text.`,
      );
    }

    result = result.replace(
      new RegExp(`@${escapeForRegExp(username)}\\b`, 'g'),
      buildMentionElement(username, user.name || username),
    );
  }

  return result;
}
