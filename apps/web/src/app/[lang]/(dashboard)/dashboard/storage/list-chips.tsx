"use client";

import type { SortingState } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronDown } from "lucide-react";
import { cn } from "@beutl/core";
import { useTranslation } from "@beutl/ui/i18n-client";
import { Button } from "@beutl/ui/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@beutl/ui/ui/dropdown-menu";
import type { SortField } from "./list-helpers";

export function FilterChip({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  const active = value !== "all";
  const current = options.find((option) => option.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={cn(
              "h-8 gap-1 rounded-full pl-3 pr-2",
              active && "border-primary/50 bg-primary/10",
            )}
          />
        }
      >
        {active && current ? `${label}: ${current.label}` : label}
        <ChevronDown className="h-3.5 w-3.5 opacity-70" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SortChip({
  lang,
  sorting,
  onChange,
}: {
  lang: string;
  sorting: SortingState[number] | undefined;
  onChange: (field: SortField, desc: boolean) => void;
}) {
  const { t } = useTranslation(lang);
  const field = (sorting?.id ?? "createdAt") as SortField;
  const desc = sorting?.desc ?? true;
  const labels: Record<SortField, string> = {
    name: t("storage:sortName"),
    size: t("storage:sortSize"),
    createdAt: t("storage:sortCreatedAt"),
  };
  const Arrow = desc ? ArrowDown : ArrowUp;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1 rounded-full pl-3 pr-2"
          />
        }
      >
        {t("storage:sortBy")}: {labels[field]}
        <Arrow className="h-3.5 w-3.5 opacity-70" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={field}
          onValueChange={(value) => onChange(value as SortField, desc)}
        >
          {(Object.keys(labels) as SortField[]).map((key) => (
            <DropdownMenuRadioItem key={key} value={key}>
              {labels[key]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={desc ? "desc" : "asc"}
          onValueChange={(value) => onChange(field, value === "desc")}
        >
          <DropdownMenuRadioItem value="asc">{t("storage:sortAscending")}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="desc">{t("storage:sortDescending")}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
