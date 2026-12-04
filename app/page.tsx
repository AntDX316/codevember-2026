import builtPosters from "@/shared/hub/posters.json";
import { HubPage } from "@/shared/hub/HubPage";

// The calendar is drawn by the stage in the layout. This page is the calendar as plain HTML, served with the page, on show
// from the first paint while the stage builds the 3D behind it (shared/hub/HubPage.tsx).
export default function CalendarPage() {
  return <HubPage hubPosters={builtPosters} />;
}
