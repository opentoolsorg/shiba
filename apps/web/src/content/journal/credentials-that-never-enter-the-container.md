---
title: How Shiba keeps coding credentials out of the sandbox
description: Learn where Shiba holds model and GitHub credentials, how per-run egress attaches them, and which authentication mode has different limits.
pubDate: 2026-09-15
updatedDate: 2026-11-30
category: guide
summary: Supported coding modes keep provider and GitHub secrets outside the container, with access attached at a scoped boundary.
---

![A credential path stays outside the coding container](/blog/credentials-that-never-enter-the-container.png)

For supported provider-backed coding modes, Shiba keeps real model credentials outside the task container. The Worker forwards model requests through a controlled egress path, and it attaches GitHub credentials only for an approved repository scope.

That boundary depends on the authentication mode. Some modes have different limits, so review the current configuration docs before enabling one.

## What reaches the coding container

In the standard provider-backed path, the harness receives a placeholder instead of the real provider key. When it sends a model request, the request passes through the Sandbox egress boundary and the Worker forwards it using the configured provider credentials.

The container does not need to read the real key from a file or environment variable. This reduces exposure, but it does not make arbitrary task content safe. Avoid placing secrets in prompts or repositories.

## How GitHub access is scoped

The Worker attaches GITHUB_TOKEN outside the container. Before a clone, the run establishes an approved repository scope. Requests to other repositories are refused rather than receiving the same authorization.

The [security guide](/docs/security/) explains the boundary and its limits. A token with broad GitHub permissions still deserves least-privilege configuration.

## Authentication modes can differ

Do not assume every model lane uses the same credential path. The [model authentication guide](/docs/model-auth/) lists the supported modes and their differences. In particular, the opt-in profile-based Google OAuth path keeps its OAuth credentials inside the container profile and does not meet the same Worker-only boundary.

The exact mode matters more than a general statement that credentials stay out of the sandbox.

## What should you verify before a real run?

Check which harness and authentication mode the task will use. Confirm the repository scope, configured provider, and the failure behavior when credentials are absent or rejected. Then review the dated evidence on the [Readiness page](/docs/readiness/).

These boundaries have targeted tests, but test coverage does not prove that a live provider request succeeded. If a run fails at the provider boundary, the result should remain an error rather than appear complete. See [what happens when an AI coding run fails](/blog/what-a-failed-run-looks-like/).

## Does every authentication mode keep credentials out of the container?

No. Standard provider-backed and GitHub paths keep their real credentials outside the task container, but the profile-based Google OAuth path has a different boundary. Read the mode-specific security notes before using it.
