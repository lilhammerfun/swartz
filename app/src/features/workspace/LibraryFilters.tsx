/** List-local search and ordering keep project navigation out of the library. */
import { useTranslation } from "react-i18next";
import { IconSearch } from "@tabler/icons-react";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";

/** Both collections support title order in addition to their own default order. */
export default function LibraryFilters({
  label,
  query,
  onSearch,
  defaultOrder,
  byTitle,
  onOrder,
}: {
  label: string;
  query: string;
  onSearch: (value: string) => void;
  defaultOrder: string;
  byTitle: boolean;
  onOrder: (value: boolean) => void;
}) {
  const { t: tr } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative min-w-0 flex-[1_1_12rem]">
        <IconSearch
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          className="pl-9"
          aria-label={label}
          placeholder={label}
          value={query}
          onChange={(event) => onSearch(event.target.value)}
        />
      </label>
      <NativeSelect
        size="sm"
        aria-label={tr("Sort by")}
        value={byTitle ? "title" : "default"}
        onChange={(event) => onOrder(event.target.value === "title")}
      >
        <NativeSelectOption value="default">{defaultOrder}</NativeSelectOption>
        <NativeSelectOption value="title">{tr("Title")}</NativeSelectOption>
      </NativeSelect>
    </div>
  );
}
