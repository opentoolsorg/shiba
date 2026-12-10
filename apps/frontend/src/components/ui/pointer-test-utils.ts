import { fireEvent } from "@testing-library/react";
import { compile } from "tailwindcss";

export function pointerClick(element: Element): void {
  const init = { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1 };
  fireEvent.pointerDown(element, init);
  fireEvent.mouseDown(element, { button: 0, buttons: 1 });
  fireEvent.pointerUp(element, { ...init, buttons: 0 });
  fireEvent.mouseUp(element, { button: 0 });
  fireEvent.click(element, { button: 0 });
}

export async function injectTailwindUtilities(markup: string): Promise<void> {
  const compiler = await compile("@tailwind utilities;");
  const candidates = [...new Set(markup.match(/[^\s"'<>=`]+/g) ?? [])];
  const style = document.createElement("style");
  style.textContent = compiler.build(candidates).replace(/@layer [\w-]+;/g, "");
  document.head.append(style);
}

export function removeInjectedStyles(): void {
  for (const style of document.head.querySelectorAll("style")) style.remove();
}
