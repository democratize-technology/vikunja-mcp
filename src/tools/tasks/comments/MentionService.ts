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

  let result = commentText;

  for (const username of mentions) {
    const candidates = (await client.projects.getProjectUsers(projectId, {
      s: username,
    })) as unknown as ProjectUser[];

    // Vikunja's search is a substring match, so "joni" comes back carrying "jonisousa".
    // Only an exact username is the person the caller named.
    const user = (candidates ?? []).find((candidate) => candidate.username === username);

    if (!user) {
      const offered = (candidates ?? [])
        .map((candidate) => candidate.username)
        .filter(Boolean)
        .join(', ');
      throw new MCPError(
        ErrorCode.VALIDATION_ERROR,
        `Cannot mention "${username}": no user with that exact username can read project ${projectId}.` +
          (offered ? ` The project search returned: ${offered}.` : ''),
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
