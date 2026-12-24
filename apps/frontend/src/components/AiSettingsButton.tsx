import type { EmployeeRuntimeErrorCode } from "@shiba/shared";
import type { JSX } from "react";
import { viewButtonClass } from "./ui/button-classes";

/** A second try does not end these. Somebody has to change the key or the account first. */
export const isKeyProblem = (code: EmployeeRuntimeErrorCode | undefined): boolean => code === "bad_key" || code === "no_credit" || code === "no_key";

/** Stands beside an error. `onOpen` is there only for a person who may change the settings. */
export function AiSettingsButton({ code, onOpen }: { code?: EmployeeRuntimeErrorCode; onOpen?: () => void }): JSX.Element | null {
  if (!onOpen || !isKeyProblem(code)) return null;
  return <button type="button" className={`${viewButtonClass} shrink-0`} onClick={onOpen}>Open AI settings</button>;
}
