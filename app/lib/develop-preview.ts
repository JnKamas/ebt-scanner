import packageInfo from "../../package.json";

const previewRevision = "004";

// Vercel production builds never expose the visual demo, even from develop.
export function isDevelopPreview() {
  return process.env.NODE_ENV === "development"
    || (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "develop");
}

export function getPreviewVersion() {
  return process.env.VERCEL_ENV === "preview" || process.env.NODE_ENV === "development"
    ? `${packageInfo.version}.${previewRevision}`
    : undefined;
}

export function getDevelopPreviewVersion() {
  return isDevelopPreview() ? getPreviewVersion() : undefined;
}
