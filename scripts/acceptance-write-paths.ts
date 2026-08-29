/**
 * Acceptance checks for the write paths, run against a live Vikunja instance.
 *
 * Every check reads the object back and compares it. A success message is not the test here,
 * because a success message is what all of these faults produced while doing nothing, or while
 * destroying the fields the caller had not named.
 *
 * Usage:
 *   VIKUNJA_URL=https://your-instance/api/v1 VIKUNJA_API_TOKEN=tk_... npx tsx scripts/acceptance-write-paths.ts
 *
 * It creates two throwaway projects, works only inside them, and deletes them at the end. It
 * never touches anything else.
 */

import { AuthManager } from '../src/auth/AuthManager';
import { createVikunjaClientFactory, setGlobalClientFactory, getClientFromContext } from '../src/client';
import { updateTask } from '../src/tools/tasks/crud';
import { bulkUpdateTasks } from '../src/tools/tasks/bulk-operations';
import { createProject, updateProject, deleteProject } from '../src/tools/projects/crud';
import { handleComment } from '../src/tools/tasks/comments';

const url = process.env.VIKUNJA_URL;
const token = process.env.VIKUNJA_API_TOKEN;

if (!url || !token) {
  console.error('Set VIKUNJA_URL and VIKUNJA_API_TOKEN.');
  process.exit(2);
}

const results: Array<{ name: string; passed: boolean; detail: string }> = [];

function check(name: string, passed: boolean, detail: string): void {
  results.push({ name, passed, detail });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}\n      ${detail}`);
}

async function main(): Promise<void> {
  const authManager = new AuthManager();
  authManager.connect(url as string, token as string);
  const factory = await createVikunjaClientFactory(authManager);
  if (factory) await setGlobalClientFactory(factory);

  const client = await getClientFromContext();

  const stamp = process.env.ACCEPTANCE_STAMP ?? String(process.pid);
  const sourceTitle = `ZZ acceptance source ${stamp}`;
  const targetTitle = `ZZ acceptance target ${stamp}`;

  // Check 5 needs a project the mentioned user can read, and a Vikunja share usually sits on a
  // parent rather than on the board itself, so the scratch projects can be created under one.
  const parentRaw = process.env.ACCEPTANCE_PARENT_PROJECT_ID;
  const parent = parentRaw ? Number(parentRaw) : undefined;
  const parentArg = parent ? { parentProjectId: parent } : {};

  await createProject({ title: sourceTitle, hexColor: '#ff8800', ...parentArg });
  await createProject({ title: targetTitle, hexColor: '#0088ff', ...parentArg });

  const projects = (await client.projects.getProjects({ per_page: 1000 })) as unknown as Array<{
    id: number;
    title: string;
  }>;
  const source = projects.find((p) => p.title === sourceTitle);
  const target = projects.find((p) => p.title === targetTitle);
  if (!source || !target) throw new Error('Could not find the projects just created.');

  const made: number[] = [];
  for (let i = 1; i <= 6; i++) {
    const task = await client.tasks.createTask(source.id, {
      title: `Acceptance ${i}`,
      description: `DESC-${i}`,
      project_id: source.id,
    } as never);
    made.push(task.id as number);
  }
  // One task starts done, so a reset of the done flag has something to show.
  const doneTask = made[0] as number;
  const current = await client.tasks.getTask(doneTask);
  await client.tasks.updateTask(doneTask, { ...current, done: true } as never);

  // 1. Move a task between two projects through update. Re-read it.
  const single = made[1] as number;
  await updateTask({ id: single, projectId: target.id });
  const movedSingle = await client.tasks.getTask(single);
  check(
    '1. update moves a task between projects',
    movedSingle.project_id === target.id,
    `task ${single} project_id is ${movedSingle.project_id}, expected ${target.id}`,
  );

  // 2. Move five tasks in one bulk-update. Re-list both projects.
  const five = made.slice(1, 6);
  await bulkUpdateTasks({ taskIds: five, field: 'project_id', value: target.id });
  const inTarget = await Promise.all(five.map((id) => client.tasks.getTask(id)));
  const movedCount = inTarget.filter((t) => t.project_id === target.id).length;
  check(
    '2. bulk-update moves every task it was given',
    movedCount === five.length,
    `${movedCount} of ${five.length} tasks are in project ${target.id}`,
  );

  // 3. After a move, description and done survive.
  const descriptionsKept = inTarget.filter((t) => (t.description ?? '') !== '').length;
  check(
    '3a. a move leaves descriptions intact',
    descriptionsKept === five.length,
    `${descriptionsKept} of ${five.length} tasks still have a description`,
  );

  const doneAfter = await client.tasks.getTask(doneTask);
  await bulkUpdateTasks({ taskIds: [doneTask], field: 'priority', value: 4 });
  const doneAfterBulk = await client.tasks.getTask(doneTask);
  check(
    '3b. a bulk write leaves the done flag intact',
    doneAfter.done === true && doneAfterBulk.done === true,
    `done was ${doneAfter.done} before and is ${doneAfterBulk.done} after`,
  );

  // 4. Rename a project. Colour and position intact.
  const beforeRename = await client.projects.getProject(source.id);
  await updateProject({ id: source.id, title: `${sourceTitle} renamed` });
  const afterRename = await client.projects.getProject(source.id);
  check(
    '4. a rename leaves colour and position intact',
    afterRename.hex_color === beforeRename.hex_color &&
      (afterRename as { position?: number }).position === (beforeRename as { position?: number }).position,
    `hex_color ${beforeRename.hex_color} -> ${afterRename.hex_color}, ` +
      `position ${(beforeRename as { position?: number }).position} -> ${(afterRename as { position?: number }).position}`,
  );

  // 5 and 6. Mentions. 6 must fail loudly; 5 needs a human to confirm the notification arrived.
  const mentionUser = process.env.ACCEPTANCE_MENTION_USERNAME;
  if (mentionUser) {
    try {
      await handleComment({
        id: single,
        comment: `Acceptance check for @${mentionUser}.`,
        mentions: [mentionUser],
      });
      const comments = (await client.tasks.getTaskComments(single)) as unknown as Array<{ comment: string }>;
      const posted = comments.some((c) => c.comment.includes(`data-id="${mentionUser}"`));
      check(
        '5. a mention is posted as the element Vikunja notifies on',
        posted,
        posted
          ? `comment on task ${single} carries the mention element; check the bell for ${mentionUser} to confirm delivery`
          : 'no comment carrying a mention element was found',
      );
    } catch (error) {
      check('5. a mention is posted as the element Vikunja notifies on', false, String(error));
    }
  } else {
    console.log('SKIP  5. set ACCEPTANCE_MENTION_USERNAME to a username that can read the project');
  }

  let refused = false;
  let refusal = '';
  try {
    await handleComment({
      id: single,
      comment: 'Acceptance check for @nosuchuser-hnd040.',
      mentions: ['nosuchuser-hnd040'],
    });
  } catch (error) {
    refused = true;
    refusal = error instanceof Error ? error.message : String(error);
  }
  check('6. an unknown username is refused rather than accepted', refused, refusal || 'the call was accepted');

  await deleteProject({ id: source.id });
  await deleteProject({ id: target.id });
  console.log(`\nCleaned up projects ${source.id} and ${target.id}.`);

  const failed = results.filter((r) => !r.passed);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
