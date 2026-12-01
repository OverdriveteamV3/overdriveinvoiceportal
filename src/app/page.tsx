import OverDriveHome from "@/components/home/OverDriveHome";
import { publicMaintenancePage } from "@/components/home/public-maintenance";
import { readAccountSocials } from "@/lib/admin-account";
import { MASTER_PROFILE_ID } from "@/lib/admin-auth-constants";
import { getPortalAccount } from "@/lib/crm/portal-account";
import { getLocale } from "@/lib/get-locale";
import { emptySocials, socialHref } from "@/lib/socials";

export async function generateMetadata() {
  const locale = await getLocale();
  return locale === "es"
    ? {
        title: "Inicio | Over Drive",
        description: "Sitios web, paneles, CRMs y software a medida de Over Drive.",
      }
    : {
        title: "Home | Over Drive",
        description: "Websites, dashboards, CRMs, and custom software from Over Drive.",
      };
}

export default async function Home() {
  const down = await publicMaintenancePage();
  if (down) return down;
  const [locale, account, storedSocials] = await Promise.all([
    getLocale(),
    getPortalAccount(),
    readAccountSocials(MASTER_PROFILE_ID).catch(() => emptySocials()),
  ]);
  const socials = {
    instagram: socialHref("instagram", storedSocials.instagram) ?? "https://www.instagram.com/overdriveio/",
    tiktok: socialHref("tiktok", storedSocials.tiktok) ?? "https://www.tiktok.com/@overdriveio",
    youtube: socialHref("youtube", storedSocials.youtube) ?? "https://www.youtube.com/@overdriveio",
  };
  return (
    <OverDriveHome
      locale={locale}
      socials={socials}
      account={
        account
          ? { name: account.name, email: account.email, avatarUrl: account.avatarUrl }
          : null
      }
    />
  );
}
