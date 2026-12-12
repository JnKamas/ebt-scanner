import EbtScanner from "./ui/ebt-web";
import packageInfo from "../package.json";
import { getDevelopPreviewVersion } from "./lib/develop-preview";

export default function Home() {
  const previewVersion = getDevelopPreviewVersion();
  return <EbtScanner version={previewVersion ?? packageInfo.version} showDemoTools={Boolean(previewVersion)} />;
}
