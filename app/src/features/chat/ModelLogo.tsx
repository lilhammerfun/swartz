/** Decorative local marks for provider headings and model choices across the workspace. */
import { IconCpu } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { modelBrand } from "./model-brand";

/** Adjacent text names the model or connection, including any custom alias. */
export default function ModelLogo({
  providerId,
  modelId,
  className,
}: {
  providerId?: string;
  modelId?: string;
  className?: string;
}) {
  const brand = modelBrand(providerId, modelId);
  const style = cn(
    "pointer-events-none size-4 shrink-0 text-foreground",
    className,
  );
  if (!brand) return <IconCpu aria-hidden="true" className={style} />;
  // Doubleword publishes a white mark at https://www.doubleword.ai/favicon.png.
  if (brand === "doubleword") {
    return (
      <img
        src="/doubleword.png"
        alt=""
        className={cn(style, "object-contain invert dark:invert-0")}
      />
    );
  }
  return (
    <svg aria-hidden="true" className={style} viewBox="0 0 24 24">
      <use href={"/model-logos.svg#" + brand} />
    </svg>
  );
}
