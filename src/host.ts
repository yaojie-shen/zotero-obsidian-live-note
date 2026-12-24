import { config } from "./native/catalog";
import { msg } from "./native/locale";
import { mount } from "./native";
import type { Command } from "./native/export";

import { exportAccess } from "./native/access";

declare const Zotero: any, IOUtils: any, renderTemplate: (s: string) => string;
let access: ReturnType<typeof exportAccess> | undefined;
export function initialize() {
  access = exportAccess(Zotero, IOUtils, renderTemplate);
  Zotero.ObsidianLiveExport = access;
}
const windows = new Map<any, ReturnType<typeof mount>>();
let menu: string | undefined;
let queue = Promise.resolve();

// Manual actions and native saves must never race each other's disk checks.
function serial(f: () => Promise<void>) {
  const task = queue.then(f);
  queue = task.catch((e) => Zotero.logError(e));
  return task;
}

export function selectedParent(items: any[]) {
  const item = items.length === 1 && items[0];
  if (!item || item.deleted) return;
  const parent = item.isRegularItem() ? item : item.parentItem;
  if (parent?.isRegularItem() && !parent.deleted) return parent;
}

type Context = {
  items: any[];
  menuElem: Element;
  setVisible(visible: boolean): void;
};

function registerMenu() {
  // Set labels when Zotero builds the popup. A window that was already
  // open during an upgrade can retain the previous Fluent resource list.
  const commands: Record<Command, string> = {
    open: "Open in Obsidian",
    create: "Create Obsidian Note…",
    refresh: "Refresh Entire Note from Zotero…",
  };
  const label = (ctx: Context, action: Command | "actions") => {
    ctx.menuElem.setAttribute("data-olv-command", action);
    ctx.menuElem.setAttribute(
      "label",
      action === "actions" ? "Obsidian Live Note" : msg(commands[action]),
    );
  };
  return Zotero.MenuManager?.registerMenu({
    menuID: "obsidian-live-actions",
    pluginID: "obsidian-live-note@yaojie.local",
    target: "main/library/item",
    menus: [
      {
        menuType: "submenu",
        onShowing(_: Event, ctx: Context) {
          label(ctx, "actions");
          ctx.setVisible(!!config(Zotero).root && !!selectedParent(ctx.items));
        },
        menus: (Object.keys(commands) as Command[]).map((command) => ({
          menuType: "menuitem",
          onShowing(_: Event, ctx: Context) {
            label(ctx, command);
          },
          onCommand(_: Event, ctx: Context) {
            const parent = selectedParent(ctx.items);
            const win = ctx.menuElem.ownerDocument.defaultView;
            if (parent) windows.get(win)?.command(parent, command);
          },
        })),
      },
    ],
  });
}

export function start(w: any) {
  if (windows.has(w)) return;
  if (!menu) menu = registerMenu();
  windows.set(w, mount(w, serial));
}
export function unload(w: any) {
  // MenuManager caches closed popups until the next context-menu build.
  w.document
    .querySelector('#zotero-itemmenu [data-olv-command="actions"]')
    ?.remove();
  windows.get(w)?.detach();
  windows.delete(w);
}
export async function shutdown() {
  access?.close();
  if (Zotero.ObsidianLiveExport === access) delete Zotero.ObsidianLiveExport;
  access = undefined;
  for (const w of windows.keys()) unload(w);
  if (menu) Zotero.MenuManager.unregisterMenu(menu);
  menu = undefined;
  await queue;
}
