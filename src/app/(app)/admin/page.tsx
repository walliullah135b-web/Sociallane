import { pageUser } from "@/lib/auth/page";
import { AdminView } from "./view";
export const metadata = { title: "Admin" };
export default async function Page() {
  await pageUser({ admin: true });
  return <AdminView />;
}
