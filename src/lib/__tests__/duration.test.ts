import { describe, expect, it } from "vitest";
import { formatDuration, parseDurationMinutes, timeProgress } from "../duration";

describe("parseDurationMinutes", () => {
  it("analyse les formats ergonomiques heures/minutes", () => {
    expect(parseDurationMinutes("2h30")).toBe(150);
    expect(parseDurationMinutes("2h 30m")).toBe(150);
    expect(parseDurationMinutes("2h 30min")).toBe(150);
    expect(parseDurationMinutes("2h")).toBe(120);
    expect(parseDurationMinutes("0h45")).toBe(45);
    expect(parseDurationMinutes("45m")).toBe(45);
    expect(parseDurationMinutes("45min")).toBe(45);
    expect(parseDurationMinutes("45")).toBe(45);
    expect(parseDurationMinutes("1.5h")).toBe(90);
    expect(parseDurationMinutes("1,5h")).toBe(90);
  });

  it("refuse les durées nulles, négatives ou mal formées", () => {
    expect(parseDurationMinutes("")).toBeNull();
    expect(parseDurationMinutes("0")).toBeNull();
    expect(parseDurationMinutes("0h0")).toBeNull();
    expect(parseDurationMinutes("-10m")).toBeNull();
    expect(parseDurationMinutes("abc")).toBeNull();
    expect(parseDurationMinutes(0)).toBeNull();
    expect(parseDurationMinutes(-5)).toBeNull();
  });
});

describe("formatDuration & timeProgress", () => {
  it("formate les minutes lisiblement", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(0)).toBe("0min");
    expect(formatDuration(45)).toBe("45min");
    expect(formatDuration(120)).toBe("2h");
    expect(formatDuration(150)).toBe("2h30");
    expect(formatDuration(65)).toBe("1h05");
  });

  it("calcule la progression et détecte le dépassement", () => {
    expect(timeProgress(60, 120)).toEqual({ percent: 50, overrun: false, remaining: 60 });
    expect(timeProgress(150, 120)).toEqual({ percent: 100, overrun: true, remaining: -30 });
    expect(timeProgress(30, null)).toEqual({ percent: 0, overrun: false, remaining: null });
  });
});
