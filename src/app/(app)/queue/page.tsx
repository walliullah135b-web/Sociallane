import { Suspense } from "react";
import { QueueView } from "./view";
export const metadata = { title: "Publishing queue" };
export default function Page() {
  return <Suspense><QueueView /></Suspense>;
}
