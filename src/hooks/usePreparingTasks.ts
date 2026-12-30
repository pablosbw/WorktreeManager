import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { countTaskSetups, getPreparingTasks, subscribeTaskSetup } from "../services/taskSetup";

export const usePreparingTasks = () => useSyncExternalStore(subscribeTaskSetup, getPreparingTasks);

/** Lets the native side ask before closing the app while tasks are being set up. */
export function useReportTaskSetups() {
  const count = useSyncExternalStore(subscribeTaskSetup, countTaskSetups);
  useEffect(() => {
    void invoke("set_task_setups_in_progress", { count }).catch(() => undefined);
  }, [count]);
}
