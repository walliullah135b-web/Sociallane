import { Suspense } from "react";
import { LibraryView } from "./view";
export const metadata = { title: "Content library" };
export default function Page() {
  return <Suspense><LibraryView /></Suspense>;
}
