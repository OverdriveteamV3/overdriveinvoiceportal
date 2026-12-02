import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import StorageBrowser from "@/components/storage/StorageBrowser";
import { getPortalAccount } from "@/lib/crm/portal-account";
import { getLocale } from "@/lib/get-locale";

export async function generateMetadata() {
  const locale = await getLocale();
  return {
    title: locale === "es" ? "Mis archivos | Over Drive" : "My Storage | Over Drive",
  } satisfies Metadata;
}

export default async function PortalStoragePage() {
  const [account, locale] = await Promise.all([getPortalAccount(), getLocale()]);
  if (!account) redirect("/sign-in");
  const es = locale === "es";
  return (
    <main className="mx-auto min-h-screen max-w-5xl space-y-4 px-4 py-8">
      <header>
        <Link
          href="/portal"
          className="mb-3 inline-flex items-center rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-sm font-medium text-zinc-700 no-underline transition hover:border-zinc-300 hover:bg-zinc-50"
        >
          {es ? "Volver" : "Back"}
        </Link>
        <h1 className="text-2xl font-semibold text-zinc-900">{es ? "Mis archivos" : "My Storage"}</h1>
        <p className="text-sm text-zinc-500">
          {es ? "Administra tus archivos, documentos y recursos del proyecto." : "Manage your files, documents and project assets."}
        </p>
      </header>
      <StorageBrowser mode="mine" audience="portal" />
    </main>
  );
}
