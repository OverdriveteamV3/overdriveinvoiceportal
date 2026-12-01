"use client";

import { useState } from "react";
import AdminIcon from "@/components/admin/AdminIcons";
import { SOCIAL_PLATFORMS, socialHref, type SocialLinks, type SocialPlatformId } from "@/lib/socials";

const FOOTER_SOCIALS: SocialPlatformId[] = ["instagram", "tiktok", "youtube"];

export default function SocialConnectField({
  idPrefix,
  value,
  onChange,
  disabled = false,
}: {
  idPrefix: string;
  value: SocialLinks;
  onChange: (next: SocialLinks) => void;
  disabled?: boolean;
}) {
  const [platform, setPlatform] = useState<SocialPlatformId>("instagram");
  const shown = SOCIAL_PLATFORMS.filter(
    (item) => FOOTER_SOCIALS.includes(item.id) || value[item.id].trim().length > 0,
  );
  const current = shown.find((item) => item.id === platform) ?? shown[0];
  const href = socialHref(current.id, value[current.id]);
  const canRemove = value[current.id].trim().length > 0;

  return (
    <div>
      <span className="doc-label" id={`${idPrefix}-socials`}>
        Socials
      </span>
      <div className="mt-1 flex flex-wrap gap-2" role="group" aria-labelledby={`${idPrefix}-socials`}>
        {shown.map((item) => {
          const connected = value[item.id].trim().length > 0;
          const selected = item.id === current.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`rounded-md border px-3 py-2 text-sm font-medium transition ${
                selected
                  ? "border-blue-500 bg-blue-50 text-blue-800"
                  : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300"
              }`}
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => setPlatform(item.id)}
            >
              {item.label}
              {connected ? <span className="ml-1.5 text-[10px] uppercase tracking-wide text-blue-600">On</span> : null}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex gap-2">
        <input
          id={`${idPrefix}-handle`}
          className="field min-w-0 flex-1"
          placeholder={`${current.label} link or @handle`}
          aria-label={`${current.label} profile`}
          value={value[current.id] ?? ""}
          disabled={disabled}
          onChange={(event) => onChange({ ...value, [current.id]: event.target.value })}
        />
        {href ? (
          <a
            className="btn-outline shrink-0 text-sm"
            href={href}
            target="_blank"
            rel="noreferrer"
          >
            Open
          </a>
        ) : null}
        <button
          type="button"
          className="btn-outline shrink-0 gap-1.5 text-sm text-red-600 hover:bg-red-50 hover:text-red-700"
          disabled={disabled || !canRemove}
          onClick={() => onChange({ ...value, [current.id]: "" })}
        >
          <AdminIcon name="trash" size={14} />
          Delete
        </button>
      </div>
    </div>
  );
}
