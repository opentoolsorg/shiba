export function linuxChromeDesktopName(desktopName: string | undefined): string | undefined {
  const trimmed = desktopName?.trim();
  if (!trimmed) return undefined;
  return `${trimmed.replace(/\.desktop$/i, "")}.desktop`;
}

export function normalizedLinuxChromeDesktopName(
  current: string | undefined,
  desktopName: string | undefined,
): string | undefined {
  return linuxChromeDesktopName(desktopName) ?? current;
}
