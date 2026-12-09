import type { Metadata } from "next";
import "@fontsource-variable/instrument-sans";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./globals.css";
import "./workflows.css";
import "./guidance.css";

export const metadata: Metadata = {
  title: {
    default: "SponsorOS | Pharos Atlantic",
    template: "%s | SponsorOS",
  },
  description: "Build and operate native gas sponsorship on Pharos Atlantic.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main-content">Skip to content</a>
        {children}
      </body>
    </html>
  );
}
