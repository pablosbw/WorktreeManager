import { ReactNode, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AgentIcon } from "../ui/Icons";
import { LinearLogo } from "../ui/agentLogos";
import { agentPresentation } from "../../services/agents";
import {
  conversationTarget,
  issueIdentifier,
  REFERENCE_CHIP_CLASS,
  referenceKindLabel,
} from "./composerReferences";
import { useTaskConversations } from "./taskConversationContext";
import { useLinearOrgUrlKey } from "../../contexts/useWorkspaceTasks";
import { isClickUpOrg, linearIssueUrl } from "../../utils";

/** A `wtm://` reference as the composer and the chat show it: a conversation's opens it, an issue's opens it in its tracker. */
export function ReferenceChip({ url, children }: { url: string; children: ReactNode }) {
  const conversations = useTaskConversations();
  const orgUrlKey = useLinearOrgUrlKey();
  const tracker = isClickUpOrg(orgUrlKey) ? "ClickUp" : "Linear";
  const [openError, setOpenError] = useState<string | null>(null);
  const target = conversationTarget(url);
  const issue = issueIdentifier(url);
  const content = (
    <>
      {issue && tracker === "Linear" && (
        <LinearLogo size="0.75rem" className="shrink-0" aria-hidden="true" />
      )}
      {target?.agent && (
        <AgentIcon
          agent={target.agent}
          size={12}
          className={`shrink-0 ${agentPresentation(target.agent).tone.text}`}
        />
      )}
      <span className="min-w-0 truncate">{children}</span>
    </>
  );
  const open =
    target && conversations
      ? { title: "Open conversation", run: () => void conversations.open(target) }
      : issue
        ? {
            title: `Open in ${tracker}`,
            run: () =>
              void openUrl(linearIssueUrl(issue, orgUrlKey)).then(
                () => setOpenError(null),
                () => setOpenError(`Could not open ${tracker}`)
              ),
          }
        : null;
  if (!open)
    return (
      <span className={REFERENCE_CHIP_CLASS} title={referenceKindLabel(url)}>
        {content}
      </span>
    );
  return (
    <button
      type="button"
      className={`${REFERENCE_CHIP_CLASS} cursor-pointer hover:bg-bg-hover hover:text-text-primary`}
      title={openError ?? open.title}
      onMouseDown={(event) => event.preventDefault()}
      onClick={open.run}
    >
      {content}
    </button>
  );
}
