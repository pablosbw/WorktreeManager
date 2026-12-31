import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClickUpService, parseTaskRef, stateType, taskBranchName } from "./clickup";
import { isClickUpKey, issueTracker, trackerName, validateTrackerKey } from "./issueTracker";
import { LinearService } from "./linear";
import { linearFailureOf } from "./linearFailure";

const KEY = "pk_1_secret";
const API = "https://api.clickup.com/api/v2";

const task = (overrides: Record<string, unknown> = {}) => ({
  id: "86abc1",
  custom_id: null,
  name: "Fix the login",
  text_content: "Steps",
  status: { status: "to do", type: "open" },
  priority: { priority: "high" },
  date_updated: "1767225600000",
  url: "https://app.clickup.com/t/86abc1",
  assignees: [],
  tags: [],
  list: { id: "10", name: "Sprint" },
  folder: { name: "Web", hidden: false },
  ...overrides,
});

type Answer = { status?: number; body: unknown };
let routes: Record<string, unknown>;
const requests: { method: string; path: string; headers: Record<string, string>; body: unknown }[] =
  [];

/** Answers by `METHOD /path`, with or without the query; an `Answer` sets the status. */
function answer(method: string, path: string): Answer {
  const found = routes[`${method} ${path}`] ?? routes[`${method} ${path.split("?")[0]}`];
  if (found === undefined) return { status: 404, body: { err: "Not found", ECODE: "ITEM_013" } };
  return typeof (found as Answer).status === "number" ? (found as Answer) : { body: found };
}

beforeEach(() => {
  requests.length = 0;
  routes = {
    "GET /user": { user: { id: 7, username: "Sam", email: "sam@example.com" } },
    "GET /team": {
      teams: [
        {
          id: "1",
          name: "Acme",
          members: [{ user: { id: 8, username: "Ana", email: "ana@example.com" } }],
        },
      ],
    },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      const path = url.slice(API.length);
      requests.push({
        method: init.method!,
        path,
        headers: init.headers as Record<string, string>,
        body: init.body ? JSON.parse(init.body as string) : undefined,
      });
      const { status = 200, body } = answer(init.method!, path);
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const sent = (method: string) => requests.filter((request) => request.method === method);

describe("choosing the tracker", () => {
  it("tells ClickUp by its token prefix", () => {
    expect(issueTracker(KEY)).toBeInstanceOf(ClickUpService);
    expect(issueTracker("lin_api_x")).toBeInstanceOf(LinearService);
    expect([isClickUpKey(` ${KEY}`), isClickUpKey(null), isClickUpKey("")]).toEqual([
      true,
      false,
      false,
    ]);
    expect([trackerName(KEY), trackerName(undefined)]).toEqual(["ClickUp", "Linear"]);
  });

  it("validates a token with its owner and Workspace", async () => {
    expect(await validateTrackerKey(KEY)).toEqual({
      valid: true,
      name: "Sam",
      orgUrlKey: "clickup:1",
    });
    expect(requests[0].headers.Authorization).toBe(KEY);
  });

  it("reports a rejected token", async () => {
    routes["GET /user"] = { status: 401, body: { err: "Token invalid", ECODE: "OAUTH_025" } };
    expect(await validateTrackerKey(KEY)).toEqual({
      valid: false,
      error: "Token invalid",
      failure: "unauthenticated",
    });
  });
});

describe("naming tasks", () => {
  it.each([
    ["CU-86ABC1", { id: "86abc1" }],
    ["#86abc1", { id: "86abc1" }],
    ["86abc1", { id: "86abc1" }],
    ["dev-12", { customId: "DEV-12" }],
    ["https://app.clickup.com/t/86abc1?block=1", { id: "86abc1" }],
    ["https://app.clickup.com/t/1/DEV-12", { teamId: "1", customId: "DEV-12" }],
  ])("reads %s", (ref, expected) => {
    expect(parseTaskRef(ref)).toEqual(expected);
  });

  it("names branches with the id ClickUp links them by", () => {
    expect(taskBranchName("CU-86abc1", "Añadir: inicio de sesión!")).toBe(
      "CU-86abc1-anadir-inicio-de-sesion"
    );
    expect(taskBranchName("DEV-1", "!!!")).toBe("DEV-1");
    expect(taskBranchName("DEV-1", "a".repeat(80))).toHaveLength("DEV-1-".length + 50);
  });

  it("maps status types", () => {
    expect(["open", "unstarted", "custom", "done", "closed"].map(stateType)).toEqual([
      "unstarted",
      "unstarted",
      "started",
      "completed",
      "completed",
    ]);
  });
});

describe("reading tasks", () => {
  it("reads a task as an issue", async () => {
    routes["GET /task/86abc1"] = task({ markdown_description: "**Steps**" });
    expect(await new ClickUpService(KEY).getIssue("CU-86abc1")).toEqual({
      id: "86abc1",
      identifier: "CU-86abc1",
      title: "Fix the login",
      branchName: "CU-86abc1-fix-the-login",
      description: "**Steps**",
      projectId: "10",
      projectName: "Web / Sprint",
      stateName: "to do",
      stateType: "unstarted",
      priority: 2,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("finds a custom id in the Workspace and uses it", async () => {
    routes["GET /task/DEV-12"] = task({ custom_id: "DEV-12" });
    const issue = await new ClickUpService(KEY).getIssue("dev-12");
    expect(issue).toMatchObject({ id: "86abc1", identifier: "DEV-12" });
    const { path } = requests.find((request) => request.path.startsWith("/task/"))!;
    expect(path).toContain("custom_task_ids=true");
    expect(path).toContain("team_id=1");
  });

  it("keeps ClickUp's own id when several Workspaces could repeat a custom one", async () => {
    routes["GET /team"] = {
      teams: [
        { id: "1", name: "A" },
        { id: "2", name: "B" },
      ],
    };
    routes["GET /task/86abc1"] = task({ custom_id: "DEV-12" });
    const service = new ClickUpService(KEY);
    expect((await service.getIssue("86abc1")).identifier).toBe("CU-86abc1");
    expect(await service.fetchOrgUrlKey()).toBe("clickup");
  });

  it("suggests the viewer's open tasks by priority, once per minute", async () => {
    routes["GET /team/1/task"] = {
      tasks: [
        task({ id: "none1", priority: null }),
        task({ id: "done1", status: { status: "shipped", type: "done" } }),
        task({ id: "urgent1", priority: { priority: "urgent" } }),
      ],
    };
    const service = new ClickUpService(KEY);
    const issues = await service.fetchSuggestedIssues();
    expect(issues.map(({ id }) => id)).toEqual(["urgent1", "none1"]);
    const listed = () => requests.filter(({ path }) => path.startsWith("/team/1/task"));
    expect(decodeURIComponent(listed()[0].path)).toContain("assignees[]=7");
    await service.fetchSuggestedIssues();
    expect(listed()).toHaveLength(1);
    service.forgetSuggestions();
    await service.fetchSuggestedIssues();
    expect(listed()).toHaveLength(2);
  });

  it("searches recent tasks, the viewer's first, and the task the search names", async () => {
    routes["GET /team/1/task"] = {
      tasks: [
        task({ id: "other1", name: "Login page" }),
        task({ id: "mine1", name: "Login button", assignees: [{ id: 7 }] }),
        task({ id: "else1", name: "Logs", text_content: "" }),
      ],
    };
    routes["GET /task/old123"] = task({ id: "old123", name: "Archived" });
    const service = new ClickUpService(KEY);
    const found = await service.fetchSuggestedIssues("login");
    expect(found.map(({ id }) => id)).toEqual(["mine1", "other1"]);
    const named = await service.fetchSuggestedIssues("CU-old123");
    expect(named.map(({ id }) => id)).toEqual(["old123"]);
    expect(await service.fetchSuggestedIssues("CU-gone99")).toEqual([]);
  });
});

describe("the state of linked tasks", () => {
  it("leaves out tasks ClickUp cannot show and reads PRs from the description", async () => {
    routes["GET /task/86abc1"] = task({
      text_content: "See https://github.com/org/repo/pull/3 and https://github.com/org/repo/pull/3",
      tags: [{ name: "bug", tag_bg: "#f00" }],
    });
    const info = await new ClickUpService(KEY).fetchIssueLinearInfoBatch(["86abc1", "gone"]);
    expect(info).toEqual({
      "86abc1": {
        project: { id: "10", name: "Web / Sprint" },
        status: { name: "to do", type: "unstarted" },
        prs: [
          {
            url: "https://github.com/org/repo/pull/3",
            title: "PR #3",
            state: "open",
            number: 3,
            repoSlug: "org/repo",
          },
        ],
        labels: [{ name: "bug", color: "#f00" }],
      },
    });
  });

  it("fails when ClickUp limits the requests", async () => {
    routes["GET /task/86abc1"] = { status: 429, body: { err: "Rate limit reached" } };
    const failure = await new ClickUpService(KEY)
      .fetchIssueLinearInfoBatch(["86abc1"])
      .catch((error: unknown) => error);
    expect(linearFailureOf(failure)).toEqual({ service: "linear", failure: "rate_limited" });
  });

  it.each([
    [500, undefined, "transient"],
    [401, "OAUTH_027", "no_access"],
    [403, undefined, "no_access"],
    [400, undefined, "other"],
  ])("tells a %s with code %s as %s", async (status, ECODE, failure) => {
    routes["GET /task/86abc1"] = { status, body: { ECODE } };
    const error = await new ClickUpService(KEY).getIssue("86abc1").catch((e: unknown) => e);
    expect(linearFailureOf(error)?.failure).toBe(failure);
    expect((error as Error).message).toBe(`ClickUp answered ${status}`);
  });

  it("tells when ClickUp cannot be reached, without the token", async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError("offline"));
    const error = await new ClickUpService(KEY).getIssue("86abc1").catch((e: unknown) => e);
    expect((error as Error).message).toBe("ClickUp could not be reached: offline");
    expect(linearFailureOf(error)?.failure).toBe("transient");
  });
});

describe("changing tasks", () => {
  it("moves a task not started to In Progress in its List", async () => {
    routes["GET /task/86abc1"] = task();
    routes["GET /list/10"] = {
      statuses: [
        { status: "to do", type: "open" },
        { status: "In Progress", type: "custom" },
      ],
    };
    routes["PUT /task/86abc1"] = task();
    expect(await new ClickUpService(KEY).startIssue("CU-86abc1")).toBe(true);
    expect(sent("PUT")).toMatchObject([{ path: "/task/86abc1", body: { status: "In Progress" } }]);
  });

  it("leaves a started task, and one whose List has no In Progress, as they are", async () => {
    routes["GET /task/86abc1"] = task();
    routes["GET /list/10"] = { statuses: [{ status: "to do", type: "open" }] };
    routes["GET /task/started1"] = task({ status: { status: "review", type: "custom" } });
    const service = new ClickUpService(KEY);
    expect(await service.startIssue("86abc1")).toBe(false);
    expect(await service.startIssue("started1")).toBe(false);
    expect(sent("PUT")).toEqual([]);
  });

  it("renames a task", async () => {
    routes["PUT /task/86abc1"] = task();
    await new ClickUpService(KEY).updateIssueTitle("86abc1", "New");
    expect(sent("PUT")[0].body).toEqual({ name: "New" });
  });
});

describe("creating tasks", () => {
  beforeEach(() => {
    routes["GET /team/1/space"] = { spaces: [{ id: "5", name: "Product" }] };
    routes["GET /space/5/folder"] = {
      folders: [{ name: "Web", lists: [{ id: "10", name: "Sprint" }] }],
    };
    routes["GET /space/5/list"] = {
      lists: [
        { id: "11", name: "Backlog" },
        { id: "12", name: "Sprint" },
      ],
    };
    routes["POST /list/10/task"] = task();
    routes["POST /list/11/task"] = task();
  });

  it("offers the Lists by where they are", async () => {
    expect(await new ClickUpService(KEY).listTeams()).toEqual([
      { id: "11", key: "11", name: "Product / Backlog" },
      { id: "12", key: "12", name: "Product / Sprint" },
      { id: "10", key: "10", name: "Product / Web / Sprint" },
    ]);
  });

  it("creates a task assigned to the viewer", async () => {
    const issue = await new ClickUpService(KEY).createIssue({
      id: "unused",
      team: "10",
      title: "Fix the login",
      description: "**Steps**",
    });
    expect(issue.identifier).toBe("CU-86abc1");
    expect(sent("POST")).toMatchObject([
      {
        path: "/list/10/task",
        body: { name: "Fix the login", assignees: [7], markdown_content: "**Steps**" },
      },
    ]);
  });

  it("resolves the List, person and status by name", async () => {
    routes["GET /list/11"] = { statuses: [{ status: "To Do", type: "open" }] };
    const created = await new ClickUpService(KEY).createNamedIssue({
      team: "backlog",
      title: "T",
      assignee: "ana@example.com",
      labels: ["bug"],
      priority: 1,
      state: "to do",
    });
    expect(created).toMatchObject({ identifier: "CU-86abc1", state: { type: "unstarted" } });
    expect(sent("POST")[0].body).toEqual({
      name: "T",
      assignees: [8],
      tags: ["bug"],
      priority: 1,
      status: "To Do",
    });
  });

  it.each([
    [{ team: "Sprint" }, "Several ClickUp Lists are named Sprint"],
    [{ team: "Nope" }, "ClickUp List Nope not found"],
    [{ team: "10", assignee: "nobody" }, "ClickUp user nobody not found"],
    [{ team: "10", project: "P" }, "ClickUp tasks have no project or milestone"],
  ])("creates nothing when a name does not resolve: %j", async (input, message) => {
    await expect(
      new ClickUpService(KEY).createNamedIssue({ title: "T", ...input })
    ).rejects.toThrow(message);
    expect(sent("POST")).toEqual([]);
  });

  it("creates nothing when the List lacks the status", async () => {
    routes["GET /list/10"] = { statuses: [] };
    await expect(
      new ClickUpService(KEY).createNamedIssue({ team: "10", title: "T", state: "QA" })
    ).rejects.toThrow("ClickUp status QA not found in the List");
    expect(sent("POST")).toEqual([]);
  });

  it("says what only works with Linear", async () => {
    const service = new ClickUpService(KEY);
    for (const request of [
      service.listProjects(),
      service.getProject(),
      service.createProject(),
      service.upsertMarkedIssue(),
      service.moveMarkedIssue(),
    ])
      await expect(request).rejects.toThrow("only works with Linear; this workspace uses ClickUp");
  });
});
