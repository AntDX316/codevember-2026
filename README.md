# Codevember 2026

Explore a 3D calendar of 30 interactive scenes. Fold a paper landscape, turn a clockwork solar system, or open the Day 30 finale, Dissolve, to burn the calendar to embers, break it into cubes, or scatter it as dust.

In Day 17, Kelp, open [Mission: Undertow](https://codevember-collection-antdx316.vercel.app/17-kelp/mission-undertow/) to dive to the Echo 02 research station. See the [controls and mission guide](17-kelp/mission-undertow/README.md).

Rust generates the third-party license notices and serves the exported gallery for local previews. A Rust tool packs HDR panoramas into compressed lighting assets for Bolt’s plasma globe.

Rust also indexes the calendar’s custom poster images before the static site build. Rust refreshes the calendar poster index during local development, and the development server runs under Deno. The Vercel static build uses Rust to prepare the poster index and license notices, and Deno to run the Next.js export.

Run `deno task setup` to install locked dependencies, `deno task dev` for development, `deno task build` to export the gallery, and `deno task start` to preview the export with Rust. See the [detailed project guide](https://github.com/AntDX316/codevember-2026/blob/eabfab07d291b46d8e75e8f6eaa4098f9bb53732/README.md) for the original setup and usage notes.
