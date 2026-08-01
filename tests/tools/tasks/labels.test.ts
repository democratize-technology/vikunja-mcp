import { applyLabels, removeLabels, listTaskLabels } from '../../../src/tools/tasks/labels';
import { getClientFromContext } from '../../../src/client';
import { MCPError, ErrorCode } from '../../../src/types/index';

// Mock the client
jest.mock('../../../src/client');

// Mock withRetry to call the operation directly without circuit breaker caching
jest.mock('../../../src/utils/retry', () => ({
  ...jest.requireActual('../../../src/utils/retry'),
  withRetry: async <T>(operation: () => Promise<T>) => operation(),
}));
const mockGetClientFromContext = jest.mocked(getClientFromContext);

describe('Label operations', () => {
  const mockClient = {
    tasks: {
      addLabelToTask: jest.fn(),
      removeLabelFromTask: jest.fn(),
      getTask: jest.fn(),
    },
  };

  beforeEach(() => {
    // Use resetAllMocks to also reset mock implementations (not just call history)
    jest.resetAllMocks();
    mockGetClientFromContext.mockResolvedValue(mockClient as any);
  });

  describe('applyLabels', () => {
    it('should apply labels to a task successfully', async () => {
      // FORK 2026-08-01: `applyLabels` lee primero las etiquetas actuales para pedir solo
      // las que falten, así que el mock tiene que devolver el estado ANTES (sin la
      // etiqueta) y solo después el estado ya con ella. El mock anterior devolvía siempre
      // la tarea CON la etiqueta puesta, lo que ahora significa «ya está» y por tanto
      // no hay nada que añadir.
      mockClient.tasks.addLabelToTask.mockResolvedValue({});
      mockClient.tasks.getTask
        .mockResolvedValueOnce({ id: 1, title: 'Test Task', labels: [] })
        .mockResolvedValue({
          id: 1,
          title: 'Test Task',
          labels: [{ id: 1, title: 'research', hex_color: '3498db' }],
        });

      const result = await applyLabels({ id: 1, labels: [1] });

      expect(mockClient.tasks.addLabelToTask).toHaveBeenCalledWith(1, {
        task_id: 1,
        label_id: 1,
      });
      expect(mockClient.tasks.getTask).toHaveBeenCalledWith(1);
      expect(result.content[0].text).toContain('Label applied to task successfully');
    });

    it('no vuelve a pedir una etiqueta que la tarea YA tiene (y no falla por ello)', async () => {
      // Antes se pedía a ciegas: Vikunja devuelve 400 «This label already exists on the
      // task» y el bucle lanzaba, así que `apply-label [2,4]` con la 2 ya puesta abortaba
      // y la 4 no se aplicaba nunca. Reproducido contra v2.4.0 el 2026-08-01.
      mockClient.tasks.addLabelToTask.mockResolvedValue({});
      mockClient.tasks.getTask.mockResolvedValue({
        id: 1,
        title: 'Test Task',
        labels: [{ id: 2, title: 'en-curso' }],
      });

      await expect(applyLabels({ id: 1, labels: [2, 4] })).resolves.toBeDefined();

      // Solo se pide la que faltaba…
      expect(mockClient.tasks.addLabelToTask).toHaveBeenCalledTimes(1);
      expect(mockClient.tasks.addLabelToTask).toHaveBeenCalledWith(1, { task_id: 1, label_id: 4 });
    });

    it('should throw error if task id is missing', async () => {
      await expect(applyLabels({ labels: [1] })).rejects.toThrow(MCPError);
    });

    it('should throw error if labels array is empty', async () => {
      await expect(applyLabels({ id: 1, labels: [] })).rejects.toThrow(MCPError);
    });

    it('should handle multiple labels', async () => {
      const mockTask = { id: 1, title: 'Test Task', labels: [] };
      mockClient.tasks.addLabelToTask.mockResolvedValue({});
      mockClient.tasks.getTask.mockResolvedValue(mockTask);

      const result = await applyLabels({ id: 1, labels: [1, 2] });

      expect(mockClient.tasks.addLabelToTask).toHaveBeenCalledTimes(2);
      expect(result.content[0].text).toContain('Labels applied to task successfully');
    });

    it('should handle API errors gracefully', async () => {
      mockClient.tasks.addLabelToTask.mockRejectedValue(new Error('API Error'));

      await expect(applyLabels({ id: 1, labels: [1] })).rejects.toThrow(MCPError);
    });
  });

  describe('removeLabels', () => {
    it('should remove labels from a task successfully', async () => {
      const mockTask = { id: 1, title: 'Test Task', labels: null };
      mockClient.tasks.removeLabelFromTask.mockResolvedValue({});
      mockClient.tasks.getTask.mockResolvedValue(mockTask);

      const result = await removeLabels({ id: 1, labels: [1] });

      expect(mockClient.tasks.removeLabelFromTask).toHaveBeenCalledWith(1, 1);
      expect(result.content[0].text).toContain('Label removed from task successfully');
    });

    it('should throw error if task id is missing', async () => {
      await expect(removeLabels({ labels: [1] })).rejects.toThrow(MCPError);
    });

    it('should throw error if labels array is empty', async () => {
      await expect(removeLabels({ id: 1, labels: [] })).rejects.toThrow(MCPError);
    });

    it('should handle multiple labels removal', async () => {
      const mockTask = { id: 1, title: 'Test Task', labels: null };
      mockClient.tasks.removeLabelFromTask.mockResolvedValue({});
      mockClient.tasks.getTask.mockResolvedValue(mockTask);

      const result = await removeLabels({ id: 1, labels: [1, 2] });

      expect(mockClient.tasks.removeLabelFromTask).toHaveBeenCalledTimes(2);
      expect(result.content[0].text).toContain('Labels removed from task successfully');
    });
  });

  describe('listTaskLabels', () => {
    it('should list labels for a task successfully', async () => {
      const mockTask = {
        id: 1,
        title: 'Test Task',
        labels: [{ id: 1, title: 'research', hex_color: '3498db' }],
      };
      mockClient.tasks.getTask.mockResolvedValue(mockTask);

      const result = await listTaskLabels({ id: 1 });

      expect(mockClient.tasks.getTask).toHaveBeenCalledWith(1);
      expect(result.content[0].text).toContain('Task has 1 label(s)');
    });

    it('should throw error if task id is missing', async () => {
      await expect(listTaskLabels({})).rejects.toThrow(MCPError);
    });

    it('should handle task with no labels', async () => {
      const mockTask = { id: 1, title: 'Test Task', labels: [] };
      mockClient.tasks.getTask.mockResolvedValue(mockTask);

      const result = await listTaskLabels({ id: 1 });

      expect(result.content[0].text).toContain('Task has 0 label(s)');
    });

    it('should handle undefined task id', async () => {
      await expect(listTaskLabels({ id: undefined })).rejects.toThrow(MCPError);
    });
  });
});