import type { Metadata } from "next";
import { publicMaintenancePage } from "@/components/home/public-maintenance";
import PolicyDocument from "@/components/home/PolicyDocument";
import { faqContent } from "@/lib/faq-copy";
import { getLocale } from "@/lib/get-locale";

export async function generateMetadata(): Promise<Metadata> {
  const doc = faqContent(await getLocale());
  return { title: `${doc.title} | Over Drive`, description: doc.description };
}

export default async function FaqPage() {
  const down = await publicMaintenancePage();
  if (down) return down;
  const locale = await getLocale();
  const doc = faqContent(locale);
  return <PolicyDocument title={doc.title} locale={locale} sections={doc.sections} />;
}
