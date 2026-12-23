/**
 * The parts of the menu that need the menu, dialog or list library. They load
 * after the first paint, because the menu itself shows without them.
 */
import { lazyMenu } from "../lazy-menu";
import { lazyView } from "../lazy-view";
import { DrawerNotLoaded } from "./DrawerNotLoaded";

export const AccountMenu = lazyMenu(() => import("./rail-menus").then((m) => ({ default: m.AccountMenu })));
export const WorkspaceHeaderMenu = lazyMenu(() => import("./rail-menus").then((m) => ({ default: m.WorkspaceHeaderMenu })));
// The two parts below it have the same file, so they load whenever the drawer does.
export const NavigationDrawer = lazyView(() => import("./navigation-drawer").then((m) => ({ default: m.NavigationDrawer })), { quiet: true, failed: DrawerNotLoaded });
export const DrawerThreads = lazyView(() => import("./navigation-drawer").then((m) => ({ default: m.DrawerThreads })), { quiet: true });
export const AgentSidebar = lazyView(() => import("./navigation-drawer").then((m) => ({ default: m.AgentSidebar })), { quiet: true });

export const RAIL_PARTS = [AccountMenu, WorkspaceHeaderMenu, NavigationDrawer, DrawerThreads, AgentSidebar];
