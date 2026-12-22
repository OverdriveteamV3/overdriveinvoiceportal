import { redirect } from "next/navigation";

export default function AdminSitesPage() {
  redirect("/admin?view=sites");
}
