import { env } from "@/lib/env";
import { UploadView } from "./view";
export const metadata = { title: "Upload videos" };
export default function Page() {
  return <UploadView maxMb={env().MAX_UPLOAD_MB} />;
}
