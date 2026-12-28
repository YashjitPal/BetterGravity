// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const source = readFileSync("community/plugins/compact/index.js", "utf8");

let cleanups: (() => void)[];
let observers: { selector: string; cb: (el: Element) => void }[];

function startCompact() {
  const toast = vi.fn();
  const plugin = {
    dom: {
      observe: (selector: string, cb: (el: Element) => void) => {
        observers.push({ selector, cb });
        for (const el of document.querySelectorAll(selector)) cb(el);
        return () => {
          observers = observers.filter((o) => o.cb !== cb);
        };
      }
    },
    ui: { toast },
    onDispose: (fn: () => void) => cleanups.push(fn)
  };
  new Function("plugin", source)(plugin);
  return { toast };
}

function mountComposer(text = "") {
  const wrap = document.createElement("div");
  wrap.setAttribute("data-testid", "agent-input-box");
  const box = document.createElement("div");
  box.setAttribute("contenteditable", "true");
  Object.defineProperty(box, "innerText", {
    configurable: true,
    get: () => box.textContent ?? "",
    set: (v: string) => {
      box.textContent = v;
    }
  });
  box.textContent = text;
  wrap.append(box);
  document.body.append(wrap);
  return box;
}

function notifyMenu(menu: Element) {
  for (const obs of observers) {
    if (obs.selector === "[data-mention-menu]") obs.cb(menu);
  }
}

// Regression test for Compact hijacking native slash-command autocomplete:
// previously it force-selected itself and hid [aria-label="Searching"] /
// empty-state indicators permanently during transient loading states.
describe("compact plugin mention-menu handling", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    cleanups = [];
    observers = [];
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    while (cleanups.length) cleanups.pop()!();
    delete (window as unknown as Record<string, unknown>)["__bettergravity_compact_cleanup"];
    vi.restoreAllMocks();
  });

  it("does not steal selection or hide Searching indicator on empty slash query", () => {
    const box = mountComposer("");
    startCompact();

    box.dispatchEvent(new InputEvent("beforeinput", { data: "/", bubbles: true }));
    box.textContent = "/";
    box.dispatchEvent(new InputEvent("input", { bubbles: true }));

    const menu = document.createElement("div");
    menu.setAttribute("data-mention-menu", "");
    const list = document.createElement("div");
    list.className = "max-h-64";
    const searching = document.createElement("div");
    searching.setAttribute("aria-label", "Searching");
    searching.textContent = "Searching…";
    list.append(searching);
    menu.append(list);
    document.body.append(menu);
    notifyMenu(menu);

    const compactOpt = menu.querySelector<HTMLElement>('[data-compact-option="true"]');
    expect(compactOpt).not.toBeNull();
    expect(compactOpt?.getAttribute("aria-selected")).toBe("false");
    expect(searching.style.display).not.toBe("none");

    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    box.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
  });

  it("restores hidden empty indicators and yields auto-selection when native options load", async () => {
    const box = mountComposer("");
    const { toast } = startCompact();

    box.dispatchEvent(new InputEvent("beforeinput", { data: "/", bubbles: true }));
    box.textContent = "/c";
    box.dispatchEvent(new InputEvent("input", { bubbles: true }));

    const menu = document.createElement("div");
    menu.setAttribute("data-mention-menu", "");
    const list = document.createElement("div");
    list.className = "max-h-64";
    const empty = document.createElement("div");
    empty.className = "text-xs py-1 px-2";
    empty.textContent = "No results";
    list.append(empty);
    menu.append(list);
    document.body.append(menu);
    notifyMenu(menu);

    const compactOpt = menu.querySelector<HTMLElement>('[data-compact-option="true"]')!;
    expect(compactOpt.getAttribute("aria-selected")).toBe("true");
    expect(empty.style.display).toBe("none");

    const nativeOpt = document.createElement("div");
    nativeOpt.setAttribute("role", "option");
    nativeOpt.setAttribute("aria-selected", "true");
    nativeOpt.textContent = "commit";
    list.append(nativeOpt);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(compactOpt.getAttribute("aria-selected")).toBe("false");
    expect(empty.style.display).toBe("");
    expect(empty.hasAttribute("data-compact-hidden")).toBe(false);

    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    box.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    expect(toast).not.toHaveBeenCalled();
  });

  it("ignores modifier Tab/Enter and non-Element pointerdown targets", () => {
    const box = mountComposer("");
    const { toast } = startCompact();

    box.dispatchEvent(new InputEvent("beforeinput", { data: "/", bubbles: true }));
    box.textContent = "/co";
    box.dispatchEvent(new InputEvent("input", { bubbles: true }));

    const menu = document.createElement("div");
    menu.setAttribute("data-mention-menu", "");
    menu.append(document.createElement("div"));
    document.body.append(menu);
    notifyMenu(menu);

    const shiftTab = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    box.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(false);
    expect(toast).not.toHaveBeenCalled();

    expect(() => {
      document.dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
    }).not.toThrow();

    const plainEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    box.dispatchEvent(plainEnter);
    expect(plainEnter.defaultPrevented).toBe(true);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("works on the first try for fast /co input, hidden Searching, and reused menus", async () => {
    const box = mountComposer("");
    const { toast } = startCompact();

    const menu = document.createElement("div");
    menu.setAttribute("data-mention-menu", "");
    const list = document.createElement("div");
    list.className = "max-h-64";
    const searching = document.createElement("div");
    searching.setAttribute("aria-label", "Searching");
    searching.style.display = "none";
    list.append(searching);
    menu.append(list);
    document.body.append(menu);

    // Jump straight to "/co" (no intermediate "/" event) and press Tab at once.
    box.textContent = "/co";
    box.dispatchEvent(new InputEvent("input", { data: "/co", bubbles: true }));
    const firstTab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    box.dispatchEvent(firstTab);
    expect(firstTab.defaultPrevented).toBe(true);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(menu.style.display).toBe("none");

    // Reusing the same [data-mention-menu] node clears the temporary hide.
    box.textContent = "/c";
    box.dispatchEvent(new InputEvent("input", { data: "/c", bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(menu.style.display).toBe("");
    expect(menu.hasAttribute("data-compact-menu-hidden")).toBe(false);
  });
});
