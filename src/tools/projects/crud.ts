/**
 * Project CRUD Operations Module
 * Handles basic Create, Read, Update, Delete operations for projects
 */

import type { Project, ProjectListParams } from 'node-vikunja';
import { MCPError, ErrorCode, type CreateProjectRequest, type UpdateProjectRequest } from '../../types';
import { getClientFromContext } from '../../client';
import { transformApiError, handleStatusCodeError } from '../../utils/error-handler';
import { validateId, validateHexColor, validateProjectData, calculateProjectDepth } from './validation';
import { createProjectResponse, createProjectListResponse } from './response-formatter';
import { formatAorpAsMarkdown } from '../../utils/response-factory';
import { logger } from '../../utils/logger';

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
      normalizedColor = hexColor.toLowerCase();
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

    // Get current project
    const currentProject = await client.projects.getProject(id);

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

    // A ROOT project has no parent, and that is not invalid data.
    //
    // Vikunja represents "no parent" as `parent_project_id: 0`. Inheriting that 0 from the
    // current project pushed it into validation, where `validateId` requires a POSITIVE
    // integer -- so ANY update of a top-level project failed with
    // "parentProjectId must be a positive integer". Since top-level projects are the ones
    // users actually organise around, this made them permanently uneditable through the
    // tool. Only validate the parent when there really is one (id > 0).
    const resolvedParentProjectId = parentProjectId ?? (currentProject && typeof currentProject.parent_project_id === 'number' ? currentProject.parent_project_id : undefined);
    if (resolvedParentProjectId !== undefined && resolvedParentProjectId > 0) {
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

    // Prepare update data
    const updateData: UpdateProjectRequest = {};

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
      updateData.hex_color = hexColor.toLowerCase();
    }

    // Vikunja's project update is not a PATCH: fields absent from the body are stored
    // as their zero value. Sending only the fields the caller asked to change therefore
    // WIPED everything else. Measured against a live v2.4.0 instance: updating a project
    // with just {title, description} left identifier "" and hex_color "". Losing the
    // identifier is the worst of them, because tasks are referenced by it (SOF-12).
    const updatedProject = await client.projects.updateProject(
      id,
      fullProjectPayload(currentProject, updateData as Record<string, unknown>)
    );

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
 * Fields the SERVER computes, and which therefore must not be echoed back on an update.
 *
 * Everything else present on the current project IS resent (see `fullProjectPayload`).
 * The list is deliberately an EXCLUDE list rather than an include list: a fixed allow-list
 * falls behind the moment Vikunja or node-vikunja adds a field, and that new field would
 * then be silently wiped on every update. That already happened with `position`.
 *
 * - id / created / updated: set by the server; id travels in the URL, the rest is metadata.
 * - owner: a relation resolved by the server (a user object), not an editable field.
 * - max_right / subscription: per-request computed permissions and subscription state.
 * - background_information / background_blur_hash: derived from the uploaded background.
 * - views: a separate entity with its own table; the project update does not process it.
 */
const SERVER_COMPUTED_FIELDS = new Set<string>([
  'id',
  'created',
  'updated',
  'owner',
  'max_right',
  'subscription',
  'background_information',
  'background_blur_hash',
  'views',
]);

/**
 * Builds the FULL body for any project update.
 *
 * Vikunja's project update is not a PATCH: fields absent from the body are stored as their
 * zero value, so sending only what the caller wants to change WIPES the rest. Verified
 * against a live v2.4.0 instance: an update carrying just {title, description} left
 * identifier "ZZCAN" -> "" and hex_color "1973ff" -> "". Losing the identifier is the
 * damaging one, since a project's tasks are referenced by it (SOF-12, ABC-3): every such
 * reference breaks at once.
 *
 * (v2.4.0 did fix `parent_project_id`, which older versions also zeroed, detaching the
 * project from its parent. It is still resent so the behaviour does not depend on the
 * server version.)
 *
 * So: start from the CURRENT state of the project -- it has to be read first with
 * getProject -- and overlay only the requested fields. `undefined` values are skipped on
 * both sides; sending keys with `undefined` is just noise in the body.
 */
export function fullProjectPayload(current: Project, changes: Record<string, unknown>): Project {
  const body: Record<string, unknown> = {};

  // Defensive: if the preceding read did not return a project (a mock, an odd response, or
  // a 404 the library does not turn into an exception) do not blow up here -- send what was
  // asked for and let the server answer, which is what happened before this change.
  const base: Record<string, unknown> =
    current && typeof current === 'object' ? (current as unknown as Record<string, unknown>) : {};

  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    if (SERVER_COMPUTED_FIELDS.has(key)) continue;
    body[key] = value;
  }

  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    body[key] = value;
  }

  return body as unknown as Project;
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

    // Archive the project.
    // The existing fields have to be resent: Vikunja treats OMITTED fields as their zero
    // value, so sending just {title, is_archived} detached the project from its parent
    // (parent_project_id -> 0) and dropped its description and colour. Verified against a
    // live v2.3.0 instance: archiving a sub-project left it orphaned at the root, and
    // un-archiving did not bring it back.
    const project = await client.projects.updateProject(id, fullProjectPayload(currentProject, { is_archived: true }));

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

    // Unarchive the project (same reason as archive: resend the existing fields so the
    // project is not detached from its parent and its metadata is not wiped).
    const project = await client.projects.updateProject(id, fullProjectPayload(currentProject, { is_archived: false }));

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