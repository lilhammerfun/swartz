/** Local brand marks for provider headings, model choices and read-only model names. */
import { IconCpu } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { modelBrand } from "./model-brand";

/** Pair a read-only model name with the same mark as the picker, even for custom IDs. */
export function ModelName({
  providerId,
  modelId,
  label = modelId,
}: {
  /** Saved provider for models whose ID does not identify a family. */
  providerId?: string;
  /** Use the original ID for brand lookup even when the visible label includes the provider. */
  modelId: string;
  /** Existing localized or provider-qualified name, falling back to the model ID. */
  label?: string;
}) {
  return (
    <span className="wrap-anywhere">
      <ModelLogo
        providerId={providerId}
        modelId={modelId}
        className="mr-1 inline-block align-text-bottom"
      />
      {label}
    </span>
  );
}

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
