"use client";

import { useJamStore } from "@/store/useJamStore";

const STEP_INDICES = Array.from({ length: 16 }, (_, index) => index);

export function ChannelRack() {
  const channels = useJamStore((s) => s.channels);
  const patterns = useJamStore((s) => s.patterns);
  const activePatternId = useJamStore((s) => s.transport.activePatternId);
  const toggleStep = useJamStore((s) => s.toggleStep);

  const activePattern = activePatternId ? patterns[activePatternId] : undefined;
  const channelList = Object.values(channels);

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Channel Rack</h2>
          <p className="text-xs text-zinc-400">
            {activePattern ? activePattern.name : "No pattern selected"} &middot; 16-step grid
          </p>
        </div>
        <span className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-[11px] text-zinc-400">
          {/* TODO(daw): display active pattern soft-lock owner badge */}
          Unlocked
        </span>
      </div>

      <div className="space-y-2 overflow-x-auto">
        {channelList.map((channel) => {
          const steps = activePattern?.stepsByChannel[channel.id] ?? [];
          return (
            <div key={channel.id} className="flex min-w-max items-center gap-2">
              <div className="flex w-40 shrink-0 items-center justify-between rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: channel.color }}
                  />
                  <span className="truncate text-xs font-medium text-zinc-200">{channel.name}</span>
                </div>
                <div className="flex items-center gap-1 text-[10px] text-zinc-500">
                  <span className="rounded border border-zinc-800 px-1">M</span>
                  <span className="rounded border border-zinc-800 px-1">S</span>
                </div>
              </div>

              <div className="grid grid-cols-16 gap-1">
                {STEP_INDICES.map((stepIdx) => {
                  const isActive = steps[stepIdx]?.active ?? false;
                  const isBeatStart = stepIdx % 4 === 0;
                  return (
                    <button
                      key={stepIdx}
                      type="button"
                      onClick={() =>
                        activePattern && toggleStep(activePattern.id, channel.id, stepIdx)
                      }
                      aria-label={`${channel.name} step ${stepIdx + 1}`}
                      className={`h-8 w-7 rounded border transition ${
                        isActive
                          ? "border-cyan-400 bg-cyan-500/80"
                          : isBeatStart
                            ? "border-zinc-700 bg-zinc-800 hover:border-zinc-500"
                            : "border-zinc-800 bg-zinc-950 hover:border-zinc-600"
                      }`}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
