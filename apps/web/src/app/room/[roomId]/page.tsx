import { redirect } from "next/navigation";

export interface LegacyRoomRedirectPageProps {
  params: Promise<{ roomId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function LegacyRoomRedirectPage({
  params,
  searchParams,
}: LegacyRoomRedirectPageProps) {
  const { roomId } = await params;
  const resolvedSearchParams = await searchParams;

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(resolvedSearchParams)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        query.append(key, item);
      }
    } else if (typeof value === "string") {
      query.set(key, value);
    }
  }

  const queryString = query.toString();
  const targetPath = `/studio/${encodeURIComponent(roomId)}${queryString ? `?${queryString}` : ""}`;
  redirect(targetPath);
}
