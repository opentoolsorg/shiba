/** What an AI employee gives back, for a team that has no AI key yet. Its own file, so Home loads the answers only for a person who asks. */
import { AGENT_TEMPLATES, BUSINESS_KITS, type BusinessType } from "@shiba/shared";
import type { JSX } from "react";
import { EXAMPLE_ANSWERS } from "./example-answers";

export function ExampleResult({ type }: { type: BusinessType }): JSX.Element {
  const { employee, answer } = EXAMPLE_ANSWERS[type];
  const name = AGENT_TEMPLATES.find(({ id }) => id === employee)?.name;
  return (
    <section aria-label="Example" className="flex w-full min-w-0 flex-col gap-3 text-[13px] text-(--fg) sm:pl-9">
      <p>Example. This answer was written in advance. Your AI employee writes its own when the key is connected.</p>
      {[{ title: `You write to ${name}`, text: BUSINESS_KITS[type].samples[employee] }, { title: `${name} answers`, text: answer }].map(({ title, text }) => (
        <div key={title} className="rounded-md bg-(--secondary) px-3 py-2">
          <h3 className="font-medium">{title}</h3>
          <p className="mt-1 whitespace-pre-wrap wrap-anywhere leading-6">{text}</p>
        </div>
      ))}
    </section>
  );
}
