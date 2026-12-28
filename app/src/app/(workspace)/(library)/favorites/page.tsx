"use client";
/** Display the signed-in account's saved notes and reading links. */
import { useTranslation } from "react-i18next";
import { Favorites } from "@/features/workspace/Favorites";

/** Use the collection shared with the Library sidebar. */
export default function FavoritesPage() {
  const { t: tr } = useTranslation();
  return (
    <>
      <title>{tr("Favorites")}</title>
      <div className="primary-pane">
        <Favorites />
      </div>
    </>
  );
}
