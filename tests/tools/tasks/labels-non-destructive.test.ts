/**
 * 🔴 REGRESIÓN — Las etiquetas NUNCA se pierden al actualizar una tarea (FORK 2026-08-01)
 *
 * Escenario REAL que rompía (tarea 331 del Vikunja de Mario, servidor v2.4.0):
 * la tarea tenía `en-curso`(2) y `decide-mario`(4); se pidió por el MCP
 *   vikunja_task_crud { operation:"update", id:331, title:"…", labels:[3] }
 * y la tarea quedó con CERO etiquetas: se perdieron las dos que tenía y tampoco se aplicó
 * la pedida (3). La respuesta fue «✅ Success».
 *
 * Causa doble:
 *  1. `updateTaskLabels` mandaba el conjunto pedido como REEMPLAZO del existente.
 *  2. Ese endpoint bulk (`POST /tasks/{id}/labels/bulk`) recibe `{label_ids:[…]}`, que
 *     Vikunja no reconoce → lo interpreta como «lista vacía» → borra todo y no añade nada.
 *
 * Estos tests emulan ese servidor: `updateTaskLabels` DESTRUYE (como en producción) y
 * `addLabelToTask` (`PUT /tasks/{id}/labels`, 201) añade de verdad. Si alguien vuelve al
 * bulk o a la semántica de reemplazo, el conjunto final deja de ser la unión y fallan.
 */

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { updateTask } from '../../../src/tools/tasks/crud/TaskUpdateService';
import { bulkUpdateTasks } from '../../../src/tools/tasks/bulk-operations';
import { getClientFromContext } from '../../../src/client';
import { isAuthenticationError } from '../../../src/utils/auth-error-handler';
import { withRetry } from '../../../src/utils/retry';

jest.mock('../../../src/client');
jest.mock('../../../src/utils/auth-error-handler');
jest.mock('../../../src/utils/retry');
jest.mock('../../../src/utils/logger');

describe('Etiquetas: la actualización SUMA, nunca resta (incidente tarea 331)', () => {
  /** Estado de etiquetas del "servidor", por id de tarea. */
  let serverLabels: Map<number, number[]>;

  const mockClient = {
    tasks: {
      getTask: jest.fn(),
      updateTask: jest.fn(),
      bulkUpdateTasks: jest.fn(),
      addLabelToTask: jest.fn(),
      removeLabelFromTask: jest.fn(),
      updateTaskLabels: jest.fn(),
      bulkAssignUsersToTask: jest.fn(),
      removeUserFromTask: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    serverLabels = new Map<number, number[]>();

    (getClientFromContext as jest.Mock).mockResolvedValue(mockClient);
    (isAuthenticationError as jest.Mock).mockReturnValue(false);
    // withRetry sin temporizadores ni circuit breaker: aquí se prueba la semántica.
    (withRetry as jest.Mock).mockImplementation((fn: () => Promise<unknown>) => fn());

    mockClient.tasks.getTask.mockImplementation(async (id: number) => ({
      id,
      title: `Tarea ${id}`,
      project_id: 1,
      done: false,
      labels: (serverLabels.get(id) ?? []).map((labelId) => ({
        id: labelId,
        title: `label-${labelId}`,
      })),
    }));

    mockClient.tasks.updateTask.mockImplementation(async (id: number, data: unknown) => ({
      ...(data as Record<string, unknown>),
      id,
    }));

    // PUT /tasks/{id}/labels — el individual, el que funciona (201).
    mockClient.tasks.addLabelToTask.mockImplementation(
      async (id: number, body: { label_id: number }) => {
        const current = serverLabels.get(id) ?? [];
        if (current.includes(body.label_id)) {
          // Vikunja devuelve 400 si la etiqueta ya está puesta: reintentarla sería un error.
          throw new Error('label already exists on task');
        }
        serverLabels.set(id, [...current, body.label_id]);
        return {};
      },
    );

    // POST /tasks/{id}/labels/bulk con {label_ids} — cómo se comporta DE VERDAD el
    // servidor: descarta el campo que no conoce y deja la tarea sin ninguna etiqueta.
    mockClient.tasks.updateTaskLabels.mockImplementation(async (id: number) => {
      serverLabels.set(id, []);
      return {};
    });
  });

  it('update con labels:[3] sobre una tarea con [2,4] conserva las dos y aplica la tercera', async () => {
    serverLabels.set(331, [2, 4]);

    await updateTask({ id: 331, title: 'Protocolo multi-agente', labels: [3] });

    expect([...(serverLabels.get(331) ?? [])].sort()).toEqual([2, 3, 4]);
    // El daño venía de estos dos caminos: ninguno debe usarse ya.
    expect(mockClient.tasks.updateTaskLabels).not.toHaveBeenCalled();
    expect(mockClient.tasks.removeLabelFromTask).not.toHaveBeenCalled();
    // Solo se pide la que falta, una llamada individual.
    expect(mockClient.tasks.addLabelToTask).toHaveBeenCalledTimes(1);
    expect(mockClient.tasks.addLabelToTask).toHaveBeenCalledWith(331, {
      task_id: 331,
      label_id: 3,
    });
  });

  it('re-pedir una etiqueta que ya está puesta no la duplica ni rompe la operación', async () => {
    serverLabels.set(331, [2, 4]);

    await updateTask({ id: 331, labels: [2, 4] });

    expect([...(serverLabels.get(331) ?? [])].sort()).toEqual([2, 4]);
    expect(mockClient.tasks.addLabelToTask).not.toHaveBeenCalled();
  });

  it('un update que NO menciona labels deja las etiquetas intactas', async () => {
    serverLabels.set(331, [2, 4]);

    await updateTask({ id: 331, title: 'Solo cambio el título' });

    expect([...(serverLabels.get(331) ?? [])].sort()).toEqual([2, 4]);
    expect(mockClient.tasks.addLabelToTask).not.toHaveBeenCalled();
    expect(mockClient.tasks.updateTaskLabels).not.toHaveBeenCalled();
  });

  it('ruta MASIVA: bulk-update de labels sobre 3 tareas suma sin borrar lo que cada una tenía', async () => {
    // Cada tarea llega con etiquetas distintas: el fallo destruía las tres de golpe.
    serverLabels.set(101, [2, 4]);
    serverLabels.set(102, [4]);
    serverLabels.set(103, []);

    // El endpoint bulk de Vikunja no gestiona relaciones (labels/assignees): falla y el
    // código cae a la ruta individual, que es donde vive el arreglo.
    mockClient.tasks.bulkUpdateTasks.mockRejectedValue(new Error('bulk endpoint: invalid field'));

    await bulkUpdateTasks({ taskIds: [101, 102, 103], field: 'labels', value: [3] });

    expect([...(serverLabels.get(101) ?? [])].sort()).toEqual([2, 3, 4]);
    expect([...(serverLabels.get(102) ?? [])].sort()).toEqual([3, 4]);
    expect([...(serverLabels.get(103) ?? [])].sort()).toEqual([3]);
    expect(mockClient.tasks.updateTaskLabels).not.toHaveBeenCalled();
    expect(mockClient.tasks.removeLabelFromTask).not.toHaveBeenCalled();
    expect(mockClient.tasks.addLabelToTask).toHaveBeenCalledTimes(3);
  });
});
