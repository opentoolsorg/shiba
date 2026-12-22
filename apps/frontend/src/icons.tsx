/**
 * lucide-react compatibility layer backed by Hugeicons free set.
 *
 * The dashboard's imports (`from "lucide-react"`) resolve here via the Vite
 * alias in vite.config.ts. Each export keeps the lucide name so call sites are
 * unchanged while the rendered glyphs come from @hugeicons/core-free-icons.
 *
 * Keep only re-exports here. icon-sets/package.json tells the bundler that the
 * sets have no side effects, so each set loads with the code that uses it.
 */

export type { LucideIcon } from "./icon-sets/define-icon";
export * from "./icon-sets/conversation";
export * from "./icon-sets/dashboard";
export * from "./icon-sets/sign-in";
export * from "./icon-sets/views";
