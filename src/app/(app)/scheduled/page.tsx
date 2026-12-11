import { Suspense } from "react";
import { ScheduledView } from "./view";
export const metadata = { title: "Scheduled posts" };
export default function Page() {
  return <Suspense><ScheduledView /></Suspense>;
}
