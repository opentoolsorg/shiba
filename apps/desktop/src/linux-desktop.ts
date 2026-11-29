export function linuxChromeDesktopName(desktopName: string | undefined): string | undefined {
  const trimmed = desktopName?.trim();
  if (!trimmed) return undefined;
  return `${trimmed.replace(/\.desktop$/i, "")}.desktop`;
}
