import { Shiba, type ShibaOptions } from "@shiba/sdk";
import { createContext, createElement, type ReactNode, useContext } from "react";

/** Narrow structural client seam used by the hooks. Tests and native shells may substitute their own implementation. */
export type AppCoreClient = Pick<Shiba, "threads" | "approvals" | "employees">;

export function createAppCoreClient(options: ShibaOptions): AppCoreClient {
  return new Shiba(options);
}

const AppCoreContext = createContext<AppCoreClient | null>(null);

export function ShibaAppCoreProvider(props: { client: AppCoreClient; children: ReactNode }) {
  return createElement(AppCoreContext.Provider, { value: props.client }, props.children);
}

export function useAppCoreClient(): AppCoreClient {
  const client = useContext(AppCoreContext);
  if (!client) throw new Error("ShibaAppCoreProvider is required.");
  return client;
}
