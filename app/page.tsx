import EbtScanner from "./ui/ebt-web";
import packageInfo from "../package.json";
import { getPreviewVersion } from "./lib/develop-preview";

export default function Home() {
  const previewVersion = getPreviewVersion();
  return <EbtScanner version={previewVersion ?? packageInfo.version} />;
}
