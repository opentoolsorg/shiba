/** The message box on Home. In a team it sends the message to one employee. For a person it opens the chat with the text in place, because the model and the computer are chosen there. */
import { ArrowUp, ChevronDown } from "lucide-react";
import { type JSX, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { employeeRole } from "../employee-roles";
import { isImeComposing } from "../ime";
import { AgentAvatar } from "./AgentAvatar";
import { composerBoxClass, composerSendButtonClass, composerSendQuietButtonClass } from "./ui/button-classes";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "./ui/Menu";
import type { OrganizationEmployee } from "./WorkOrganizationView";

const storageKey = (workspaceId: string | undefined) => `shiba:home-employee:${workspaceId ?? "personal"}`;
function readPicked(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function Face({ employee }: { employee: OrganizationEmployee }): JSX.Element {
  return <AgentAvatar id={employee.id} name={employee.name} size={20} role={employeeRole(employee.slug, employee.config?.roleTemplateId)} mascotPreset={employee.config?.mascotPreset} look={employee.config?.look} avatar={employee.config?.avatar} decorative />;
}

export interface AskEmployeeProps {
  workspaceId?: string;
  /** Only the employees this person may chat with. Empty while they load. */
  employees: readonly OrganizationEmployee[];
  /** Another button on the page is the main one. */
  quiet?: boolean;
  onAsk: (employeeId: string, text: string) => Promise<void> | void;
  /** Says when the box starts or stops to hold text. */
  onDraft?: (drafting: boolean) => void;
}

export function AskEmployee({ workspaceId, employees, quiet = false, onAsk, onDraft }: AskEmployeeProps): JSX.Element {
  const key = storageKey(workspaceId);
  const hintId = useId();
  const [picked, setPicked] = useState(() => readPicked(key));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const employee = employees.find(({ id }) => id === picked) ?? employees[0];
  const message = text.trim();
  const label = workspaceId ? "Send" : "Open the chat with this message";
  // biome-ignore lint/correctness/useExhaustiveDependencies: the box grows with its text.
  useEffect(() => {
    const area = input.current;
    if (!area) return;
    area.style.height = "0px";
    area.style.height = `${Math.min(area.scrollHeight, 160)}px`;
  }, [text]);
  const pick = (id: string) => {
    setPicked(id);
    try {
      localStorage.setItem(key, id);
    } catch {
      // Storage is optional: the choice then lasts for this visit.
    }
  };
  const write = (value: string) => {
    setText(value);
    onDraft?.(value.trim() !== "");
  };
  const open = async () => {
    if (!employee || !message || busy) return;
    pick(employee.id);
    setBusy(true);
    await onAsk(employee.id, message);
    setBusy(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || isImeComposing(event.nativeEvent)) return;
    event.preventDefault();
    form.current?.requestSubmit();
  };
  return (
    <form ref={form} aria-label="Message an AI employee" onSubmit={(event) => { event.preventDefault(); void open(); }}>
      <div className={`${composerBoxClass} flex flex-col gap-1 px-2.5 py-2`}>
        <textarea
          ref={input}
          aria-label="What do you need done?"
          aria-describedby={hintId}
          placeholder="What do you need done?"
          value={text}
          rows={1}
          maxLength={5000}
          onChange={(event) => write(event.target.value)}
          onKeyDown={onKeyDown}
          className="max-h-40 min-h-14 w-full min-w-0 resize-none bg-transparent px-2 pt-2 pb-1 text-base leading-6 text-(--fg) placeholder:text-(--muted-foreground-3) focus:outline-hidden sm:text-[15px]"
        />
        <div className="flex min-w-0 items-center justify-between gap-2">
          {employee ? (
            <Menu>
              <MenuTrigger aria-label={`To: ${employee.name}. Choose an AI employee`} className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-full px-2.5 text-[13px] text-(--muted-foreground-1) transition-colors hover:bg-(--secondary) hover:text-(--fg) focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ring)">
                <span>To:</span>
                <Face employee={employee} />
                <span className="truncate font-medium text-(--fg)">{employee.name}</span>
                <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
              </MenuTrigger>
              <MenuContent align="start" className="w-64 max-w-[calc(100vw-2rem)]">
                <MenuRadioGroup value={employee.id} onValueChange={(id) => { if (typeof id === "string") pick(id); }}>
                  {employees.map((item) => (
                    <MenuRadioItem key={item.id} value={item.id} closeOnSelect>
                      <Face employee={item} />
                      <span className="min-w-0 truncate">{item.name}</span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuContent>
            </Menu>
          ) : <span />}
          <button type="submit" aria-label={label} title={label} disabled={!employee || !message || busy} className={quiet ? composerSendQuietButtonClass : composerSendButtonClass}>
            <ArrowUp aria-hidden="true" className="size-4" strokeWidth={2.5} />
          </button>
        </div>
      </div>
      <p id={hintId} className="mt-1.5 px-3 text-[12px] leading-5 text-(--muted-foreground-2)">{workspaceId ? `${employee?.name ?? "The employee"} answers in a chat that only you can see.` : "This opens the chat with your message in it. You press Send there."}</p>
    </form>
  );
}
