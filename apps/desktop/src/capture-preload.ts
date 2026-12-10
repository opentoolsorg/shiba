import { contextBridge, ipcRenderer } from "electron";

const CHANNELS = {
  getSession: "capture:get-session",
  select: "capture:select",
  cancel: "capture:cancel",
} as const;

function isCapturePage(): boolean {
  return location.protocol === "file:" && /\/capture\.html$/.test(location.pathname);
}

if (isCapturePage()) {
  contextBridge.exposeInMainWorld("shibaCapture", {
    getSession: () => ipcRenderer.invoke(CHANNELS.getSession),
    select: (selection: unknown) => ipcRenderer.invoke(CHANNELS.select, selection),
    cancel: () => ipcRenderer.invoke(CHANNELS.cancel),
  });
}
