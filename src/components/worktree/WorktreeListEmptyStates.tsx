import { Button } from "../ui/Button";
import { FolderIcon, CodeBranchIcon, SidebarIcon } from "../ui/Icons";
import { useShortcutLabels } from "../../shortcuts/runtime";

interface WorktreeNoRepoPlaceholderProps {
  sidebarCollapsed: boolean;
  onExpandSidebar: () => void;
}

export function WorktreeNoRepoPlaceholder({
  sidebarCollapsed,
  onExpandSidebar,
}: WorktreeNoRepoPlaceholderProps) {
  const shortcutLabel = useShortcutLabels();
  return (
    <div className="flex-1 flex flex-col min-w-0">
      {sidebarCollapsed && (
        <div
          className="flex items-center px-6 h-12 border-b border-border flex-shrink-0"
          data-drag-region
        >
          <button
            type="button"
            onClick={onExpandSidebar}
            className="w-6 h-6 flex items-center justify-center rounded-md text-text-muted hover:text-text-primary hover:bg-bg-hover transition-colors cursor-pointer"
            title={`Expand sidebar (${shortcutLabel("app.sidebar")})`}
          >
            <SidebarIcon size={14} />
          </button>
        </div>
      )}
      <div className="flex-1 flex items-center justify-center" data-drag-region>
        <div className="text-center">
          <div className="w-12 h-12 rounded-xl bg-bg-tertiary flex items-center justify-center mx-auto mb-3">
            <FolderIcon className="text-text-muted" />
          </div>
          <p className="text-sm text-text-muted">Select a workspace or add one to get started</p>
        </div>
      </div>
    </div>
  );
}

interface WorktreeEmptyWorktreesProps {
  onCreateFirst: () => void;
}

export function WorktreeEmptyWorktrees({ onCreateFirst }: WorktreeEmptyWorktreesProps) {
  return (
    <div className="flex items-center justify-center h-full">
      <div className="text-center">
        <div className="w-12 h-12 rounded-xl bg-bg-tertiary flex items-center justify-center mx-auto mb-3">
          <CodeBranchIcon className="text-text-muted" />
        </div>
        <p className="text-sm text-text-muted mb-3">No active tasks</p>
        <Button onClick={onCreateFirst} className="text-xs">
          Create your first task
        </Button>
      </div>
    </div>
  );
}
