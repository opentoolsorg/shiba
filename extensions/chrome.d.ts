declare namespace chrome {
  interface ChromeEvent<Listener> {
    addListener(listener: Listener): void;
  }

  namespace runtime {
    interface MessageSender {
      id?: string;
      url?: string;
      tab?: tabs.Tab;
    }

    interface Port {
      name: string;
      sender?: MessageSender;
      onMessage: ChromeEvent<(message: unknown) => void>;
      onDisconnect: ChromeEvent<() => void>;
      postMessage(message: unknown): void;
    }

    type MessageListener = (
      message: unknown,
      sender: MessageSender,
      sendResponse: (response: unknown) => void,
    ) => boolean | undefined;

    const id: string;
    const onConnect: ChromeEvent<(port: Port & { sender: MessageSender }) => void>;
    const onInstalled: ChromeEvent<() => void>;
    const onMessage: ChromeEvent<MessageListener>;
    const onMessageExternal: ChromeEvent<MessageListener>;

    function connect(options: { name: string }): Port;
    function getURL(path: string): string;
    function openOptionsPage(): Promise<void>;
    function sendMessage(message: unknown): Promise<unknown>;
  }

  namespace storage {
    const local: {
      get(keys: string | string[]): Promise<Record<string, unknown>>;
      remove(key: string): Promise<void>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    const onChanged: ChromeEvent<
      (changes: Record<string, { newValue?: unknown }>, area: string) => void
    >;
  }

  namespace tabs {
    interface Tab {
      active: boolean;
      id?: number;
      title?: string;
      url?: string;
      windowId: number;
    }

    type IdentifiedTab = Tab & { id: number };

    function create(options: { url: string; active?: boolean }): Promise<IdentifiedTab>;
    function get(id: number): Promise<IdentifiedTab>;
    function group(options: { groupId?: number; tabIds: number[] }): Promise<number>;
    function query(options: { active: boolean; currentWindow: boolean }): Promise<Tab[]>;
    function remove(ids: number | number[]): Promise<void>;
  }

  namespace tabGroups {
    interface TabGroup {
      id: number;
    }

    function get(id: number): Promise<TabGroup>;
    function update(
      id: number,
      options: { title: string; color: "blue"; collapsed: boolean },
    ): Promise<TabGroup>;
  }

  const action: { onClicked: ChromeEvent<(tab: tabs.Tab) => void> } | undefined;
  const sidePanel:
    | {
        open(options: { windowId: number }): Promise<void>;
        setPanelBehavior(options: { openPanelOnActionClick: boolean }): Promise<void>;
      }
    | undefined;

  namespace scripting {
    function executeScript<Args extends unknown[], Result>(injection: {
      target: { tabId: number };
      func: (...args: Args) => Result | Promise<Result>;
      args: Args;
    }): Promise<{ result?: Result }[]>;
  }
}
