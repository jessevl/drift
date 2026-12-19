/**
 * @file people.test.ts
 * @description Tests the People helpers: status and progress lines, the merge target, the review keys and the hand-drawn box.
 * Used by: Vitest.
 */
import { describe, expect, it } from "vitest";
import type { FacePerson } from "@/api/facesApi";
import { boxBetween, boxStyle, mergeTarget, photoAspect, peopleStatus, photoCount, privacyLine, progressLine, progressPercent, reviewKeyAction } from "./people";

const person = (id: string, name: string, faceCount: number): FacePerson => ({ id, name, faceCount, hidden: false, coverFace: "", cover: "" });

describe("people helpers", () => {
  it("writes the status and count lines", () => {
    expect(peopleStatus(23, 9)).toBe("23 people · 9 suggested");
    expect(peopleStatus(1, 0)).toBe("1 person");
    expect(photoCount(3412)).toBe("3,412 photos");
    expect(photoCount(1)).toBe("1 photo");
    expect(progressLine({ analysed: 41880, total: 48000 })).toBe("Analysed 41,880 of 48,000 photos");
  });

  it("computes the share analysed", () => {
    expect(progressPercent({ analysed: 41880, total: 48000 })).toBe(87);
    expect(progressPercent({ analysed: 0, total: 0 })).toBe(0);
    expect(progressPercent({ analysed: 12, total: 10 })).toBe(100);
  });

  it("says what is left and how many are hidden", () => {
    expect(privacyLine({ analysed: 41880, total: 48000 }, 3, true)).toBe("Faces are found on this server and never leave it. 41,880 of 48,000 photos analysed; the rest finish tonight. Hidden people: 3.");
    expect(privacyLine({ analysed: 5, total: 5 }, 0, false)).toBe("Faces are found on this server and never leave it.");
  });

  it("merges into a named person, else the largest group", () => {
    expect(mergeTarget([person("a", "", 148), person("b", "", 96)])?.id).toBe("a");
    expect(mergeTarget([person("a", "", 148), person("b", "Ana", 3)])?.id).toBe("b");
    expect(mergeTarget([person("a", "Ana", 3), person("b", "Ben", 30)])?.id).toBe("b");
    expect(mergeTarget([])).toBeNull();
  });

  it("maps Y, N and S", () => {
    const key = (k: string, mod = false) => reviewKeyAction({ key: k, metaKey: mod, ctrlKey: false, altKey: false });
    expect(key("y")).toBe("yes");
    expect(key("N")).toBe("no");
    expect(key("s")).toBe("skip");
    expect(key("y", true)).toBeNull();
    expect(key("x")).toBeNull();
  });

  it("draws a box in any direction, clamped, and ignores a click", () => {
    expect(boxBetween({ x: 0.5, y: 0.6 }, { x: 0.2, y: 0.1 })).toEqual({ x: 0.2, y: 0.1, w: 0.3, h: 0.5 });
    expect(boxBetween({ x: -0.2, y: 0.5 }, { x: 0.1, y: 1.4 })).toEqual({ x: 0, y: 0.5, w: 0.1, h: 0.5 });
    expect(boxBetween({ x: 0.5, y: 0.5 }, { x: 0.505, y: 0.6 })).toBeNull();
    expect(boxStyle({ x: 0.25, y: 0.1, w: 0.5, h: 0.125 })).toEqual({ left: "25.00%", top: "10.00%", width: "50.00%", height: "12.50%" });
  });

  it("reads the aspect ratio, or assumes 4:3", () => {
    expect(photoAspect({ width: 300, height: 200 })).toBe(1.5);
    expect(photoAspect(null)).toBeCloseTo(4 / 3);
    expect(photoAspect({ width: 0, height: 10 })).toBeCloseTo(4 / 3);
  });
});
