import { Suspense } from "react";
import { BulkView } from "./view";
export const metadata = { title: "Bulk scheduler" };
export default function Page() {
  return <Suspense><BulkView /></Suspense>;
}
