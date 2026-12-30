import { expect, it, vi } from "vitest";
import { bindingById, bindings, conflicts, formatShortcut, matches, shortcut } from "./catalog";

vi.mock("../platform", () => ({ IS_WINDOWS: true }));

it("replaces Cmd with Ctrl in every default without conflicts", () => {
  for (const entry of bindings) {
    const labels = entry.defaults.map(formatShortcut);
    expect(labels.join()).not.toMatch(/Win|[⌘⌃⌥⇧]/);
    expect(new Set(labels).size).toBe(labels.length);
    if (entry.editable) expect(conflicts(entry, entry.defaults, {})).toEqual([]);
  }
  expect(bindingById.get("chat.mode")!.defaults).toEqual([shortcut("m", "ctrl", "shift")]);
  expect(formatShortcut(shortcut("k", "alt", "ctrl"))).toBe("Ctrl+Alt+K");
});

it("matches Ctrl+Shift+number, which Windows reports as a symbol", () => {
  const modifiers = { ctrlKey: true, shiftKey: true, altKey: false, metaKey: false };
  const event = { key: "!", code: "Digit1", ...modifiers } as KeyboardEvent;
  const workspace = (i: number) => bindingById.get(`palette.workspace.${i}`)!.defaults[0];
  expect(matches(event, workspace(1))).toBe(true);
  expect(matches(event, workspace(2))).toBe(false);
});
