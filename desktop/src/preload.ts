/**
 * Bridge for SocialLane's own local pages (settings, status). SocialLane's web pages loaded
 * from 127.0.0.1 get nothing from here, and the main process also checks every call's origin.
 */
import { contextBridge, ipcRenderer } from "electron";

if (location.protocol === "file:") {
  const call = (ch: string, ...args: unknown[]) => ipcRenderer.invoke(ch, ...args);
  contextBridge.exposeInMainWorld("sociallane", {
    getSettings: () => call("settings:get"),
    saveSettings: (patch: Record<string, string | null>) => call("settings:save", patch),
    setBackground: (on: boolean) => call("settings:background", on),
    resetPassword: (pw: string) => call("account:reset-password", pw),
    listBackups: () => call("backups:list"),
    createBackup: () => call("backups:create"),
    restoreBackup: (file: string) => call("backups:restore", file),
    retry: () => call("app:retry"),
    openLogs: () => call("app:open-logs"),
    openExternal: (url: string) => call("app:open-external", url),
  });
}
