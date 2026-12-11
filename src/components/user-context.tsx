"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { ShellUser } from "./shell";

const Ctx = createContext<ShellUser | null>(null);
export function UserProvider({ user, children }: { user: ShellUser; children: ReactNode }) {
  return <Ctx.Provider value={user}>{children}</Ctx.Provider>;
}
export function useUser(): ShellUser {
  const u = useContext(Ctx);
  if (!u) throw new Error("useUser outside UserProvider");
  return u;
}
