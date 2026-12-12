/** Render actual ancestors only; the page or editor owns the current object's title. */
import Link from "next/link";
export default function PageBreadcrumbs({
  items,
}: {
  items: { label: string; href: string }[];
}) {
  if (!items.length) return null;
  return (
    <nav className="page-breadcrumbs" aria-label="Breadcrumb">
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
