"use client";

import { useEffect, useRef, useState } from "react";
import {
  MIXER_INSERT_COUNT,
  MIXER_MAX_FX_SLOTS,
  MIXER_PLUGIN_CATALOG,
} from "@prismdaw/shared";
import type {
  DelayDivision,
  MixerEffectSlot,
  MixerInsert,
  MixerPluginType,
} from "@prismdaw/shared";
import { readMixerInsertPeak } from "@/audio/engineSingleton";
import { useJamStore } from "@/store/useJamStore";

const INSERT_IDS = Array.from({ length: MIXER_INSERT_COUNT }, (_, i) => i + 1);
const DELAY_DIVISIONS: readonly DelayDivision[] = ["1/4", "1/8", "1/8D", "1/16"];

function getPluginLabel(type: MixerPluginType): string {
  return MIXER_PLUGIN_CATALOG.find((p) => p.type === type)?.label ?? type;
}

function formatPanLabel(pan: number): string {
  if (Math.abs(pan) < 0.03) return "C";
  const pct = Math.round(Math.abs(pan) * 100);
  return pan < 0 ? `${pct}L` : `${pct}R`;
}

function PluginParamsEditor({
  insertId,
  slot,
}: {
  insertId: number;
  slot: MixerEffectSlot;
}) {
  const updateMixerEffectParams = useJamStore((s) => s.updateMixerEffectParams);

  switch (slot.type) {
    case "eq":
      return (
        <div className="grid grid-cols-2 gap-2 pt-2 text-[11px]">
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Low (100Hz)</span>
              <span className="font-mono">{slot.params.lowGainDb.toFixed(1)} dB</span>
            </span>
            <input
              type="range"
              min={-12}
              max={12}
              step={0.5}
              value={slot.params.lowGainDb}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { lowGainDb: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>High (8kHz)</span>
              <span className="font-mono">{slot.params.highGainDb.toFixed(1)} dB</span>
            </span>
            <input
              type="range"
              min={-12}
              max={12}
              step={0.5}
              value={slot.params.highGainDb}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { highGainDb: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Mid Freq</span>
              <span className="font-mono">{Math.round(slot.params.midFreqHz)} Hz</span>
            </span>
            <input
              type="range"
              min={250}
              max={4000}
              step={25}
              value={slot.params.midFreqHz}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { midFreqHz: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Mid Gain</span>
              <span className="font-mono">{slot.params.midGainDb.toFixed(1)} dB</span>
            </span>
            <input
              type="range"
              min={-12}
              max={12}
              step={0.5}
              value={slot.params.midGainDb}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { midGainDb: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
        </div>
      );

    case "limiter":
      return (
        <div className="grid grid-cols-2 gap-2 pt-2 text-[11px]">
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Threshold</span>
              <span className="font-mono">{slot.params.thresholdDb.toFixed(0)} dB</span>
            </span>
            <input
              type="range"
              min={-36}
              max={0}
              step={1}
              value={slot.params.thresholdDb}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { thresholdDb: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Ratio</span>
              <span className="font-mono">{slot.params.ratio.toFixed(1)}:1</span>
            </span>
            <input
              type="range"
              min={1}
              max={20}
              step={0.5}
              value={slot.params.ratio}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { ratio: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Release</span>
              <span className="font-mono">{Math.round(slot.params.releaseSec * 1000)} ms</span>
            </span>
            <input
              type="range"
              min={0.02}
              max={1}
              step={0.02}
              value={slot.params.releaseSec}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { releaseSec: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Makeup</span>
              <span className="font-mono">{slot.params.makeupGainDb.toFixed(1)} dB</span>
            </span>
            <input
              type="range"
              min={-6}
              max={18}
              step={0.5}
              value={slot.params.makeupGainDb}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { makeupGainDb: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
        </div>
      );

    case "delay":
      return (
        <div className="space-y-2 pt-2 text-[11px]">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[var(--text-muted)]">Sync Time</span>
            <div className="flex items-center gap-1">
              {DELAY_DIVISIONS.map((div) => (
                <button
                  key={div}
                  type="button"
                  onClick={() => updateMixerEffectParams(insertId, slot.id, { division: div })}
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold transition ${
                    slot.params.division === div
                      ? "border-[var(--accent-primary)] bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {div}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="flex justify-between text-[var(--text-muted)]">
                <span>Fdbk</span>
                <span className="font-mono">{Math.round(slot.params.feedback * 100)}%</span>
              </span>
              <input
                type="range"
                min={0}
                max={0.85}
                step={0.05}
                value={slot.params.feedback}
                onChange={(e) =>
                  updateMixerEffectParams(insertId, slot.id, { feedback: Number(e.target.value) })
                }
                className="daw-range h-1.5 w-full"
              />
            </label>
            <label className="space-y-1">
              <span className="flex justify-between text-[var(--text-muted)]">
                <span>Tone</span>
                <span className="font-mono">{(slot.params.toneHz / 1000).toFixed(1)}k</span>
              </span>
              <input
                type="range"
                min={400}
                max={12000}
                step={200}
                value={slot.params.toneHz}
                onChange={(e) =>
                  updateMixerEffectParams(insertId, slot.id, { toneHz: Number(e.target.value) })
                }
                className="daw-range h-1.5 w-full"
              />
            </label>
            <label className="space-y-1">
              <span className="flex justify-between text-[var(--text-muted)]">
                <span>Mix</span>
                <span className="font-mono">{Math.round(slot.params.mix * 100)}%</span>
              </span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={slot.params.mix}
                onChange={(e) =>
                  updateMixerEffectParams(insertId, slot.id, { mix: Number(e.target.value) })
                }
                className="daw-range h-1.5 w-full"
              />
            </label>
          </div>
        </div>
      );

    case "reverb":
      return (
        <div className="grid grid-cols-2 gap-2 pt-2 text-[11px]">
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Low-Cut</span>
              <span className="font-mono">{Math.round(slot.params.lowCutHz)} Hz</span>
            </span>
            <input
              type="range"
              min={60}
              max={1200}
              step={20}
              value={slot.params.lowCutHz}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { lowCutHz: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Wet Mix</span>
              <span className="font-mono">{Math.round(slot.params.mix * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={slot.params.mix}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { mix: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
        </div>
      );

    case "softclipper":
      return (
        <div className="grid grid-cols-3 gap-2 pt-2 text-[11px]">
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Drive</span>
              <span className="font-mono">{slot.params.drive.toFixed(1)}x</span>
            </span>
            <input
              type="range"
              min={1}
              max={10}
              step={0.2}
              value={slot.params.drive}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { drive: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Clip</span>
              <span className="font-mono">{Math.round(slot.params.clipAmount * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={slot.params.clipAmount}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { clipAmount: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
          <label className="space-y-1">
            <span className="flex justify-between text-[var(--text-muted)]">
              <span>Trim</span>
              <span className="font-mono">{Math.round(slot.params.outputGain * 100)}%</span>
            </span>
            <input
              type="range"
              min={0.25}
              max={1.5}
              step={0.05}
              value={slot.params.outputGain}
              onChange={(e) =>
                updateMixerEffectParams(insertId, slot.id, { outputGain: Number(e.target.value) })
              }
              className="daw-range h-1.5 w-full"
            />
          </label>
        </div>
      );
  }
}

function MixerStrip({
  insert,
  isSelected,
  meterRef,
  onSelect,
}: {
  insert: MixerInsert;
  isSelected: boolean;
  meterRef: (el: HTMLDivElement | null) => void;
  onSelect: () => void;
}) {
  const updateMixerInsert = useJamStore((s) => s.updateMixerInsert);
  const isMaster = insert.id === 0;
  const activeFxCount = insert.effects.filter((fx) => fx.enabled).length;

  return (
    <div
      onClick={onSelect}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`flex w-[74px] shrink-0 cursor-pointer flex-col items-center gap-2 rounded-lg border p-2 transition select-none ${
        isSelected
          ? "border-[var(--accent-primary)] bg-[var(--bg-control-hover)] shadow-sm"
          : "border-[var(--border-subtle)] bg-[var(--bg-control)] hover:border-[var(--border-strong)]"
      }`}
    >
      {/* Insert Header & Active FX Dot */}
      <div className="flex w-full items-center justify-between gap-1">
        <span className="font-mono text-[10px] font-bold text-[var(--text-secondary)]">
          {isMaster ? "MST" : String(insert.id).padStart(2, "0")}
        </span>
        <span
          title={activeFxCount > 0 ? `${activeFxCount} active FX` : "No active FX"}
          className={`h-2 w-2 rounded-full ${
            activeFxCount > 0
              ? "bg-[var(--accent-primary)] shadow-[0_0_6px_var(--accent-glow)]"
              : "bg-[var(--border-strong)]/60"
          }`}
        />
      </div>

      <span className="w-full truncate text-center text-[10px] font-semibold text-[var(--text-primary)]">
        {insert.name}
      </span>

      {/* Live Vertical Peak Meter + Vertical Fader */}
      <div className="flex h-28 items-center justify-center gap-2">
        {/* Peak Meter */}
        <div className="relative flex h-24 w-2 items-end overflow-hidden rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <div
            ref={meterRef}
            style={{ height: "0%" }}
            className="w-full rounded-full bg-gradient-to-t from-emerald-400 via-cyan-400 to-amber-400 transition-[height] duration-75"
          />
        </div>

        {/* Vertical Volume Fader */}
        <div
          className="flex h-24 w-6 items-center justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="range"
            min={0}
            max={1.25}
            step={0.01}
            aria-label={`${insert.name} fader volume`}
            value={insert.volume}
            onChange={(e) =>
              updateMixerInsert(insert.id, { volume: Number(e.target.value) })
            }
            className="daw-range h-1.5 w-24 -rotate-90 cursor-pointer"
          />
        </div>
      </div>

      <span className="font-mono text-[9px] text-[var(--text-muted)]">
        {Math.round(insert.volume * 100)}%
      </span>

      {/* Pan Slider */}
      <div className="w-full space-y-0.5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between font-mono text-[8px] text-[var(--text-muted)]">
          <span>PAN</span>
          <span>{formatPanLabel(insert.pan)}</span>
        </div>
        <input
          type="range"
          min={-1}
          max={1}
          step={0.05}
          aria-label={`${insert.name} pan`}
          value={insert.pan}
          onChange={(e) => updateMixerInsert(insert.id, { pan: Number(e.target.value) })}
          className="daw-range h-1 w-full"
        />
      </div>

      {/* Mute / Solo Buttons */}
      <div className="flex w-full items-center gap-1" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          aria-pressed={insert.muted}
          onClick={() => updateMixerInsert(insert.id, { muted: !insert.muted })}
          className={`flex-1 rounded border py-0.5 font-mono text-[9px] font-bold transition ${
            insert.muted
              ? "border-rose-500/60 bg-rose-500/20 text-rose-300"
              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          M
        </button>
        {!isMaster ? (
          <button
            type="button"
            aria-pressed={insert.solo}
            onClick={() => updateMixerInsert(insert.id, { solo: !insert.solo })}
            className={`flex-1 rounded border py-0.5 font-mono text-[9px] font-bold transition ${
              insert.solo
                ? "border-amber-400/60 bg-amber-400/20 text-amber-300"
                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            S
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function MixerPanel() {
  const isMixerOpen = useJamStore((s) => s.isMixerOpen);
  const setMixerOpen = useJamStore((s) => s.setMixerOpen);
  const mixer = useJamStore((s) => s.mixer);
  const selectedInsertId = useJamStore((s) => s.selectedMixerInsertId);
  const selectMixerInsert = useJamStore((s) => s.selectMixerInsert);
  const addMixerEffect = useJamStore((s) => s.addMixerEffect);
  const removeMixerEffect = useJamStore((s) => s.removeMixerEffect);
  const toggleMixerEffect = useJamStore((s) => s.toggleMixerEffect);

  const [openAddSlotIndex, setOpenAddSlotIndex] = useState<number | null>(null);
  const [expandedEffectId, setExpandedEffectId] = useState<string | null>(null);
  const meterRefs = useRef<Record<number, HTMLDivElement | null>>({});

  // Run peak meter rAF loop ONLY while MixerPanel is open (zero CPU when collapsed)
  useEffect(() => {
    if (!isMixerOpen) return;
    let rafId = 0;

    const updateMeters = () => {
      for (let id = 0; id <= MIXER_INSERT_COUNT; id += 1) {
        const el = meterRefs.current[id];
        if (!el) continue;
        const peak = readMixerInsertPeak(id);
        const pct = Math.min(100, Math.round(Math.pow(peak, 0.7) * 100));
        el.style.height = `${pct}%`;
      }
      rafId = window.requestAnimationFrame(updateMeters);
    };

    rafId = window.requestAnimationFrame(updateMeters);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isMixerOpen]);

  if (!isMixerOpen) return null;

  const masterInsert = mixer.inserts[0]!;
  const selectedInsert = mixer.inserts[selectedInsertId] ?? masterInsert;

  return (
    <section
      aria-label="Prism Studio Mixer"
      className="daw-panel min-w-0 rounded-xl p-3 font-sans sm:p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
        <div className="flex items-center gap-2">
          <h2 className="text-xs font-bold tracking-wider text-[var(--text-primary)] uppercase">
            Mixer — Master &amp; Inserts 1–12
          </h2>
          <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
            Selected: {selectedInsert.name}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setMixerOpen(false)}
          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-control)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-secondary)] transition hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          Collapse Mixer
        </button>
      </div>

      <div className="flex min-w-0 flex-col gap-3 lg:flex-row">
        {/* Left/Main Section: Pinned Master + Horizontally Scrollable Inserts 1-12 */}
        <div className="flex min-w-0 flex-1 items-stretch gap-2 overflow-hidden">
          {/* Pinned Master Strip */}
          <div className="shrink-0 border-r border-[var(--border-strong)] pr-2">
            <MixerStrip
              insert={masterInsert}
              isSelected={selectedInsertId === 0}
              meterRef={(el) => {
                meterRefs.current[0] = el;
              }}
              onSelect={() => {
                selectMixerInsert(0);
                setOpenAddSlotIndex(null);
              }}
            />
          </div>

          {/* Scrollable Inserts 1..12 */}
          <div className="daw-scroll flex min-w-0 flex-1 items-stretch gap-2 overflow-x-auto pb-1.5">
            {INSERT_IDS.map((id) => {
              const ins = mixer.inserts[id];
              if (!ins) return null;
              return (
                <MixerStrip
                  key={id}
                  insert={ins}
                  isSelected={selectedInsertId === id}
                  meterRef={(el) => {
                    meterRefs.current[id] = el;
                  }}
                  onSelect={() => {
                    selectMixerInsert(id);
                    setOpenAddSlotIndex(null);
                  }}
                />
              );
            })}
          </div>
        </div>

        {/* Right Section: Selected Insert 4-Slot FX Rack */}
        <div className="w-full shrink-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 lg:w-[304px]">
          <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
            <div>
              <h3 className="text-xs font-bold text-[var(--text-primary)]">
                {selectedInsert.name} FX Rack
              </h3>
              <p className="font-mono text-[10px] text-[var(--text-muted)]">
                {selectedInsert.effects.length} / {MIXER_MAX_FX_SLOTS} slots used
              </p>
            </div>
          </div>

          <div className="space-y-2">
            {Array.from({ length: MIXER_MAX_FX_SLOTS }, (_, slotIdx) => {
              const slot = selectedInsert.effects[slotIdx];
              const isExpanded = slot ? expandedEffectId === slot.id : false;
              const isMenuOpen = openAddSlotIndex === slotIdx;

              if (!slot) {
                const isNextAvailable = slotIdx === selectedInsert.effects.length;
                return (
                  <div key={`empty-${slotIdx}`} className="relative">
                    <button
                      type="button"
                      disabled={!isNextAvailable}
                      onClick={() =>
                        setOpenAddSlotIndex((prev) => (prev === slotIdx ? null : slotIdx))
                      }
                      className="flex w-full items-center justify-between rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-control)]/50 px-3 py-2 text-xs font-medium text-[var(--text-muted)] transition hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)] disabled:cursor-default disabled:opacity-45"
                    >
                      <span className="font-mono text-[10px]">Slot {slotIdx + 1}</span>
                      <span>{isNextAvailable ? "+ Add Plugin" : "Empty"}</span>
                    </button>

                    {isMenuOpen ? (
                      <div
                        role="menu"
                        aria-label="Add stock FX plugin"
                        className="absolute right-0 bottom-full z-40 mb-1 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface-elevated)] p-1.5 shadow-2xl"
                      >
                        {MIXER_PLUGIN_CATALOG.map((plugin) => (
                          <button
                            key={plugin.type}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              addMixerEffect(selectedInsert.id, plugin.type);
                              setOpenAddSlotIndex(null);
                            }}
                            className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left transition hover:bg-[var(--bg-control-hover)]"
                          >
                            <span className="text-xs font-semibold text-[var(--text-primary)]">
                              {plugin.label}
                            </span>
                            <span className="text-[10px] text-[var(--text-muted)]">
                              {plugin.description}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              }

              return (
                <div
                  key={slot.id}
                  className={`rounded-lg border px-2.5 py-2 transition ${
                    slot.enabled
                      ? "border-[var(--border-strong)] bg-[var(--bg-control)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-control)]/50 opacity-70"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedEffectId((prev) => (prev === slot.id ? null : slot.id))
                      }
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {isExpanded ? "▾" : "▸"}
                      </span>
                      <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                        {getPluginLabel(slot.type)}
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-pressed={slot.enabled}
                      onClick={() => toggleMixerEffect(selectedInsert.id, slot.id)}
                      className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase transition ${
                        slot.enabled
                          ? "border-[var(--accent-primary)]/60 bg-[var(--accent-primary)]/15 text-[var(--accent-primary)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                      }`}
                    >
                      {slot.enabled ? "On" : "Off"}
                    </button>

                    <button
                      type="button"
                      aria-label={`Remove ${getPluginLabel(slot.type)}`}
                      onClick={() => {
                        removeMixerEffect(selectedInsert.id, slot.id);
                        if (expandedEffectId === slot.id) setExpandedEffectId(null);
                      }}
                      className="rounded px-1 font-mono text-xs text-[var(--text-muted)] hover:bg-[var(--bg-control-hover)] hover:text-rose-400"
                    >
                      &times;
                    </button>
                  </div>

                  {isExpanded ? (
                    <PluginParamsEditor insertId={selectedInsert.id} slot={slot} />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
