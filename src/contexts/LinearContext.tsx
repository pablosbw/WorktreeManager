import { useMemo, type ReactNode } from "react";
import { issueTracker } from "../services/issueTracker";
import { LinearContext } from "./useLinear";

interface LinearProviderProps {
  apiKey: string | null;
  children: ReactNode;
}

export function LinearProvider({ apiKey, children }: LinearProviderProps) {
  const service = useMemo(() => (apiKey ? issueTracker(apiKey) : null), [apiKey]);

  return <LinearContext.Provider value={service}>{children}</LinearContext.Provider>;
}
