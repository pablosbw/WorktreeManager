import { useShortcutLabels } from "../../shortcuts/runtime";
import { SidebarIcon } from "./Icons";
import { tooltip } from "./tooltip";

interface SidebarToggleButtonProps {
  action: "Expand" | "Collapse";
  onClick: () => void;
}

export function SidebarToggleButton({ action, onClick }: SidebarToggleButtonProps) {
  const shortcutLabel = useShortcutLabels();
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-6 h-6 flex items-center justify-center flex-shrink-0 rounded-md text-text-muted hover:text-text-primary hover:bg-bg-hover transition-colors cursor-pointer"
      {...tooltip(`${action} sidebar`, shortcutLabel("app.sidebar"))}
    >
      <SidebarIcon size={14} />
    </button>
  );
}
