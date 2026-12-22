---
title: Write your own sandbox provider
description: Add a sandbox adapter for your own containers or VMs with the @shiba/sandbox package, test it, and see what it needs to run tasks.
---

This page is for developers who want Shiba to use their own containers or virtual machines. You write an adapter and register it by name. The built-in providers use the same function.

> **Read this first.** Shiba runs coding and file tasks only on a provider that controls outgoing traffic. Your adapter must set `edgeEgressEnforcement: true` and have a `pinEgress` method that enforces it. Never set this value to `true` if it is not. A run could then send your keys or code anywhere.

## Write the adapter

```typescript
import {
  registerSandboxProvider,
  type SandboxProvider,
  type SandboxProviderFactoryContext,
} from "@shiba/sandbox";

registerSandboxProvider("my-hypervisor", (ctx: SandboxProviderFactoryContext): SandboxProvider => {
  const timeoutMs = ctx.config.options.timeoutMs;
  return {
    id: "my-hypervisor",
    capabilities: {
      edgeEgressEnforcement: false,
      previewUrls: false,
      snapshots: false,
      streamingExec: true,
      backgroundProcesses: false,
      rawProviderHandle: true,
    },
    async get(instanceId) {
      // Start or attach the VM or container for instanceId.
      return {
        id: instanceId,
        capabilities: this.capabilities,
        async exec(command, opts) {
          // Run the command. Stop it after opts?.timeoutMs ?? timeoutMs.
          return { stdout: "", stderr: "", exitCode: 0 };
        },
        async writeFile() {},
        async readFile() {
          return { kind: "utf8", content: "" };
        },
        async gitCheckout() {},
        async destroy() {},
        raw() {
          return { hypervisor: "native-handle" };
        },
      };
    },
    async destroy(instanceId) {
      // Remove it. A second call must not fail.
    },
  };
});
```

The code above is a skeleton. Each empty method needs your own code.

| Capability | Set it to `true` only if |
| --- | --- |
| `edgeEgressEnforcement` | Something outside the sandbox checks each outgoing request |
| `previewUrls` | `exposePort` returns a link that is protected by a token |
| `snapshots` | You can save a container and start it again |
| `streamingExec` | `exec` sends output while the command runs |
| `backgroundProcesses` | `startProcess` works |
| `rawProviderHandle` | `raw()` returns your native object |

## Load it

1. Save the file, for example as `apps/backend/src/sandbox/my-provider.ts`.
2. Import it from `apps/backend/src/sandbox/custom-providers.ts`:

   ```typescript
   import "./my-provider.js";
   ```

3. Set `SHIBA_SANDBOX_PROVIDER=my-hypervisor`.
4. If your adapter does not control outgoing traffic, also set `SHIBA_SANDBOX_ALLOW_UNENFORCED_EGRESS=1`. Shiba then loads it for tests, but still refuses tasks.

You can also set `SHIBA_SANDBOX_PLUGIN` to the id of a module that registers the provider. Shiba loads the module when it starts. If the module fails to load, Shiba shows no error. Look for your provider in **Settings → Sandbox**.

## Test it

Run the same tests that the built-in adapters use:

```typescript
import { describeSandboxProviderContract } from "@shiba/sandbox/contract";

describeSandboxProviderContract("my-hypervisor", () => createMyProvider());
```

`createMyProvider` is your own function that returns the provider. The tests are in [`packages/sandbox/src/contract-suite.ts`](https://github.com/opentoolsorg/shiba/blob/main/packages/sandbox/src/contract-suite.ts). They check files, commands and cleanup. They do not check your traffic control, so test that yourself.

All settings are in [Sandbox providers](/docs/sandbox-providers/#settings).

## Related

- [Sandbox providers](/docs/sandbox-providers/): compare the built-in providers.
- [Security](/docs/security/): the limits that an adapter must keep.
- [Adapter template](https://github.com/opentoolsorg/shiba/blob/main/packages/sandbox/adapters/ADAPTER-TEMPLATE.md): a longer checklist in the repository.
