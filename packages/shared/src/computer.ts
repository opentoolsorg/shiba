/**
 * Run-computer wire constants shared by the dashboard, Worker, MCP clients,
 * and the in-sandbox desktop driver. These are deliberately additive: legacy
 * records without `computerDisplay` keep the original 1280x800 desktop.
 */
import { z } from "zod";

/** Bounded desktop sizes a human may approve for a cloud computer run. */
export const COMPUTER_DISPLAYS = ["1024x768", "1280x800", "1440x900", "1920x1080"] as const;
export type ComputerDisplay = (typeof COMPUTER_DISPLAYS)[number];
export const DEFAULT_COMPUTER_DISPLAY: ComputerDisplay = "1280x800";
export const computerDisplaySchema = z.enum(COMPUTER_DISPLAYS);

export interface ComputerDisplayDimensions {
  width: number;
  height: number;
}

/** Parse a bounded display preset; unknown values fail closed to the legacy default. */
export function computerDisplayDimensions(display?: string | null): ComputerDisplayDimensions {
  switch (display) {
    case "1024x768":
      return { width: 1024, height: 768 };
    case "1440x900":
      return { width: 1440, height: 900 };
    case "1920x1080":
      return { width: 1920, height: 1080 };
    case "1280x800":
    default:
      return { width: 1280, height: 800 };
  }
}

/** Click consequences the driver treats as risky and requires `confirm: true` for. */
export const RISKY_COMPUTER_CLICKS = ["submit", "buy", "delete"] as const;
export type RiskyComputerClick = (typeof RISKY_COMPUTER_CLICKS)[number];
export const riskyComputerClickSchema = z.enum(RISKY_COMPUTER_CLICKS);
