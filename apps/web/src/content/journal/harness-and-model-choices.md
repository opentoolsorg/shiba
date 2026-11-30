---
title: How to choose a coding harness and model for an AI task
description: Choose a supported harness and model pairing for the task, then verify the result with evidence instead of unsupported speed or quality claims.
pubDate: 2026-09-16
updatedDate: 2026-11-30
category: guide
summary: Match the configured harness and model to the task, then judge the result by reviewable evidence.
---

![A coding harness and model are selected for one task](/blog/harness-and-model-choices.png)

Choose a coding harness and model by the task they need to complete and the evidence you can review afterward. A model name or a passing adapter test does not tell you whether a configuration will work for your repository.

In Shiba, supported combinations and authentication requirements depend on the selected run mode. Check the current configuration before you approve execution.

## Start with the task

List the work the agent must do: inspect files, edit code, run tests, or use a specific tool. A small, well-scoped task may not need the same context or access as a larger repository change.

Define the output before comparing providers. Decide what a reviewer must inspect, such as a diff, generated file, or test result.

## Understand the harness and model

The harness is the coding CLI and its tool behavior. The model supplies the language-model responses that the harness uses. A harness can support several models, but the supported pairings, setup, and permissions can differ.

Treat each combination as its own configuration. Do not assume a model can be used with every harness or account type.

## Check authentication and permissions

Read the [model authentication guide](/docs/model-auth/) before choosing a lane. Confirm how the selected mode authenticates, where credentials are held, and what network access the task receives.

The [security guide](/docs/security/) explains the credential boundary. A configuration that starts successfully does not by itself prove that a live model request will succeed.

## Decide how to judge the result

Use task-specific checks. A focused test can catch a regression; a diff review can catch an unwanted change; a live provider run can show whether the configured account and model work together.

Do not publish speed, cost, or quality rankings without measurements from comparable tasks and configurations. The [Readiness page](/docs/readiness/) separates tested code from live integration evidence.

## What does a passing harness test prove?

It proves only the behavior that the test exercises. Parser tests and unit tests do not establish provider quality, live model inference, or successful execution in a deployed account.

Review [how Shiba handles coding credentials](/blog/credentials-that-never-enter-the-container/) and the [current runtime limits](/docs/runtime-limits/) before choosing a run configuration.
