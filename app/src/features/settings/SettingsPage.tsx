/** Compose settings sections with shared outer bounds for headings, forms, and actions. */
import { useSearchParams } from "react-router";
import { PageLayout, PageHeading } from "@/components/ui/page-layout";
import { SettingsSection } from "@/components/ui/settings-layout";
import { ModelSettingsForm } from "@/features/model/ModelSettingsForm";
import type { ModelConfig, ModelSettings } from "@/features/model/model-api";
import { getSettingsSection } from "./settings-sections";

/** Preserve model form drafts across settings sections and center the content group in the main region. */
export function SettingsPage({
  settings,
  loadError,
  onSave,
}: {
  settings: ModelSettings;
  loadError: string;
  onSave: (input: ModelConfig) => Promise<void>;
}) {
  const [params] = useSearchParams();
  const section = getSettingsSection(params.get("section"));

  return (
    <PageLayout label={`${section.label} settings`} className="settings-page">
      {/* Keep the model form mounted to preserve unsaved input across settings sections. */}
      <div hidden={section.id !== "model"}>
        <PageHeading
          title="Models"
          description="Connect the model that guides your learning."
        />
        <ModelSettingsForm
          settings={settings}
          loadError={loadError}
          onSave={onSave}
        />
      </div>
      {section.plannedSettings.length > 0 && (
        <div>
          <PageHeading
            title={section.label}
            description={section.description}
          />
          <SettingsSection
            title="Not available yet"
            description="These settings have not been implemented yet."
          >
            <ul className="mt-4 list-disc space-y-2 pl-4 text-sm text-muted-foreground">
              {section.plannedSettings.map((setting) => (
                <li key={setting}>{setting}</li>
              ))}
            </ul>
          </SettingsSection>
        </div>
      )}
      <div hidden={section.id !== "about"}>
        <PageHeading
          title="About Swartz"
          description="A place to learn through conversation."
        />
        <SettingsSection title="Logo attribution">
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            The logo adapts{" "}
            <a
              href="https://commons.wikimedia.org/wiki/File:Aaron_Swartz_profile.jpg"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2"
            >
              Aaron Swartz profile.jpg
            </a>{" "}
            by{" "}
            <a
              href="https://www.fredbenenson.com/"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2"
            >
              Fred Benenson
            </a>
            . The source photograph is licensed under{" "}
            <a
              href="https://creativecommons.org/licenses/by/2.0/"
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2"
            >
              CC BY 2.0
            </a>
            .
          </p>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            Cropped, converted to black and white, and redrawn as a portrait
            mark. Swartz is an independent project; no endorsement is implied.
          </p>
        </SettingsSection>
      </div>
    </PageLayout>
  );
}
