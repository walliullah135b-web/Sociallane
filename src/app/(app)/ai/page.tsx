import { Suspense } from "react";
import { AiView } from "./view";
export const metadata = { title: "AI title generator" };
export default function Page() {
  return <Suspense><AiView /></Suspense>;
}
