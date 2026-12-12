import { notFound } from "next/navigation";
import { getDevelopPreviewVersion } from "../lib/develop-preview";

export default async function DemoPage() {
  const version = getDevelopPreviewVersion();
  if (!version) notFound();
  const { default: DevelopDemo } = await import("../ui/develop-demo");
  return <DevelopDemo version={version} />;
}
