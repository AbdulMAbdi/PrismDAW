import { DEFAULT_CHANNEL_ORDER, type Channel } from "@prismdaw/shared";

export function getChannelSortRank(channel: Channel): number {
    if (typeof channel.order === "number" && Number.isFinite(channel.order)) {
        return channel.order;
    }
    const canonicalIdx = DEFAULT_CHANNEL_ORDER.indexOf(
        channel.id as (typeof DEFAULT_CHANNEL_ORDER)[number],
    );
    if (canonicalIdx >= 0) return canonicalIdx;
    // Group added percussion channels right after canonical drums (kick/snare/hihat)
    if (channel.kind === "percussion") return 2.5;
    // Group added melodic channels right after canonical melodic instruments (synth/piano/guitar)
    if (channel.kind === "melodic") return 5.5;
    // Place added bass channels right after the canonical sub-bass slot
    if (channel.kind === "bass") return DEFAULT_CHANNEL_ORDER.length;
    return Number.MAX_SAFE_INTEGER;
}

export function sortChannels(channels: Record<string, Channel> | Channel[]): Channel[] {
    const list = Array.isArray(channels) ? channels : Object.values(channels);
    return [...list].sort((a, b) => {
        const rankDiff = getChannelSortRank(a) - getChannelSortRank(b);
        if (rankDiff !== 0) return rankDiff;
        return a.name.localeCompare(b.name);
    });
}

export function normalizeChannelsOrder(
    channels: Record<string, Channel>,
): Record<string, Channel> {
    return Object.fromEntries(
        Object.entries(channels).map(([key, channel]) => [
            key,
            {
                ...channel,
                order:
                    typeof channel.order === "number" && Number.isFinite(channel.order)
                        ? channel.order
                        : getChannelSortRank(channel),
            },
        ]),
    );
}