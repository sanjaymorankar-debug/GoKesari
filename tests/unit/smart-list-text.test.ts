/** Typed / device-read shopping lists (scan page without the AI reader, 24-Dec-2026). */
import { describe, expect, it } from "vitest";

import { listItemName } from "@/lib/qty-words";
import { splitListText } from "@/lib/smart-list-text";

describe("listItemName", () => {
  it("drops the quantity, numbering and bullets", () => {
    expect(listItemName("1. Sugar 2 kg")).toBe("Sugar");
    expect(listItemName("- Toor dal 500 gm")).toBe("Toor dal");
    expect(listItemName("साखर १ किलो")).toBe("साखर");
    expect(listItemName("१. तूप अर्धा किलो")).toBe("तूप");
    expect(listItemName("Parle-G 4")).toBe("Parle-G");
    expect(listItemName("Milk 2L")).toBe("Milk");
  });
});

describe("splitListText", () => {
  it("gives one item per line and splits comma lists", () => {
    const lines = splitListText("Shopping list\n1. Sugar 1kg\nTea, Milk 2L\n\n  \nTotal 450");
    expect(lines.map((l) => l.name)).toEqual(["Sugar", "Tea", "Milk"]);
    expect(lines[0].raw).toBe("1. Sugar 1kg");
  });

  it("leaves out OCR noise and keeps decimals with commas together", () => {
    expect(splitListText("|\n~ ~\nRice 1,5 kg").map((l) => l.name)).toEqual(["Rice"]);
  });

  it("stops at 100 items", () => {
    expect(splitListText(Array.from({ length: 150 }, (_, i) => `Soap ${i}`).join("\n"))).toHaveLength(100);
  });
});
