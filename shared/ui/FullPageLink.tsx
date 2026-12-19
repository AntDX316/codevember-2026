import type { ComponentPropsWithoutRef } from "react";

// Cross a renderer boundary with a fresh document and GPU device. HubShell leaves these links to the browser.
export function FullPageLink({ href, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) {
  return <a {...props} data-cv-full="" href={href} />;
}
