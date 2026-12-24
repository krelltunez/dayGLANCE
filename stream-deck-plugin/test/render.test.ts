import { describe, expect, it } from "vitest";
import { renderKey, renderStrip, skippedOpts } from "../src/render";

const svg = (uri: string) => Buffer.from(uri.split(",")[1], "base64").toString();

describe("a skipped calendar event", () => {
  it("is struck through, faded and labelled, on a key and on the strip", () => {
    for (const render of [renderKey, renderStrip]) {
      const out = svg(render(skippedOpts("Standup", "#3b82f6")));
      expect(out).toContain(">Skipped</text>");
      expect(out).toContain("<line ");
      expect(out).toMatch(/fill="#3b82f6" fill-opacity="0.4"/);
      const plain = svg(render({ value: "Standup", sub: "9:00 AM", barColor: "#3b82f6" }));
      expect(plain).not.toContain("<line ");
      expect(plain).toMatch(/fill="#3b82f6"\/>/);
    }
  });
});
