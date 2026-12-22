export type AdminIconName =
  | "clients"
  | "documents"
  | "quotes"
  | "drafts"
  | "lineItems"
  | "labor"
  | "notes"
  | "home"
  | "integrations"
  | "settings"
  | "folder-open"
  | "check-circle"
  | "clock"
  | "user-plus"
  | "pencil"
  | "plus"
  | "grip"
  | "trash"
  | "chevron-down"
  | "chevron-left"
  | "chevron-right"
  | "cloud"
  | "globe"
  | "activity"
  | "mail"
  | "credit-card"
  | "eye"
  | "eye-off"
  | "menu"
  | "shield"
  | "x-circle"
  | "negotiate";

export type DataBinIconName = Extract<
  AdminIconName,
  "clients" | "documents" | "quotes" | "drafts" | "lineItems" | "labor" | "notes"
>;

export function binIconName(binId: DataBinIconName): AdminIconName {
  return binId;
}

export function activityIconName(
  type: "Invoice" | "Quote" | "Client" | "Draft"
): AdminIconName {
  switch (type) {
    case "Invoice":
      return "documents";
    case "Quote":
      return "quotes";
    case "Client":
      return "clients";
    default:
      return "drafts";
  }
}
