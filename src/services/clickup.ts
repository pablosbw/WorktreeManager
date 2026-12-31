import { IssueLinearInfo, LinearIssue, LinearTeam, PullRequestInfo } from "../types";
import { CLICKUP_ORG_KEY } from "../utils";
import type { IssueTracker, TrackerName } from "./issueTracker";
import type { CreatedIssue, IssueCreateInput, NewIssueInput } from "./linear";
import { extractPrsFromAttachments, matchIssues } from "./linear";
import { ClickUpError, isLinearOut, LinearFailure } from "./linearFailure";

const API_URL = "https://api.clickup.com/api/v2";
const REQUEST_TIMEOUT_MS = 60_000;
const RECENT_TTL_MS = 60_000;
/** ClickUp's page size for the tasks of a Workspace. */
const TASKS_PER_PAGE = 100;
/** ClickUp has no text search, so a search reads this many pages of recently updated tasks. */
const MAX_PAGES = 3;
/** ClickUp allows 100 requests a minute on most plans, and tasks are read one by one. */
const CONCURRENT_READS = 5;
const MAX_SLUG_CHARS = 50;

/** The codes ClickUp gives a token it does not know; its other 401s are about one resource. */
const UNKNOWN_TOKEN = ["OAUTH_017", "OAUTH_019", "OAUTH_021", "OAUTH_025", "OAUTH_077"];

const PRIORITIES: Record<string, number> = { urgent: 1, high: 2, normal: 3, low: 4 };

interface ClickUpUser {
  id: number;
  username: string | null;
  email?: string;
}

interface ClickUpTeam {
  id: string;
  name: string;
  members?: { user: ClickUpUser }[];
}

interface ClickUpStatus {
  status: string;
  type: string;
}

interface ClickUpList {
  id: string;
  name: string;
}

interface ClickUpTask {
  id: string;
  custom_id?: string | null;
  name: string;
  text_content?: string | null;
  description?: string | null;
  markdown_description?: string | null;
  status: ClickUpStatus | null;
  priority: { priority: string } | null;
  date_updated: string;
  url: string;
  assignees?: { id: number }[];
  tags?: { name: string; tag_bg?: string }[];
  list?: ClickUpList;
  folder?: { name: string; hidden?: boolean };
}

/** How a task is named: its own id, or a custom one, which only means something in a Workspace. */
type TaskRef = { id: string } | { customId: string; teamId?: string };

/** Reads an id, `CU-<id>`, a custom id such as `DEV-12`, or a task URL. */
export function parseTaskRef(ref: string): TaskRef {
  const wanted = ref.trim();
  const url = /^https?:\/\/app\.clickup\.com\/t\/([^/?#]+)(?:\/([^/?#]+))?/i.exec(wanted);
  if (url) return url[2] ? { teamId: url[1], customId: url[2] } : { id: url[1] };
  const own = /^(?:CU-|#)([a-z0-9]+)$/i.exec(wanted);
  if (own) return { id: own[1].toLowerCase() };
  return /^[a-z][a-z0-9_]*-\d+$/i.test(wanted)
    ? { customId: wanted.toUpperCase() }
    : { id: wanted };
}

/** Whether a search may name one task, which is worth a request of its own. */
function namesTask(query: string): boolean {
  return (
    "customId" in parseTaskRef(query) ||
    /^(https?:\/\/app\.clickup\.com\/t\/|CU-|#)/i.test(query) ||
    /^(?=.*\d)[a-z0-9]{6,}$/i.test(query)
  );
}

/** ClickUp's status types in the terms the app uses for Linear's. */
export function stateType(type: string): string {
  if (type === "done" || type === "closed") return "completed";
  return type === "open" || type === "unstarted" ? "unstarted" : "started";
}

/** ClickUp's GitHub integration links the branches that carry the task's id. */
export function taskBranchName(identifier: string, title: string): string {
  const slug = title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, MAX_SLUG_CHARS)
    .replace(/^-+|-+$/g, "");
  return slug ? `${identifier}-${slug}` : identifier;
}

function failureOf(status: number, code: unknown): LinearFailure {
  if (status === 429) return "rate_limited";
  if (status >= 500) return "transient";
  if (status === 401)
    return typeof code === "string" && !UNKNOWN_TOKEN.includes(code)
      ? "no_access"
      : "unauthenticated";
  return status === 403 ? "no_access" : "other";
}

function taskDescription(task: ClickUpTask): string | undefined {
  return task.markdown_description || task.text_content || task.description || undefined;
}

/** PRs linked by hand from the description; those of the task's branch come from GitHub. */
function describedPrs(task: ClickUpTask): PullRequestInfo[] {
  const text = taskDescription(task) ?? "";
  const urls = text.match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g) ?? [];
  return extractPrsFromAttachments(urls.map((url) => ({ url })));
}

function taskProject(task: ClickUpTask): { id: string; name: string } | null {
  const { list, folder } = task;
  if (!list) return null;
  const name = folder && !folder.hidden ? `${folder.name} / ${list.name}` : list.name;
  return { id: list.id, name };
}

function taskState(task: ClickUpTask): { name: string; type: string } | null {
  return task.status && { name: task.status.status, type: stateType(task.status.type) };
}

function unsupported(what: string): Promise<never> {
  return Promise.reject(new Error(`${what} only works with Linear; this workspace uses ClickUp`));
}

/** ClickUp behind the interface of `LinearService`: its tasks are issues and its Lists are teams. */
export class ClickUpService implements IssueTracker {
  readonly tracker: TrackerName = "ClickUp";
  private apiKey: string;
  private timeoutMs: number;
  private viewer?: Promise<ClickUpUser>;
  private workspaces?: Promise<ClickUpTeam[]>;
  private recent?: { requestedAt: number; tasks: Promise<ClickUpTask[]> };
  private suggested?: { requestedAt: number; issues: Promise<LinearIssue[]> };

  constructor(apiKey: string, timeoutMs = REQUEST_TIMEOUT_MS) {
    this.apiKey = apiKey.trim();
    this.timeoutMs = timeoutMs;
  }

  private async request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    let response: Response;
    let answer: unknown;
    try {
      response = await fetch(API_URL + path, {
        method,
        headers: {
          Authorization: this.apiKey,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      const { ok } = response;
      answer = await response.json().catch((error: unknown) => {
        if (ok) throw error;
        return null;
      });
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      throw new ClickUpError(`ClickUp could not be reached: ${cause}`, "transient");
    }
    if (response.ok) return answer as T;
    const { err, ECODE } = (answer ?? {}) as { err?: unknown; ECODE?: unknown };
    const message = typeof err === "string" && err ? err : `ClickUp answered ${response.status}`;
    throw new ClickUpError(message, failureOf(response.status, ECODE));
  }

  viewerInfo(): Promise<ClickUpUser> {
    if (this.viewer) return this.viewer;
    const request = this.request<{ user: ClickUpUser }>("/user").then(({ user }) => user);
    this.viewer = request;
    request.catch(() => (this.viewer = undefined));
    return request;
  }

  private teams(): Promise<ClickUpTeam[]> {
    if (this.workspaces) return this.workspaces;
    const request = this.request<{ teams: ClickUpTeam[] }>("/team").then(({ teams }) => teams);
    this.workspaces = request;
    request.catch(() => (this.workspaces = undefined));
    return request;
  }

  /** What builds task links: custom ids need their Workspace, known when there is only one. */
  async fetchOrgUrlKey(): Promise<string | null> {
    try {
      const teams = await this.teams();
      return teams.length === 1 ? `${CLICKUP_ORG_KEY}:${teams[0].id}` : CLICKUP_ORG_KEY;
    } catch {
      return null;
    }
  }

  forgetSuggestions(): void {
    this.recent = undefined;
    this.suggested = undefined;
  }

  /** Custom ids repeat between Workspaces, so they only name a task when there is one. */
  private async issue(task: ClickUpTask): Promise<LinearIssue> {
    const custom = (await this.teams()).length === 1 ? task.custom_id : null;
    const identifier = custom || `CU-${task.id}`;
    const project = taskProject(task);
    const state = taskState(task);
    return {
      id: task.id,
      identifier,
      title: task.name,
      branchName: taskBranchName(identifier, task.name),
      description: taskDescription(task),
      projectId: project?.id,
      projectName: project?.name,
      stateName: state?.name,
      stateType: state?.type,
      priority: PRIORITIES[task.priority?.priority ?? ""] ?? 0,
      updatedAt: new Date(Number(task.date_updated)).toISOString(),
    };
  }

  private async task(ref: string): Promise<ClickUpTask> {
    const wanted = parseTaskRef(ref);
    const query = "include_markdown_description=true";
    if ("id" in wanted) return this.request(`/task/${encodeURIComponent(wanted.id)}?${query}`);
    const path = `/task/${encodeURIComponent(wanted.customId)}?custom_task_ids=true&${query}`;
    const teams = wanted.teamId ? [wanted.teamId] : (await this.teams()).map(({ id }) => id);
    let failure: unknown = new Error(`ClickUp task ${ref} not found`);
    for (const teamId of teams) {
      try {
        return await this.request<ClickUpTask>(`${path}&team_id=${encodeURIComponent(teamId)}`);
      } catch (error) {
        if (isLinearOut(error)) throw error;
        failure = error;
      }
    }
    throw failure;
  }

  /** The open tasks of every Workspace, most recently updated first. */
  private async openTasks(assignee?: number): Promise<ClickUpTask[]> {
    const perTeam = await Promise.all(
      (await this.teams()).map(async ({ id }) => {
        const tasks: ClickUpTask[] = [];
        for (let page = 0; page < MAX_PAGES; page++) {
          const query = new URLSearchParams({
            page: String(page),
            order_by: "updated",
            subtasks: "true",
            ...(assignee === undefined ? {} : { "assignees[]": String(assignee) }),
          });
          const answer = await this.request<{ tasks: ClickUpTask[] }>(
            `/team/${id}/task?${query.toString()}`
          );
          tasks.push(...answer.tasks);
          if (answer.tasks.length < TASKS_PER_PAGE) break;
        }
        return tasks;
      })
    );
    return perTeam
      .flat()
      .filter((task) => taskState(task)?.type !== "completed")
      .sort((a, b) => Number(b.date_updated) - Number(a.date_updated));
  }

  private recentTasks(): Promise<ClickUpTask[]> {
    if (this.recent && Date.now() - this.recent.requestedAt < RECENT_TTL_MS)
      return this.recent.tasks;
    const entry = { requestedAt: Date.now(), tasks: this.openTasks() };
    this.recent = entry;
    entry.tasks.catch(() => {
      if (this.recent === entry) this.recent = undefined;
    });
    return entry.tasks;
  }

  /** The viewer's open tasks, or the recently updated ones matching `query`, theirs first. */
  fetchSuggestedIssues(query = ""): Promise<LinearIssue[]> {
    const term = query.trim();
    if (term) return this.searchIssues(term);
    if (this.suggested && Date.now() - this.suggested.requestedAt < RECENT_TTL_MS)
      return this.suggested.issues;
    const entry = { requestedAt: Date.now(), issues: this.viewerIssues() };
    this.suggested = entry;
    entry.issues.catch(() => {
      if (this.suggested === entry) this.suggested = undefined;
    });
    return entry.issues;
  }

  private async viewerIssues(): Promise<LinearIssue[]> {
    const mine = await this.openTasks((await this.viewerInfo()).id);
    const tasks = mine.length ? mine : await this.recentTasks();
    const issues = await Promise.all(tasks.map((task) => this.issue(task)));
    // 0 means no priority, so it belongs after Low (4).
    return issues.sort(
      (a, b) => (a.priority || 5) - (b.priority || 5) || b.updatedAt.localeCompare(a.updatedAt)
    );
  }

  private async searchIssues(term: string): Promise<LinearIssue[]> {
    const named = namesTask(term)
      ? this.getIssue(term).catch((error: unknown) => {
          if (isLinearOut(error)) throw error;
          return null;
        })
      : null;
    const [viewer, tasks, exact] = await Promise.all([
      this.viewerInfo(),
      this.recentTasks(),
      named,
    ]);
    const assigned = (task: ClickUpTask) =>
      !!task.assignees?.some((assignee) => assignee.id === viewer.id);
    const ordered = [...tasks.filter(assigned), ...tasks.filter((task) => !assigned(task))];
    const issues = await Promise.all(ordered.map((task) => this.issue(task)));
    const found = matchIssues(issues, [], term);
    return exact ? [exact, ...found.filter((issue) => issue.id !== exact.id)] : found;
  }

  async getIssue(ref: string): Promise<LinearIssue> {
    return this.issue(await this.task(ref));
  }

  /** The Lists tasks can be created in, named by where they are. */
  async listTeams(): Promise<LinearTeam[]> {
    const teams = await this.teams();
    const perTeam = await Promise.all(
      teams.map(async (team) => {
        const { spaces } = await this.request<{ spaces: { id: string; name: string }[] }>(
          `/team/${team.id}/space?archived=false`
        );
        const prefix = teams.length > 1 ? `${team.name} / ` : "";
        return Promise.all(spaces.map((space) => this.spaceLists(space, prefix)));
      })
    );
    return perTeam.flat(2);
  }

  private async spaceLists(
    space: { id: string; name: string },
    prefix: string
  ): Promise<LinearTeam[]> {
    const [{ folders }, { lists }] = await Promise.all([
      this.request<{ folders: { name: string; lists: ClickUpList[] }[] }>(
        `/space/${space.id}/folder?archived=false`
      ),
      this.request<{ lists: ClickUpList[] }>(`/space/${space.id}/list?archived=false`),
    ]);
    const named = (list: ClickUpList, path: string) => ({
      id: list.id,
      key: list.id,
      name: `${prefix}${path} / ${list.name}`,
    });
    return [
      ...lists.map((list) => named(list, space.name)),
      ...folders.flatMap((folder) =>
        folder.lists.map((list) => named(list, `${space.name} / ${folder.name}`))
      ),
    ];
  }

  /** A List by id, by its whole path or by its name when no other List has it. */
  private async listId(wanted: string): Promise<string> {
    const name = wanted.trim().toLowerCase();
    if (/^\d+$/.test(name)) return name;
    const lists = await this.listTeams();
    const path = lists.find((list) => list.name.toLowerCase() === name);
    if (path) return path.id;
    const matches = lists.filter((list) => list.name.toLowerCase().endsWith(` / ${name}`));
    if (matches.length === 1) return matches[0].id;
    throw new Error(
      matches.length
        ? `Several ClickUp Lists are named ${wanted}; use the List id or its whole path`
        : `ClickUp List ${wanted} not found`
    );
  }

  private async listStatuses(listId: string): Promise<ClickUpStatus[]> {
    const list = await this.request<{ statuses?: ClickUpStatus[] }>(`/list/${listId}`);
    return list.statuses ?? [];
  }

  /** Unlike Linear, ClickUp takes no id for the new task, so every call creates one. */
  async createIssue(input: NewIssueInput): Promise<LinearIssue> {
    const [viewer, listId] = await Promise.all([this.viewerInfo(), this.listId(input.team)]);
    return this.issue(
      await this.request<ClickUpTask>(`/list/${listId}/task`, "POST", {
        name: input.title,
        assignees: [viewer.id],
        ...(input.description ? { markdown_content: input.description } : {}),
      })
    );
  }

  private async userId(user: string): Promise<number> {
    if (user === "me") return (await this.viewerInfo()).id;
    const wanted = user.toLowerCase();
    const members = (await this.teams()).flatMap((team) => team.members ?? []);
    const member = members.find(({ user: { email, username } }) =>
      [email?.toLowerCase(), username?.toLowerCase()].includes(wanted)
    );
    if (!member) throw new Error(`ClickUp user ${user} not found`);
    return member.user.id;
  }

  private async statusNamed(listId: string, name: string): Promise<string> {
    const found = (await this.listStatuses(listId)).find(
      ({ status }) => status.toLowerCase() === name.toLowerCase()
    );
    if (!found) throw new Error(`ClickUp status ${name} not found in the List`);
    return found.status;
  }

  async createNamedIssue(input: IssueCreateInput): Promise<CreatedIssue> {
    if (input.project || input.milestone)
      throw new Error("ClickUp tasks have no project or milestone; choose the List with team");
    const [listId, assignee] = await Promise.all([
      this.listId(input.team),
      input.assignee === null ? null : this.userId(input.assignee ?? "me"),
    ]);
    const status = input.state ? await this.statusNamed(listId, input.state) : undefined;
    const task = await this.request<ClickUpTask>(`/list/${listId}/task`, "POST", {
      name: input.title,
      ...(input.description ? { markdown_content: input.description } : {}),
      ...(assignee === null ? {} : { assignees: [assignee] }),
      ...(input.labels?.length ? { tags: input.labels } : {}),
      ...(input.priority ? { priority: input.priority } : {}),
      ...(status ? { status } : {}),
    });
    const { id, identifier, title, branchName } = await this.issue(task);
    return {
      id,
      identifier,
      title,
      url: task.url,
      branchName,
      project: taskProject(task),
      state: taskState(task),
    };
  }

  private async updateTask(id: string, changes: Record<string, unknown>): Promise<void> {
    await this.request(`/task/${encodeURIComponent(id)}`, "PUT", changes);
  }

  updateIssueTitle(issueId: string, title: string): Promise<void> {
    return this.updateTask(issueId, { name: title });
  }

  /** Moves a task not started yet to In Progress; false when there was nothing to move. */
  async startIssue(ref: string): Promise<boolean> {
    const task = await this.task(ref);
    if (!task.list || taskState(task)?.type !== "unstarted") return false;
    const inProgress = (await this.listStatuses(task.list.id)).find(
      ({ status }) => status.toLowerCase() === "in progress"
    );
    if (!inProgress) return false;
    await this.updateTask(task.id, { status: inProgress.status });
    return true;
  }

  async getIssueStatus(issueId: string): Promise<{ name: string; type: string } | null> {
    return (await this.info(issueId).catch(() => null))?.status ?? null;
  }

  async getIssuePullRequests(issueId: string): Promise<PullRequestInfo[]> {
    return (await this.info(issueId).catch(() => null))?.prs ?? [];
  }

  private async info(issueId: string): Promise<IssueLinearInfo> {
    const task = await this.task(issueId);
    return {
      project: taskProject(task),
      status: taskState(task),
      prs: describedPrs(task),
      labels: (task.tags ?? []).map(({ name, tag_bg }) => ({ name, color: tag_bg })),
    };
  }

  /** ClickUp reads tasks one at a time. One it cannot show, such as a deleted one, is left out. */
  async fetchIssueLinearInfoBatch(issueIds: string[]): Promise<Record<string, IssueLinearInfo>> {
    const result: Record<string, IssueLinearInfo> = {};
    const pending = [...issueIds];
    const read = async () => {
      for (let id = pending.shift(); id !== undefined; id = pending.shift()) {
        try {
          result[id] = await this.info(id);
        } catch (error) {
          if (!isLinearOut(error)) continue;
          pending.length = 0;
          throw error;
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENT_READS }, read));
    return result;
  }

  listProjects(): Promise<never> {
    return unsupported("Listing projects");
  }

  getProject(): Promise<never> {
    return unsupported("Reading a project");
  }

  createProject(): Promise<never> {
    return unsupported("Creating a project");
  }

  upsertMarkedIssue(): Promise<never> {
    return unsupported("Publishing an automation's issue");
  }

  moveMarkedIssue(): Promise<never> {
    return unsupported("Moving an automation's issue");
  }
}
