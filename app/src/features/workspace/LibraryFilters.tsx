/** List-local search and ordering keep project navigation out of the library. */
import { useTranslation } from "react-i18next";
import { IconChevronDown, IconSearch } from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";

/** Both collections start with the most recent updates and can switch to title order. */
export default function LibraryFilters({
  label,
  query,
  onSearch,
  byTitle,
  onOrder,
}: {
  label: string;
  query: string;
  onSearch: (value: string) => void;
  byTitle: boolean;
  onOrder: (value: boolean) => void;
}) {
  const { t: tr } = useTranslation();
  const defaultOrder = tr("Recently updated");
  const titleOrder = tr("Title");
  const sortLabel = tr("Sort by");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="relative min-w-0 flex-[1_1_12rem]">
        <IconSearch
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-(--icon-action) -translate-y-1/2 text-muted-foreground"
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
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" className="border-input font-normal">
            <span className="sr-only">{sortLabel} </span>
            {/* Reserve space for both labels so sorting never resizes the search field. */}
            <span className="grid text-start">
              <span
                className="col-start-1 row-start-1 aria-hidden:invisible"
                aria-hidden={byTitle}
              >
                {defaultOrder}
              </span>
              <span
                className="col-start-1 row-start-1 aria-hidden:invisible"
                aria-hidden={!byTitle}
              >
                {titleOrder}
              </span>
            </span>
            <IconChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-(--radix-dropdown-menu-trigger-width)"
        >
          <DropdownMenuRadioGroup
            aria-label={sortLabel}
            value={byTitle ? "title" : "default"}
            onValueChange={(value) => onOrder(value === "title")}
          >
            <DropdownMenuRadioItem value="default">
              {defaultOrder}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="title">
              {titleOrder}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
