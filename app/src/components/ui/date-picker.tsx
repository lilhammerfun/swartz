"use client";

/** A single local calendar day shared by date filters, independent of UTC offsets. */
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { IconCalendar } from "@tabler/icons-react";
import { format, parseISO } from "date-fns";
import { enUS, zhCN } from "react-day-picker/locale";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

/** Keep the selected day in local YYYY-MM-DD format and close on selection. */
export function DatePicker({
  label,
  value,
  onChange,
  min,
  max,
}: {
  /** Visible field name, also used to identify the calendar dialog. */
  label: string;
  /** Required local date in YYYY-MM-DD format. */
  value: string;
  /** Receive a local date without converting it to UTC. */
  onChange: (value: string) => void;
  /** Earliest selectable day, inclusive. */
  min?: string;
  /** Latest selectable day, inclusive. */
  max?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const { i18n } = useTranslation();
  const date = parseISO(value);
  const locale = i18n.language.startsWith("zh") ? zhCN : enUS;
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            className="min-w-0 justify-between"
          >
            <span className="truncate">
              {date.toLocaleDateString(i18n.language, {
                year: "numeric",
                month: "2-digit",
                day: "2-digit",
              })}
            </span>
            <IconCalendar aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0" aria-label={label}>
          <Calendar
            mode="single"
            required
            autoFocus
            locale={locale}
            selected={date}
            defaultMonth={date}
            disabled={[
              ...(min ? [{ before: parseISO(min) }] : []),
              ...(max ? [{ after: parseISO(max) }] : []),
            ]}
            onSelect={(day) => {
              onChange(format(day, "yyyy-MM-dd"));
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
