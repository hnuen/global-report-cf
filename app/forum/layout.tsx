import type { Metadata } from "next";
import ForumShell from "./_lib/ForumShell";

export const metadata: Metadata = {
  title: "Forum · The Global Report",
  description: "Discussion of sanctions programs, enforcement and compliance practice.",
  // The site-wide canonical ("/") would mark every forum page as a copy of the front page.
  alternates: { canonical: null },
};

export default function ForumLayout({ children }: { children: React.ReactNode }) {
  return <ForumShell>{children}</ForumShell>;
}
