import type { Metadata } from "next";
import Link from "next/link";
import { PrismLogo } from "@/components/PrismLogo";
import { SharedPreviewPlayer } from "@/components/share/SharedPreviewPlayer";
import { getSharedPreview } from "@/lib/shareStorage";

export const dynamic = "force-dynamic";

interface SharePageProps {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: SharePageProps): Promise<Metadata> {
  const { id } = await params;
  const snapshot = await getSharedPreview(id);

  if (!snapshot) {
    return {
      title: "Preview Not Found — Prism",
      description: "This Prism session preview link could not be found.",
    };
  }

  return {
    title: `${snapshot.studioName} — Prism Preview`,
    description: `Listen to "${snapshot.studioName}" by ${snapshot.creatorName} (${snapshot.bpm} BPM) on Prism.`,
  };
}

export default async function SharePreviewPage({ params }: SharePageProps) {
  const { id } = await params;
  const snapshot = await getSharedPreview(id);

  if (!snapshot) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 font-sans text-[var(--text-primary)]">
        <div className="w-full max-w-md space-y-5 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-8 text-center shadow-2xl">
          <div className="flex justify-center">
            <PrismLogo size="md" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-xl font-bold">Preview Not Found</h1>
            <p className="text-sm text-[var(--text-secondary)]">
              This preview link may be invalid or no longer available.
            </p>
          </div>
          <Link
            href="/"
            style={{
              backgroundColor: "var(--accent-primary)",
              color: "var(--accent-primary-contrast)",
            }}
            className="inline-flex items-center justify-center rounded-full px-6 py-2.5 text-sm font-semibold transition hover:opacity-90"
          >
            Back to Prism
          </Link>
        </div>
      </div>
    );
  }

  return <SharedPreviewPlayer snapshot={snapshot} />;
}
