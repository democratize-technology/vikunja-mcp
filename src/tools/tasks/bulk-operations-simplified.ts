/**
 * Simplified bulk operations for tasks (~250 lines)
 * Consolidates BulkOperationProcessor, BulkOperationErrorHandler, BulkOperationValidator, and BatchProcessorFactory
 */

import { MCPError, ErrorCode, createStandardResponse, getClientFromContext, logger, isAuthenticationError, RETRY_CONFIG, transformApiError, handleFetchError } from '../../index';
import type { Assignee } from '../../types';
import { withRetry } from '../../utils/retry';
import { BatchProcessor } from '../../utils/performance/batch-processor';
import type { Task } from 'node-vikunja';
import { convertRepeatConfiguration, applyFieldUpdate } from './validation';
import { formatAorpAsMarkdown } from '../../utils/response-factory';
import { AUTH_ERROR_MESSAGES, REPEAT_MODE_MAP } from './constants';
import { bulkOperationValidator } from './bulk/BulkOperationValidator';
import type { BulkUpdateArgs, BulkDeleteArgs, BulkCreateArgs, BulkCreateTaskData } from './bulk/BulkOperationValidator';

// ==================== BATCH PROCESSORS ====================

const processors = {
  update: new BatchProcessor({ maxConcurrency: 5, batchSize: 10, enableMetrics: true, batchDelay: 0 }),
  delete: new BatchProcessor({ maxConcurrency: 3, batchSize: 5, enableMetrics: true, batchDelay: 100 }),
  create: new BatchProcessor({ maxConcurrency: 8, batchSize: 15, enableMetrics: true, batchDelay: 0 }),
};

// ==================== VALIDATION WRAPPERS ====================

// Re-use validation logic from BulkOperationValidator to eliminate duplication
const validateBulkUpdate = (args: BulkUpdateArgs): void => {
  bulkOperationValidator.validateBulkUpdate(args);
  bulkOperationValidator.preprocessFieldValue(args);
  bulkOperationValidator.validateFieldConstraints(args);
};

const validateBulkCreate = (args: BulkCreateArgs): void => bulkOperationValidator.validateBulkCreate(args);
const validateBulkDelete = (args: BulkDeleteArgs): void => bulkOperationValidator.validateBulkDelete(args);

// Re-export types for backward compatibility
export type { BulkUpdateArgs, BulkDeleteArgs, BulkCreateArgs, BulkCreateTaskData };

// ==================== RESPONSE HELPERS ====================

interface SuccessResponse {
  content: Array<{ type: 'text'; text: string }>;
}

const successResponse = (op: string, msg: string, tasks: Task[], meta: Record<string, unknown>): SuccessResponse => ({
  content: [{ type: 'text' as const, text: formatAorpAsMarkdown(createStandardResponse(op, msg, { tasks }, { timestamp: new Date().toISOString(), ...meta })) }]
});

// ==================== BULK UPDATE ====================

/**
 * The bulk fields that map one-to-one onto a Vikunja task column, so POST /tasks/bulk can
 * write them. `assignees` and `labels` are not columns and go through their own endpoints.
 */
const COLUMN_FIELDS = ['done', 'priority', 'due_date', 'project_id', 'repeat_after', 'repeat_mode'];

/**
 * Does the stored task actually carry the value the caller asked for?
 *
 * The comparison is the whole point of the read-back, so it has to be honest about the two
 * cases where the stored form differs from what was sent: the server normalises dates, and
 * assignees and labels are not columns and cannot be compared this way at all.
 */
function fieldMatches(task: Task | undefined | null, field: string, value: unknown): boolean {
  if (!task) return false;
  const stored = (task as unknown as Record<string, unknown>)[field];

  if (field === 'due_date') {
    if (typeof stored !== 'string' || typeof value !== 'string') return false;
    const a = new Date(stored).getTime();
    const b = new Date(value).getTime();
    return Number.isNaN(a) || Number.isNaN(b) ? stored === value : a === b;
  }

  return stored === value;
}

export async function bulkUpdateTasks(args: BulkUpdateArgs): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  try {
    validateBulkUpdate(args);
    // Validation ensures taskIds exists
    const taskIds = args.taskIds ?? [];
    const client = await getClientFromContext();

    if (!args.field) throw new MCPError(ErrorCode.VALIDATION_ERROR, 'Field required');
    const field = args.field;
    let value = args.value;
    if (field === 'repeat_mode' && typeof value === 'string') {
      value = REPEAT_MODE_MAP[value] ?? value;
    }

    // Writes each task one at a time, reading it first so the whole object goes back.
    // POST /tasks/{id} replaces every mutable column, so a partial body clears the rest.
    const updateEachTask = async (): Promise<void> => {
      const updateResult = await processors.update.processBatches(taskIds, async (taskId) => {
        const current = await client.tasks.getTask(taskId);
        const update = applyFieldUpdate({ ...current }, field, value);

        const updated = await client.tasks.updateTask(taskId, update);

        if (field === 'assignees' && Array.isArray(value)) {
          const currentAssignees = (await client.tasks.getTask(taskId)).assignees?.map((a: Assignee) => a.id) || [];
          if (value.length > 0) {
            try {
              await withRetry(() => client.tasks.bulkAssignUsersToTask(taskId, { user_ids: value as number[] }), { ...RETRY_CONFIG.AUTH_ERRORS, shouldRetry: isAuthenticationError });
            } catch (assigneeError) {
              if (isAuthenticationError(assigneeError)) throw new MCPError(ErrorCode.API_ERROR, 'Assignee operations may have authentication issues');
              throw assigneeError;
            }
          }
          for (const userId of currentAssignees) {
            try { await withRetry(() => client.tasks.removeUserFromTask(taskId, userId), { ...RETRY_CONFIG.AUTH_ERRORS, shouldRetry: isAuthenticationError }); }
            catch (e) { if (isAuthenticationError(e)) throw new MCPError(ErrorCode.API_ERROR, `${AUTH_ERROR_MESSAGES.ASSIGNEE_REMOVE_PARTIAL} (Retried ${RETRY_CONFIG.AUTH_ERRORS.maxRetries} times)`); throw e; }
          }
        }
        if (field === 'labels' && Array.isArray(value)) {
          await withRetry(() => client.tasks.updateTaskLabels(taskId, { label_ids: value as number[] }), { ...RETRY_CONFIG.AUTH_ERRORS, shouldRetry: isAuthenticationError });
        }
        return updated;
      });

      if (updateResult.failed.length > 0 && updateResult.successful.length === 0) {
        const firstError = updateResult.failed[0]?.error;
        // Preserve MCPError instances with auth messages
        if (firstError instanceof MCPError && firstError.message.includes('authentication')) throw firstError;
        throw new MCPError(ErrorCode.API_ERROR, `Bulk update failed. Could not update any tasks. Failed IDs: ${updateResult.failed.map(f => f.originalItem).join(', ')}`);
      }
    };

    if (COLUMN_FIELDS.includes(field)) {
      // POST /tasks/bulk writes only the columns named in `fields`, reading each one from
      // `values`. When `fields` is empty the server falls back to writing every mutable column
      // from `values`, so a payload without it erases title, description, done, due_date,
      // priority, hex_color and percent_done on every task in the list.
      //
      // node-vikunja's TaskBulkOperation type says {task_ids, field, value}, which the server
      // does not read at all. The cast is deliberate: the type is wrong, not the payload.
      const bulkOp = {
        task_ids: taskIds,
        fields: [field],
        values: { [field]: value },
      } as unknown as Parameters<typeof client.tasks.bulkUpdateTasks>[0];

      try {
        await client.tasks.bulkUpdateTasks(bulkOp);
      } catch (bulkError) {
        logger.warn('Bulk endpoint failed, updating each task instead', { error: (bulkError as Error).message });
        await updateEachTask();
      }
    } else {
      // assignees and labels are not task columns; they have their own endpoints.
      await updateEachTask();
    }

    // Read every task back and compare. The response is not evidence: the malformed payload
    // this fix replaces returned a success line and an array of tasks while writing nothing the
    // caller asked for and clearing everything they did not name.
    const verification = await processors.update.processBatches(taskIds, async (id) => ({
      id,
      task: await client.tasks.getTask(id),
    }));

    if (verification.failed.length > 0) {
      const unreadable = verification.failed.map(f => f.originalItem).join(', ');
      throw new MCPError(
        ErrorCode.API_ERROR,
        `Bulk update could not be verified. These tasks could not be read back, so whether they were updated is unknown: ${unreadable}`,
      );
    }

    // assignees and labels live in their own tables and are not comparable this way, so the
    // read-back proves nothing for them. Say so in the metadata rather than imply otherwise.
    const verifiable = COLUMN_FIELDS.includes(field);
    if (verifiable) {
      const notApplied = verification.successful
        .filter(read => !fieldMatches(read.task, field, value))
        .map(read => read.id);

      if (notApplied.length > 0) {
        throw new MCPError(
          ErrorCode.API_ERROR,
          `Bulk update reported success but ${notApplied.length} of ${taskIds.length} tasks did not take ${field}. Task IDs still unchanged: ${notApplied.join(', ')}`,
        );
      }
    }

    const updatedTasks = verification.successful.map(read => read.task).filter(Boolean);

    return successResponse('update-task', `Successfully updated ${verification.successful.length} tasks`, updatedTasks, {
      count: verification.successful.length,
      affectedFields: [field],
      verifiedByReadBack: verifiable,
    });
  } catch (error) {
    if (error instanceof MCPError) throw error;
    if (error instanceof Error && (error.message.includes('fetch failed') || error.message.includes('ECONNREFUSED') || error.message.includes('ENOTFOUND'))) throw handleFetchError(error, 'bulk update tasks');
    throw transformApiError(error, 'Failed to bulk update tasks');
  }
}

// ==================== BULK DELETE ====================

export async function bulkDeleteTasks(args: BulkDeleteArgs): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  try {
    validateBulkDelete(args);
    // Validation ensures taskIds exists
    const taskIds = args.taskIds ?? [];
    const client = await getClientFromContext();

    const fetchResult = await processors.delete.processBatches(taskIds, async (id) => await client.tasks.getTask(id));
    const deletionResult = await processors.delete.processBatches(taskIds, async (id) => { await client.tasks.deleteTask(id); return { taskId: id, deleted: true }; });

    if (deletionResult.failed.length > 0) {
      const failedIds = deletionResult.failed.map(f => f.originalItem);
      if (deletionResult.successful.length > 0) {
        return successResponse('delete-task', `Bulk delete partially completed. Successfully deleted ${deletionResult.successful.length} tasks. Failed to delete task IDs: ${failedIds.join(', ')}`, [], {
          count: deletionResult.successful.length, failedCount: deletionResult.failed.length, failedIds, previousState: fetchResult.successful, success: false,
        });
      }
      throw new MCPError(ErrorCode.API_ERROR, `Bulk delete failed. Could not delete any tasks. Failed IDs: ${failedIds.join(', ')}`);
    }

    return successResponse('delete-task', `Successfully deleted ${taskIds.length} tasks`, [], { count: taskIds.length, deletedTaskIds: taskIds, previousState: fetchResult.successful });
  } catch (error) {
    if (error instanceof MCPError) throw error;
    if (error instanceof Error && (error.message.includes('fetch failed') || error.message.includes('ECONNREFUSED') || error.message.includes('ENOTFOUND'))) throw handleFetchError(error, 'bulk delete tasks');
    throw transformApiError(error, 'Failed to bulk delete tasks');
  }
}

// ==================== BULK CREATE ====================

export async function bulkCreateTasks(args: BulkCreateArgs): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  try {
    validateBulkCreate(args);
  } catch (error) {
    // Preserve validation errors
    if (error instanceof MCPError) throw error;
    throw error;
  }

  try {
    const client = await getClientFromContext();
    // Validation ensures projectId and tasks exist
    const projectId = args.projectId ?? 0;
    const tasks = args.tasks ?? [];

    const creationResult = await processors.create.processBatches(
      tasks.map((_, i) => i),
      async (index) => {
        const t = tasks[index];
        if (!t) throw new Error(`Task data at index ${index} is undefined`);

        const newTask: Task = { title: t.title, project_id: projectId };
        if (t.description !== undefined) newTask.description = t.description;
        if (t.dueDate !== undefined) newTask.due_date = t.dueDate;
        if (t.priority !== undefined) newTask.priority = t.priority;
        if (t.repeatAfter !== undefined || t.repeatMode !== undefined) {
          const rc = convertRepeatConfiguration(t.repeatAfter, t.repeatMode);
          if (rc.repeat_after !== undefined) newTask.repeat_after = rc.repeat_after;
          if (rc.repeat_mode !== undefined) (newTask as Record<string, unknown>).repeat_mode = rc.repeat_mode;
        }

        const created = await client.tasks.createTask(projectId, newTask);
        if (!created.id) return created;

        // Narrow type - id is guaranteed to exist after early return
        const createdId = created.id;

        try {
          const labels = t.labels;
          if (labels && labels.length > 0) await withRetry(() => client.tasks.updateTaskLabels(createdId, { label_ids: labels }), { maxRetries: RETRY_CONFIG.AUTH_ERRORS.maxRetries ?? 3, timeout: (RETRY_CONFIG.AUTH_ERRORS.initialDelay ?? 1000) + (RETRY_CONFIG.AUTH_ERRORS.maxDelay ?? 10000), shouldRetry: isAuthenticationError });
          const assignees = t.assignees;
          if (assignees && assignees.length > 0) {
            try {
              await withRetry(() => client.tasks.bulkAssignUsersToTask(createdId, { user_ids: assignees }), { maxRetries: RETRY_CONFIG.AUTH_ERRORS.maxRetries ?? 3, timeout: (RETRY_CONFIG.AUTH_ERRORS.initialDelay ?? 1000) + (RETRY_CONFIG.AUTH_ERRORS.maxDelay ?? 10000), shouldRetry: isAuthenticationError });
            } catch (assigneeError) {
              if (isAuthenticationError(assigneeError)) {
                throw new MCPError(ErrorCode.API_ERROR, 'Assignee operations may have authentication issues');
              }
              // Wrap assignee errors to distinguish from createTask errors
              if (assigneeError instanceof Error) {
                const wrappedError = new MCPError(ErrorCode.API_ERROR, assigneeError.message);
                (wrappedError as unknown as Record<string, unknown>).isLabelAssigneeError = true;
                throw wrappedError;
              }
              throw assigneeError;
            }
          }
          return await client.tasks.getTask(createdId);
        } catch (updateError) {
          // Clean up the created task since labels/assignees failed
          try { await client.tasks.deleteTask(createdId); } catch (deleteError) { logger.error('Cleanup failed', deleteError); }
          // Wrap label errors to distinguish from createTask errors
          if (updateError instanceof Error && !(updateError instanceof MCPError)) {
            const wrappedError = new MCPError(ErrorCode.API_ERROR, updateError.message);
            (wrappedError as unknown as Record<string, unknown>).isLabelAssigneeError = true;
            throw wrappedError;
          }
          throw updateError;
        }
      }
    );

    const failedTasks = creationResult.failed.map(f => ({ index: f.originalItem as number, error: f.error instanceof Error ? f.error.message : String(f.error) }));
    if (failedTasks.length > 0 && creationResult.successful.length === 0) {
      const firstError = creationResult.failed[0]?.error;
      // Preserve MCPError instances with auth messages or label/assignee marker
      if (firstError instanceof MCPError && (firstError.message.includes('authentication') || (firstError as unknown as Record<string, unknown>).isLabelAssigneeError === true)) throw firstError;
      // Transform all other errors (including API errors) into generic bulk create error
      throw new MCPError(ErrorCode.API_ERROR, `Bulk create failed. Could not create any tasks`);
    }

    return successResponse('create-tasks', failedTasks.length > 0 ? `Bulk create partially completed. Successfully created ${creationResult.successful.length} tasks, ${failedTasks.length} failed.` : `Successfully created ${creationResult.successful.length} tasks`, creationResult.successful, {
      count: creationResult.successful.length, success: failedTasks.length === 0, ...(failedTasks.length > 0 && { failedCount: failedTasks.length, failures: failedTasks }),
    });
  } catch (error) {
    // Preserve MCPError instances from validation
    if (error instanceof MCPError) throw error;
    // Preserve fetch/connection errors
    if (error instanceof Error && (error.message.includes('fetch failed') || error.message.includes('ECONNREFUSED') || error.message.includes('ENOTFOUND'))) {
      throw handleFetchError(error, 'bulk create tasks');
    }
    // Transform all other errors into generic bulk create error
    throw new MCPError(ErrorCode.API_ERROR, 'Bulk create failed. Could not create any tasks');
  }
}
