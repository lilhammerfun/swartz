"use client";
/** Render actual ancestors only; the page or editor owns the current object's title. */
import { useTranslation } from "react-i18next";
import Link from "next/link";
export default function PageBreadcrumbs({
  items,
}: {
  items: { label: string; href: string }[];
}) {
  const { t: tr } = useTranslation();

  if (!items.length) return null;
  return (
    <nav className="page-breadcrumbs" aria-label={tr("Breadcrumb")}>
      <ol>
        {items.map((item, index) => (
          <li key={item.href}>
            {index > 0 && <span aria-hidden="true">/</span>}
            <Link href={item.href} scroll={false} title={item.label}>
              {item.label}
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}
