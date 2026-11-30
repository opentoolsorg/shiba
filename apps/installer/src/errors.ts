export class InstallerError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "InstallerError";
    this.code = code;
  }
}

export class ManualPrerequisiteError extends InstallerError {
  readonly manualSteps: string[];

  constructor(message: string, manualSteps: string[]) {
    super("manual_prerequisite", message);
    this.name = "ManualPrerequisiteError";
    this.manualSteps = manualSteps;
  }
}

export class RetryableStepError extends InstallerError {
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs = 10_000, code = "retryable") {
    super(code, message);
    this.name = "RetryableStepError";
    this.retryAfterMs = retryAfterMs;
  }
}

export class UserInputError extends InstallerError {
  constructor(message: string) {
    super("invalid_input", message);
    this.name = "UserInputError";
  }
}

const quotedSensitiveAssignment =
  /(access_token|refresh_token|id_token|client_secret|code_verifier|authorization|cookie|set-cookie|token|secret)(\s*[=:]\s*")([^"]+)/giu;
const sensitiveAssignment =
  /(access_token|refresh_token|id_token|client_secret|code_verifier|authorization|cookie|set-cookie|token|secret)(\s*[=:]\s*|"?\s*:\s*")([^\s",;&]+)/giu;
const bearerToken = /Bearer\s+[A-Za-z0-9._~+/=-]+/giu;
const oauthQuery =
  /([?&](?:code|access_token|refresh_token|id_token|client_secret|state)=)[^&\s]+/giu;

export function sanitizeErrorText(input: unknown, maxLength = 360): string {
  const raw = input instanceof Error ? input.message : String(input ?? "unknown error");
  let sanitized = raw
    .replace(bearerToken, "Bearer [redacted]")
    .replace(
      quotedSensitiveAssignment,
      (_match, key: string, separator: string) => `${key}${separator}[redacted]"`,
    )
    .replace(
      sensitiveAssignment,
      (_match, key: string, separator: string) => `${key}${separator}[redacted]`,
    )
    .replace(oauthQuery, "$1[redacted]")
    .replace(/\s+/gu, " ")
    .trim();
  if (sanitized.length > maxLength) sanitized = `${sanitized.slice(0, maxLength - 1)}…`;
  return sanitized || "unknown error";
}

export function sanitizedErrorRecord(error: unknown): {
  message: string;
  code?: string;
  manualSteps?: string[];
} {
  if (error instanceof ManualPrerequisiteError) {
    return {
      message: sanitizeErrorText(error.message),
      code: error.code,
      manualSteps: error.manualSteps.map((step) => sanitizeErrorText(step, 500)),
    };
  }
  if (error instanceof InstallerError) {
    return { message: sanitizeErrorText(error.message), code: error.code };
  }
  return { message: sanitizeErrorText(error) };
}
