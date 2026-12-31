import { createContext, useContext } from "react";
import type { IssueTracker, TrackerName } from "../services/issueTracker";

export const LinearContext = createContext<IssueTracker | null>(null);

/** The open workspace's issue tracker: Linear, or ClickUp behind the same interface. */
export function useLinear(): IssueTracker | null {
  return useContext(LinearContext);
}

/** The tracker's name for the UI; Linear while the workspace has none. */
export function useTrackerName(): TrackerName {
  return useLinear()?.tracker ?? "Linear";
}
