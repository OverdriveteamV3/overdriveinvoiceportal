"use client";

import { formatPhoneNumber } from "@/lib/client-form";

type AdminClientContactFieldsProps = {
  emails: string[];
  phones: string[];
  onEmailsChange: (emails: string[]) => void;
  onPhonesChange: (phones: string[]) => void;
  disabled?: boolean;
  idPrefix: string;
};

function updateAt(values: string[], index: number, value: string) {
  return values.map((current, itemIndex) => (itemIndex === index ? value : current));
}

function removeAt(values: string[], index: number) {
  return values.filter((_, itemIndex) => itemIndex !== index);
}

export default function AdminClientContactFields({
  emails,
  phones,
  onEmailsChange,
  onPhonesChange,
  disabled = false,
  idPrefix,
}: AdminClientContactFieldsProps) {
  const emailValues = emails.length > 0 ? emails : [""];
  const phoneValues = phones.length > 0 ? phones : [""];

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <label className="doc-label" htmlFor={`${idPrefix}-email-0`}>
          Email
        </label>
        <div className="space-y-2">
          {emailValues.map((email, index) => (
            <div key={`${idPrefix}-email-${index}`} className="flex items-center gap-2">
              <input
                id={index === 0 ? `${idPrefix}-email-0` : undefined}
                className="field min-w-0 flex-1"
                type="email"
                placeholder="client@email.com"
                aria-label={index === 0 ? "Email" : `Email ${index + 1}`}
                value={email}
                onChange={(event) =>
                  onEmailsChange(updateAt(emailValues, index, event.target.value))
                }
                disabled={disabled}
              />
              {index > 0 ? (
                <button
                  type="button"
                  className="btn-ghost shrink-0"
                  onClick={() => onEmailsChange(removeAt(emailValues, index))}
                  disabled={disabled}
                  aria-label="Remove email"
                >
                  Remove
                </button>
              ) : null}
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn-add mt-2"
          onClick={() => onEmailsChange([...emailValues, ""])}
          disabled={disabled}
        >
          Add email
        </button>
      </div>
      <div>
        <label className="doc-label" htmlFor={`${idPrefix}-phone-0`}>
          Phone
        </label>
        <div className="space-y-2">
          {phoneValues.map((phone, index) => (
            <div key={`${idPrefix}-phone-${index}`} className="flex items-center gap-2">
              <input
                id={index === 0 ? `${idPrefix}-phone-0` : undefined}
                className="field min-w-0 flex-1"
                placeholder="(555) 555-5555"
                aria-label={index === 0 ? "Phone" : `Phone ${index + 1}`}
                value={phone}
                onChange={(event) =>
                  onPhonesChange(
                    updateAt(phoneValues, index, formatPhoneNumber(event.target.value))
                  )
                }
                disabled={disabled}
              />
              {index > 0 ? (
                <button
                  type="button"
                  className="btn-ghost shrink-0"
                  onClick={() => onPhonesChange(removeAt(phoneValues, index))}
                  disabled={disabled}
                  aria-label="Remove phone"
                >
                  Remove
                </button>
              ) : null}
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn-add mt-2"
          onClick={() => onPhonesChange([...phoneValues, ""])}
          disabled={disabled}
        >
          Add phone
        </button>
      </div>
    </div>
  );
}
