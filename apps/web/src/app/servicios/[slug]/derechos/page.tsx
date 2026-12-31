import { notFound } from "next/navigation";
import { CenterCatalog } from "../catalog-view";
import { publicTrial } from "../public-trial";

export const dynamic = "force-dynamic";

export default function RightsPage() {
  if (!publicTrial()) notFound();
  return <CenterCatalog rights visible />;
}
