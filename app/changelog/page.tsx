import type { Metadata } from "next";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Link from "next/link";
import packageInfo from "../../package.json";
import { getDevelopPreviewVersion } from "../lib/develop-preview";
import AppInformation from "../ui/app-information";

export const metadata: Metadata = { title: "Changelog | EBT Scanner" };

const repository = "https://github.com/JnKamas/ebt-scanner";
const changelog = readFileSync(join(process.cwd(), "CHANGELOG.md"), "utf8");
const headings = [...changelog.matchAll(/^## \[(Unreleased|\d+\.\d+\.\d+)\](?: - (\d{4}-\d{2}-\d{2}))?[ \t]*\r?$/gm)];
const releases = headings.map(([heading, version, date], index) => {
  const section = changelog.slice(headings[index].index + heading.length, headings[index + 1]?.index);
  const lines = section.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return {
    version,
    date,
    changes: lines.filter(line => line.startsWith("- ")).map(line => line.slice(2)),
    notes: lines.filter(line => !line.startsWith("- ") && !line.startsWith("Next version: ") && !line.startsWith("[")),
  };
});

export default function Changelog() {
  const previewVersion = getDevelopPreviewVersion();
  const visibleReleases = releases.filter(release => release.date || (previewVersion && release.changes.length));
  return <main className="shell about-page changelog-page">
    <div className="about-header">
      <Link href="/about" className="about-back">← Back to About &amp; privacy</Link>
      <AppInformation version={previewVersion ?? packageInfo.version} showAbout={false} />
    </div>
    <h1>Changelog</h1>
    <p className="changelog-note">Older entries may describe features that have since changed.</p>
    {visibleReleases.map(({ version, date, changes, notes }) => <section key={version} aria-label={date ? "v" + version : "In development"}>
      <div className="changelog-heading">
        <h2>v{date ? version : packageInfo.version}</h2>
        {date ? <time dateTime={date}>{date}</time> : <span>In development</span>}
      </div>
      {notes.map(note => <p key={note}>{note}</p>)}
      {changes.length > 0 && <ul>{changes.map(change => <li key={change}>{change}</li>)}</ul>}
    </section>)}
    <footer className="changelog-links">
      <a href={repository + "/releases"}>GitHub Releases</a>
      <a href={repository + "/commits/develop/"}>Full commit history</a>
    </footer>
  </main>;
}
