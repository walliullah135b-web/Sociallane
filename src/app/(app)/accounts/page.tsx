import { Suspense } from "react";
import { AccountsView } from "./view";
export const metadata = { title: "Connected accounts" };
export default function Page() {
  return <Suspense><AccountsView /></Suspense>;
}
