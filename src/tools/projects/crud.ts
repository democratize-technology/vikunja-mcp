/**
 * Project CRUD Operations Module
 * Handles basic Create, Read, Update, Delete operations for projects
 */

import type { Project, ProjectListParams } from 'node-vikunja';
import { MCPError, ErrorCode, type CreateProjectRequest, type UpdateProjectRequest } from '../../types';
import { getClientFromContext } from '../../client';
import { transformApiError, handleStatusCodeError } from '../../utils/error-handler';
import { validateId, validateHexColor, normaliseHexColor, validateProjectData, calculateProjectDepth } from './validation';
import { createProjectResponse, createProjectListResponse } from './response-formatter';
import { formatAorpAsMarkdown } from '../../utils/response-factory';

// MCP response type
export type McpResponse = {
  content: Array<{
    type: 'text';
    text: string;
  }>;
};

// Type for API responses that may have data and total properties
interface ApiProjectResponse {
  data?: Project[];
  total?: number;
}


/**
 * Arguments for listing projects
 */
export interface ListProjectsArgs {
  page?: number;
  perPage?: number;
  search?: string;
  isArchived?: boolean;
  verbosity?: string;
  useOptimizedFormat?: boolean;
  useAorp?: boolean;
}

/**
 * Arguments for getting a project
 */
export interface GetProjectArgs {
  id: number;
  verbosity?: string;
  useOptimizedFormat?: boolean;
  useAorp?: boolean;
}

/**
 * Arguments for creating a project
 */
export interface CreateProjectArgs {
  title: string;
  description?: string;
  parentProjectId?: number;
  isArchived?: boolean;
  hexColor?: string;
  verbosity?: string;
  useOptimizedFormat?: boolean;
  useAorp?: boolean;
}

/**
 * Arguments for updating a project
 */
export interface UpdateProjectArgs {
  id: number;
  title?: string;
  description?: string;
  parentProjectId?: number;
  isArchived?: boolean;
  hexColor?: string;
  verbosity?: string;
  useOptimizedFormat?: boolean;
  useAorp?: boolean;
}

/**
 * Arguments for deleting a project
 */
export interface DeleteProjectArgs {
  id: number;
  verbosity?: string;
  useOptimizedFormat?: boolean;
  useAorp?: boolean;
}

/**
 * Arguments for archiving/unarchiving a project
 */
export interface ArchiveProjectArgs {
  id: number;
  verbosity?: string;
  useOptimizedFormat?: boolean;
  useAorp?: boolean;
}

/**
 * The project fields Vikunja writes on every update.
 *
 * UpdateProject in the API names title, is_archived, identifier, hex_color and position as the
 * columns it always writes, plus parent_project_id when it is present and description when it is
 * not empty. Anything left out of the body is therefore cleared, so every partial edit is built
 * on top of these.
 *
 * parent_project_id is deliberately absent: Vikunja only touches it when it is sent, and sending
 * it puts the call through the reparenting permission gate for no reason.
 */
function writableProjectFields(project: Project): UpdateProjectRequest {
  const data: UpdateProjectRequest = { title: project.title };
  if (project.description !== undefined) data.description = project.description;
  if (project.identifier !== undefined) data.identifier = project.identifier;
  if (project.hex_color !== undefined) data.hex_color = project.hex_color;
  if (project.position !== undefined) data.position = project.position;
  if (project.is_archived !== undefined) data.is_archived = project.is_archived;
  return data;
}

/**
 * Lists projects with pagination and filtering
 */
export async function listProjects(
  args: ListProjectsArgs
): Promise<McpResponse> {
  const { page = 1, perPage = 50, search, isArchived, verbosity, useOptimizedFormat, useAorp } = args;

  try {
    const client = await getClientFromContext();

    // Build params object, only including defined properties to satisfy exactOptionalPropertyTypes
    const params: ProjectListParams = {
      page,
      per_page: perPage,
    };

    if (search !== undefined) {
      params.s = search;
    }

    if (isArchived !== undefined) {
      params.is_archived = isArchived;
    }

    const response = await client.projects.getProjects(params);

    const apiResponse = response as ApiProjectResponse;
    const responseArray = apiResponse.data || (Array.isArray(response) ? response : [response]);
    const total = apiResponse.total || responseArray.length;

    // Build options object, only including defined properties to satisfy exactOptionalPropertyTypes
    const options: { verbosity?: string; useOptimizedFormat?: boolean; useAorp?: boolean } = {};

    if (verbosity !== undefined) {
      options.verbosity = verbosity;
    }

    if (useOptimizedFormat !== undefined) {
      options.useOptimizedFormat = useOptimizedFormat;
    }

    if (useAorp !== undefined) {
      options.useAorp = useAorp;
    }

    const result = createProjectListResponse(
      responseArray,
      page,
      Math.ceil(total / perPage),
      total,
      options
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: formatAorpAsMarkdown(result.response),
        }
      ]
    };
  } catch (error) {
    if (error instanceof MCPError) {
      throw error;
    }
    throw transformApiError(error, 'Failed to list projects');
  }
}

/**
 * Gets a single project by ID
 */
export async function getProject(
  args: GetProjectArgs
): Promise<McpResponse> {
  const { id, verbosity, useOptimizedFormat, useAorp } = args;

  try {
    validateId(id, 'project id');

    const client = await getClientFromContext();
    const project = await client.projects.getProject(id);

    const result = createProjectResponse(
      'get_project',
      `Retrieved project: ${project.title}`,
      { project },
      {},
      verbosity,
      useOptimizedFormat,
      useAorp
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: formatAorpAsMarkdown(result.response),
        }
      ]
    };
  } catch (error) {
    if (error instanceof MCPError) {
      throw error;
    }
    throw handleStatusCodeError(error, 'Failed to get project', id, `Project with ID ${id} not found`);
  }
}

/**
 * Creates a new project
 */
export async function createProject(
  args: CreateProjectArgs
): Promise<McpResponse> {
  const {
    title,
    description,
    parentProjectId,
    isArchived,
    hexColor,
    verbosity,
    useOptimizedFormat,
    useAorp
  } = args;

  try {
    // Validate input data, filter out undefined values for exactOptionalPropertyTypes
    const validationData: { title?: string; hexColor?: string; parentProjectId?: number } = {};

    if (title !== undefined) {
      validationData.title = title;
    }

    if (hexColor !== undefined) {
      validationData.hexColor = hexColor;
    }

    if (parentProjectId !== undefined) {
      validationData.parentProjectId = parentProjectId;
    }

    validateProjectData(validationData);

    const client = await getClientFromContext();

    // Get all projects to validate hierarchy if parent is specified
    let allProjects: Project[] = [];
    if (parentProjectId) {
      try {
        const allProjectsResponse = await client.projects.getProjects({ per_page: 1000 });
        const allProjectsApiData = allProjectsResponse as ApiProjectResponse;
        allProjects = allProjectsApiData.data || (Array.isArray(allProjectsResponse) ? allProjectsResponse : [allProjectsResponse]);
      } catch {
        // Continue with validation if we can't get all projects
      }

      validateProjectData({ parentProjectId }, allProjects);

      // Check depth constraints
      if (allProjects.length > 0) {
        const depth = calculateProjectDepth(parentProjectId, allProjects);
        if (depth >= 10) { // MAX_PROJECT_DEPTH
          throw new MCPError(
            ErrorCode.VALIDATION_ERROR,
            'Maximum allowed depth is 10 levels'
          );
        }
      }
    }

    // Normalize hex color if provided
    let normalizedColor = hexColor;
    if (hexColor) {
      normalizedColor = normaliseHexColor(hexColor);
    }

    // Build projectData object, only including defined properties to satisfy exactOptionalPropertyTypes
    const projectData: CreateProjectRequest = {
      title: title.trim(),
    };

    if (description !== undefined) {
      projectData.description = description?.trim() || '';
    }

    if (isArchived !== undefined) {
      projectData.is_archived = isArchived;
    }

    if (parentProjectId !== undefined) {
      projectData.parent_project_id = parentProjectId;
    }

    if (normalizedColor !== undefined) {
      projectData.hex_color = normalizedColor;
    }

    const createdProject = await client.projects.createProject(projectData as Project);

    const result = createProjectResponse(
      'create_project',
      `Project "${createdProject.title}" created successfully`,
      { project: createdProject },
      {},
      verbosity,
      useOptimizedFormat,
      useAorp
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: formatAorpAsMarkdown(result.response),
        }
      ]
    };
  } catch (error) {
    if (error instanceof MCPError) {
      throw error;
    }
    throw transformApiError(error, 'Failed to create project');
  }
}

/**
 * Updates an existing project
 */
export async function updateProject(
  args: UpdateProjectArgs
): Promise<McpResponse> {
  const {
    id,
    title,
    description,
    parentProjectId,
    isArchived,
    hexColor,
    verbosity,
    useOptimizedFormat,
    useAorp
  } = args;

  try {
    validateId(id, 'project id');

    // Check if at least one field to update is provided
    const hasUpdateFields = (
      title !== undefined ||
      description !== undefined ||
      parentProjectId !== undefined ||
      isArchived !== undefined ||
      hexColor !== undefined
    );

    if (!hasUpdateFields) {
      throw new MCPError(ErrorCode.VALIDATION_ERROR, 'No fields to update provided');
    }

    // Validate hex color early if provided
    if (hexColor !== undefined) {
      validateHexColor(hexColor);
    }

    const client = await getClientFromContext();

    // Get current project. The update is built on top of it, so a read that comes back empty
    // has to stop the write: carrying on would send a partial body and clear everything the
    // caller did not name.
    const currentProject = await client.projects.getProject(id);
    if (!currentProject) {
      throw new MCPError(ErrorCode.NOT_FOUND, `Project with ID ${id} not found`);
    }

    // Get all projects for hierarchy validation
    let allProjects: Project[] = [];
    if (parentProjectId !== undefined || (currentProject && currentProject.parent_project_id)) {
      try {
        const allProjectsResponse = await client.projects.getProjects({ per_page: 1000 });
        const allProjectsApiData = allProjectsResponse as ApiProjectResponse;
        allProjects = allProjectsApiData.data || (Array.isArray(allProjectsResponse) ? allProjectsResponse : [allProjectsResponse]);
      } catch {
        // Continue if we can't get all projects
      }
    }

    // Validate update data, filter out undefined values for exactOptionalPropertyTypes
    const validationUpdateData: { title?: string; hexColor?: string; parentProjectId?: number } = {};

    if (title !== undefined) {
      validationUpdateData.title = title;
    }

    if (hexColor !== undefined) {
      validationUpdateData.hexColor = hexColor;
    }

    // A top-level project carries parent_project_id 0, which is not an id and must not be
    // validated as one, or every update to a top-level project is rejected out of hand.
    const storedParentProjectId =
      currentProject && typeof currentProject.parent_project_id === 'number' && currentProject.parent_project_id > 0
        ? currentProject.parent_project_id
        : undefined;
    const resolvedParentProjectId = parentProjectId ?? storedParentProjectId;
    if (resolvedParentProjectId !== undefined) {
      validationUpdateData.parentProjectId = resolvedParentProjectId;
    }

    validateProjectData(validationUpdateData, allProjects);

    // Check depth constraints if parentProjectId is being updated
    if (parentProjectId !== undefined && allProjects.length > 0) {
      const depth = calculateProjectDepth(parentProjectId, allProjects);
      if (depth >= 10) { // MAX_PROJECT_DEPTH
        throw new MCPError(
          ErrorCode.VALIDATION_ERROR,
          'Maximum allowed depth is 10 levels'
        );
      }
    }

    // Vikunja's UpdateProject writes title, is_archived, identifier, hex_color and position on
    // every call, whether or not the body carried them, so anything left out is cleared. Start
    // from the stored project and override only the fields the caller named.
    //
    // parent_project_id is deliberately not seeded: Vikunja only touches it when it is present,
    // and sending it puts the call through the reparenting permission gate for no reason.
    const updateData: UpdateProjectRequest = writableProjectFields(currentProject);

    if (title !== undefined) {
      updateData.title = title.trim();
    }
    if (description !== undefined) {
      updateData.description = description.trim();
    }
    if (parentProjectId !== undefined) {
      updateData.parent_project_id = parentProjectId;
    }
    if (isArchived !== undefined) {
      updateData.is_archived = isArchived;
    }
    if (hexColor !== undefined) {
      updateData.hex_color = normaliseHexColor(hexColor);
    }

    const updatedProject = await client.projects.updateProject(id, updateData as Project);

    const result = createProjectResponse(
      'update_project',
      `Project "${updatedProject.title}" updated successfully`,
      { project: updatedProject },
      {},
      verbosity,
      useOptimizedFormat,
      useAorp
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: formatAorpAsMarkdown(result.response),
        }
      ]
    };
  } catch (error) {
    if (error instanceof MCPError) {
      throw error;
    }
    throw handleStatusCodeError(
      error,
      'Failed to update project',
      id,
      `Project with ID ${id} not found`
    );
  }
}

/**
 * Deletes a project
 */
export async function deleteProject(
  args: DeleteProjectArgs
): Promise<McpResponse> {
  const { id, verbosity, useOptimizedFormat, useAorp } = args;

  try {
    validateId(id, 'project id');

    const client = await getClientFromContext();

    // Get project details before deletion
    const project = await client.projects.getProject(id);

    await client.projects.deleteProject(id);

    const result = createProjectResponse(
      'delete_project',
      `Deleted project: ${project.title}`,
      { deleted: true, projectId: id, projectTitle: project.title },
      {},
      verbosity,
      useOptimizedFormat,
      useAorp
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: formatAorpAsMarkdown(result.response),
        }
      ]
    };
  } catch (error) {
    if (error instanceof MCPError) {
      throw error;
    }
    throw handleStatusCodeError(
      error,
      'Failed to delete project',
      id,
      `Project with ID ${id} not found`
    );
  }
}

/**
 * Archives a project
 */
export async function archiveProject(
  args: ArchiveProjectArgs
): Promise<McpResponse> {
  const { id, verbosity, useOptimizedFormat, useAorp } = args;

  try {
    validateId(id, 'project id');

    const client = await getClientFromContext();

    // Get current project first
    const currentProject = await client.projects.getProject(id);

    // Check if project is already archived
    if (currentProject.is_archived) {
      const result = createProjectResponse(
        'archive_project',
        `Project "${currentProject.title}" is already archived`,
        { project: currentProject },
        {},
        verbosity,
        useOptimizedFormat,
        useAorp
      );

      return {
        content: [
          {
            type: 'text' as const,
            text: formatAorpAsMarkdown(result.response),
          }
        ]
      };
    }

    // Archive the project. Same rule as updateProject: Vikunja writes hex_color, identifier
    // and position on every call, so they go back with the change or they are cleared.
    const project = await client.projects.updateProject(id, {
      ...writableProjectFields(currentProject),
      is_archived: true
    } as Project);

    const result = createProjectResponse(
      'archive_project',
      `Project "${project.title}" archived successfully`,
      { project },
      {},
      verbosity,
      useOptimizedFormat,
      useAorp
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: formatAorpAsMarkdown(result.response),
        }
      ]
    };
  } catch (error) {
    if (error instanceof MCPError) {
      throw error;
    }
    throw handleStatusCodeError(
      error,
      'Failed to archive project',
      id,
      `Project with ID ${id} not found`
    );
  }
}

/**
 * Unarchives a project
 */
export async function unarchiveProject(
  args: ArchiveProjectArgs
): Promise<McpResponse> {
  const { id, verbosity, useOptimizedFormat, useAorp } = args;

  try {
    validateId(id, 'project id');

    const client = await getClientFromContext();

    // Get current project first
    const currentProject = await client.projects.getProject(id);

    // Check if project is already active (not archived)
    if (!currentProject.is_archived) {
      const result = createProjectResponse(
        'unarchive_project',
        `Project "${currentProject.title}" is already active (not archived)`,
        { project: currentProject },
        {},
        verbosity,
        useOptimizedFormat,
        useAorp
      );

      return {
        content: [
          {
            type: 'text' as const,
            text: formatAorpAsMarkdown(result.response),
          }
        ]
      };
    }

    // Unarchive the project. See archiveProject for why the whole project goes back.
    const project = await client.projects.updateProject(id, {
      ...writableProjectFields(currentProject),
      is_archived: false
    } as Project);

    const result = createProjectResponse(
      'unarchive_project',
      `Project "${project.title}" unarchived successfully`,
      { project },
      {},
      verbosity,
      useOptimizedFormat,
      useAorp
    );

    return {
      content: [
        {
          type: 'text' as const,
          text: formatAorpAsMarkdown(result.response),
        }
      ]
    };
  } catch (error) {
    if (error instanceof MCPError) {
      throw error;
    }
    throw handleStatusCodeError(
      error,
      'Failed to unarchive project',
      id,
      `Project with ID ${id} not found`
    );
  }
}