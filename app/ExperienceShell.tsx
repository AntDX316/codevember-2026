"use client";

import { usePathname } from "next/navigation";
import { HubShell } from "@/shared/hub/HubShell";

// The mission owns its own renderer. Mounting the calendar behind it would
// load a second WebGPU scene and capture the same input.
export function ExperienceShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  if (path.replace(/\/$/, "") === "/17-kelp/mission-undertow") return children;
  return <HubShell>{children}</HubShell>;
}
