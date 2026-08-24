import { describe, expect, it } from '@jest/globals';
import { normalizeBulkCreateTasks } from '../../src/tools/task-bulk';

describe('Task bulk tool contract', () => {
  it('preserves due and recurrence fields in the camelCase bulk contract', () => {
    expect(normalizeBulkCreateTasks([
      {
        title: 'Recurring task',
        dueDate: '2026-09-01T00:00:00Z',
        repeatAfter: 2,
        repeatMode: 'month',
      },
    ])).toEqual([
      {
        title: 'Recurring task',
        dueDate: '2026-09-01T00:00:00Z',
        repeatAfter: 2,
        repeatMode: 'month',
      },
    ]);
  });
});
