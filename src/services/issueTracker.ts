import { ClickUpService } from "./clickup";
import { LinearService, validateLinearToken } from "./linear";
import { linearFailureOf } from "./linearFailure";

export type TrackerName = "Linear" | "ClickUp";

/** What the app asks of the service holding a workspace's issues. */
export type IssueTracker = Pick<LinearService, keyof LinearService>;

/** ClickUp's personal tokens start with `pk_`, so a workspace's key tells which service it is for. */
export const isClickUpKey = (key: string | null | undefined): boolean =>
  !!key?.trim().startsWith("pk_");

export const trackerName = (key: string | null | undefined): TrackerName =>
  isClickUpKey(key) ? "ClickUp" : "Linear";

export const issueTracker = (apiKey: string): IssueTracker =>
  isClickUpKey(apiKey) ? new ClickUpService(apiKey) : new LinearService(apiKey);

export async function validateTrackerKey(apiKey: string): ReturnType<typeof validateLinearToken> {
  if (!isClickUpKey(apiKey)) return validateLinearToken(apiKey);
  const clickUp = new ClickUpService(apiKey);
  try {
    const [viewer, orgUrlKey] = await Promise.all([clickUp.viewerInfo(), clickUp.fetchOrgUrlKey()]);
    return {
      valid: true,
      name: viewer.username ?? viewer.email,
      orgUrlKey: orgUrlKey ?? undefined,
    };
  } catch (e) {
    return {
      valid: false,
      error: e instanceof Error ? e.message : "Invalid API token",
      failure: linearFailureOf(e)?.failure,
    };
  }
}
