/**
 * The parts of the menu that need the menu, dialog or list library. They load
 * after the first paint, because the menu itself shows without them.
 */
import { lazyMenu } from "../lazy-menu";
import { lazyView } from "../lazy-view";
import { DrawerNotLoaded } from "./DrawerNotLoaded";

export const AccountMenu = lazyMenu(() => import("./rail-menus").then((m) => ({ default: m.AccountMenu })));
export const MoreMenu = lazyMenu(() => import("./rail-menus").then((m) => ({ default: m.MoreMenu })));
export const WorkspaceHeaderMenu = lazyMenu(() => import("./rail-menus").then((m) => ({ default: m.WorkspaceHeaderMenu })));
export const NavigationDrawer = lazyView(() => import("./navigation-drawer").then((m) => ({ default: m.NavigationDrawer })), { quiet: true, failed: DrawerNotLoaded });
export const ChatListDrawer = lazyView(() => import("./navigation-drawer").then((m) => ({ default: m.ChatListDrawer })), { quiet: true, failed: DrawerNotLoaded });

export const RAIL_PARTS = [AccountMenu, MoreMenu, WorkspaceHeaderMenu, NavigationDrawer, ChatListDrawer];
