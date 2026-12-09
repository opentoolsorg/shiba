import { fireEvent } from "@testing-library/react";
import postcss from "postcss";
import tailwindcss from "tailwindcss";
import config from "../../../tailwind.config";

export function pointerClick(element: Element): void {
  const init = { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1 };
  fireEvent.pointerDown(element, init);
  fireEvent.mouseDown(element, { button: 0, buttons: 1 });
  fireEvent.pointerUp(element, { ...init, buttons: 0 });
  fireEvent.mouseUp(element, { button: 0 });
  fireEvent.click(element, { button: 0 });
}

export async function injectTailwindUtilities(markup: string): Promise<void> {
  const result = await postcss([tailwindcss({ ...config, content: [{ raw: markup }], corePlugins: { preflight: false } })]).process("@tailwind utilities;", { from: undefined });
  const style = document.createElement("style");
  style.textContent = result.css;
  document.head.append(style);
}

export function removeInjectedStyles(): void {
  for (const style of document.head.querySelectorAll("style")) style.remove();
}
