"use client";

import { useLayoutEffect } from "react";
import { sea } from "@/17-kelp/water";

export function DiveDepthLighting() {
  useLayoutEffect(() => {
    sea.shelfDive.value = 1;
    return () => { sea.shelfDive.value = 0; };
  }, []);
  return null;
}
