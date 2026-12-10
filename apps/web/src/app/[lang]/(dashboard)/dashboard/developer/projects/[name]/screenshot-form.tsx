"use client";

import {
  ArrowLeft,
  ArrowRight,
  Loader2,
  MoreVertical,
  Plus,
  Trash,
} from "lucide-react";
import { Button } from "@beutl/ui/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@beutl/ui/ui/dropdown-menu";
import { useCallback, useOptimistic, useTransition } from "react";
import { addScreenshot, moveScreenshot, deleteScreenshot } from "./actions/screenshot";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";
import { showOpenFileDialog } from "@/lib/fileDialog";
import { useToast } from "@beutl/ui/use-toast";
import type { Package } from "./types";
import { useMatchMedia } from "@/hooks/use-match-media";
import { useTranslation } from "@beutl/ui/i18n-client";

export function ScreenshotForm({
  pkg,
  lang,
}: { pkg: Package; lang: string }) {
  const [screenshots, moveOptimisticScreenshot] = useOptimistic<
    Package["PackageScreenshot"],
    { delta: number; item: Package["PackageScreenshot"][number] }
  >(pkg.PackageScreenshot, (state, req) => {
    const index = state.indexOf(req.item);
    if (index === 0 && req.delta < 0) return state;
    if (index === state.length - 1 && req.delta > 0) return state;
    if (index === -1) return state;

    const newState = state.slice();
    newState.splice(index, 1);
    // A zero req.delta means delete.
    if (req.delta !== 0) {
      newState.splice(index + req.delta, 0, req.item);
    }
    return newState;
  });
  const [adding, startAdd] = useTransition();
  const { toast } = useToast();
  const { t } = useTranslation(lang);
  const maxLg = useMatchMedia("(min-width: 1024px)", false);

  const handleAddClick = useCallback(async () => {
    const files = await showOpenFileDialog({ accept: "image/*" });

    const file = files?.[0];
    if (!file) {
      return;
    }
    startAdd(async () => {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("id", pkg.id);
      const res = await addScreenshot(formData);
      if (!res.success) {
        toast({
          title: t("developer:common.error"),
          description: res.message,
          variant: "destructive",
        });
      }
    });
  }, [toast, pkg.id, t]);

  const handleMove = useCallback(
    async (delta: number, item: Package["PackageScreenshot"][number]) => {
      moveOptimisticScreenshot({ delta, item });
      const res = await moveScreenshot({
        delta,
        packageId: pkg.id,
        fileId: item.file.id,
      });
      if (!res.success) {
        toast({
          title: t("developer:common.error"),
          description: res.message,
          variant: "destructive",
        });
      }
    },
    [pkg.id, moveOptimisticScreenshot, t, toast],
  );

  const handleDelete = useCallback(
    async (item: Package["PackageScreenshot"][number]) => {
      moveOptimisticScreenshot({ delta: 0, item });
      const res = await deleteScreenshot({
        packageId: pkg.id,
        fileId: item.file.id,
      });
      if (!res.success) {
        toast({
          title: t("developer:common.error"),
          description: res.message,
          variant: "destructive",
        });
      }
    },
    [pkg.id, moveOptimisticScreenshot, t, toast],
  );

  return (
    <>
      <h3 className="font-bold text-xl mt-6 border-b pb-2">
        {t("developer:screenshots.title")}
      </h3>
      <Carousel className="mt-4" opts={{ active: maxLg }}>
        <CarouselContent className="max-lg:overflow-x-scroll max-lg:hidden-scrollbar">
          {screenshots.map((item) => (
            <CarouselItem
              className="max-w-max min-w-max group relative"
              key={item.file.id}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                className="rounded h-80 aspect-auto"
                alt="Screenshot"
                src={item.url}
              />
              <div className="absolute top-2 right-2">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        size="icon"
                        variant="ghost"
                        className="invisible group-hover:visible max-lg:visible"
                      />
                    }
                  >
                    <MoreVertical className="w-4 h-4" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    <DropdownMenuItem onSelect={() => handleMove(-1, item)}>
                      <ArrowLeft className="w-4 h-4 mr-2" />
                      {t("developer:screenshots.moveLeft")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => handleMove(1, item)}>
                      <ArrowRight className="w-4 h-4 mr-2" />
                      {t("developer:screenshots.moveRight")}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => handleDelete(item)}>
                      <Trash className="w-4 h-4 mr-2" />
                      {t("developer:common.delete")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </CarouselItem>
          ))}
          <CarouselItem className="w-min max-w-min min-w-min">
            <Button
              variant="secondary"
              className="rounded w-80 h-80"
              onClick={handleAddClick}
            >
              <div className="flex gap-2 items-center justify-center h-full">
                {adding ? (
                  <Loader2 className="w-8 h-8" />
                ) : (
                  <Plus className="w-8 h-8" />
                )}
                {t("developer:common.add")}
              </div>
            </Button>
          </CarouselItem>
        </CarouselContent>
        <CarouselPrevious className="max-lg:hidden left-0 -translate-x-1/2 w-8 h-8" />
        <CarouselNext className="max-lg:hidden right-0 translate-x-1/2 w-8 h-8" />
      </Carousel>
    </>
  );
}
