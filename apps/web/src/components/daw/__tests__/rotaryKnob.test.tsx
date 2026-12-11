import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  clampKnobValue,
  computeKnobNextKeyValue,
  computeKnobResetValue,
  RotaryKnob,
} from "../RotaryKnob";

describe("RotaryKnob", () => {
  it("clamps and quantizes values cleanly to [min, max] and step", () => {
    expect(clampKnobValue(25, -12, 12, 0.5)).toBe(12);
    expect(clampKnobValue(-99, -12, 12, 0.5)).toBe(-12);
    expect(clampKnobValue(3.3, -12, 12, 0.5)).toBe(3.5);
    expect(clampKnobValue(Number.NaN, 0, 1, 0.05)).toBe(0);
  });

  it("renders unipolar knob with accessible slider ARIA attributes and active arc", () => {
    const atMinHtml = renderToStaticMarkup(
      <RotaryKnob
        label="Mix"
        value={0}
        min={0}
        max={1}
        step={0.05}
        accent="cyan"
        formatValue={(v) => `${Math.round(v * 100)}%`}
        onChange={vi.fn()}
      />,
    );
    expect(atMinHtml).toContain('role="slider"');
    expect(atMinHtml).toContain('aria-label="Mix"');
    expect(atMinHtml).toContain('aria-valuemin="0"');
    expect(atMinHtml).toContain('aria-valuemax="1"');
    expect(atMinHtml).toContain('aria-valuenow="0"');
    expect(atMinHtml).toContain('aria-valuetext="0%"');
    expect(atMinHtml).toContain('data-bipolar="false"');
    expect(atMinHtml).toContain("touch-action:none");
    expect(atMinHtml).not.toContain('data-testid="knob-active-arc"');

    const activeHtml = renderToStaticMarkup(
      <RotaryKnob
        label="Mix"
        value={0.65}
        min={0}
        max={1}
        step={0.05}
        accent="cyan"
        formatValue={(v) => `${Math.round(v * 100)}%`}
        onChange={vi.fn()}
      />,
    );
    expect(activeHtml).toContain('data-testid="knob-active-arc"');
    expect(activeHtml).toContain("#22d3ee");
    expect(activeHtml).toContain("65%");
  });

  it("renders bipolar knob with zero arc at center and active arc on positive/negative deflection", () => {
    const centerHtml = renderToStaticMarkup(
      <RotaryKnob
        label="Low"
        value={0}
        min={-12}
        max={12}
        step={0.5}
        defaultValue={0}
        bipolar
        accent="violet"
        onChange={vi.fn()}
      />,
    );
    expect(centerHtml).toContain('data-bipolar="true"');
    expect(centerHtml).not.toContain('data-testid="knob-active-arc"');

    const negativeHtml = renderToStaticMarkup(
      <RotaryKnob
        label="Low"
        value={-6}
        min={-12}
        max={12}
        step={0.5}
        defaultValue={0}
        bipolar
        accent="violet"
        onChange={vi.fn()}
      />,
    );
    expect(negativeHtml).toContain('data-testid="knob-active-arc"');

    const positiveHtml = renderToStaticMarkup(
      <RotaryKnob
        label="Low"
        value={6}
        min={-12}
        max={12}
        step={0.5}
        defaultValue={0}
        bipolar
        accent="violet"
        onChange={vi.fn()}
      />,
    );
    expect(positiveHtml).toContain('data-testid="knob-active-arc"');
  });

  it("computes double-click reset target accurately for defaultValue, bipolar, and unipolar modes", () => {
    expect(computeKnobResetValue({ min: 0, max: 1, step: 0.05, defaultValue: 0.25 })).toBe(0.25);
    expect(computeKnobResetValue({ min: -12, max: 12, step: 0.5, bipolar: true })).toBe(0);
    expect(computeKnobResetValue({ min: 1, max: 10, step: 0.2, bipolar: false })).toBe(1);
  });

  it("adjusts values cleanly via keyboard arrows, Home, and End with clamping", () => {
    expect(
      computeKnobNextKeyValue({ key: "ArrowUp", value: 0, min: -12, max: 12, step: 0.5 }),
    ).toBe(0.5);
    expect(
      computeKnobNextKeyValue({ key: "ArrowRight", value: 0.5, min: -12, max: 12, step: 0.5 }),
    ).toBe(1);
    expect(
      computeKnobNextKeyValue({ key: "ArrowDown", value: 0, min: -12, max: 12, step: 0.5 }),
    ).toBe(-0.5);
    expect(
      computeKnobNextKeyValue({ key: "ArrowLeft", value: -12, min: -12, max: 12, step: 0.5 }),
    ).toBe(-12);
    expect(
      computeKnobNextKeyValue({ key: "Home", value: 4, min: -12, max: 12, step: 0.5 }),
    ).toBe(-12);
    expect(
      computeKnobNextKeyValue({ key: "End", value: 4, min: -12, max: 12, step: 0.5 }),
    ).toBe(12);
    expect(
      computeKnobNextKeyValue({ key: "Tab", value: 4, min: -12, max: 12, step: 0.5 }),
    ).toBeNull();
  });
});
