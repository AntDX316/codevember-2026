import Dive from "@/17-kelp/mission-undertow/Dive";
import { FullPageLink } from "@/shared/ui/FullPageLink";

export const metadata = {
  title: "Mission: Undertow | Codevember 2026",
  openGraph: { images: ["/posters/17-kelp.jpg"] },
  description: "Dive through the kelp forest and follow a sonar contact to the Echo 02 research station."
};

export default function UndertowPage() {
  return (
    <main style={{ position: "fixed", inset: 0 }}>
      <Dive musicUrl={process.env.UNDERTOW_MUSIC_URL} />
      <FullPageLink className="ut-back" href="/17-kelp/">
        ← Day 17 · Kelp
      </FullPageLink>
    </main>
  );
}
