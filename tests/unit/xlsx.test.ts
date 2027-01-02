import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { buildXlsx } from "../../src/services/xlsx";

function unzipXlsx(data: Uint8Array): Record<string, string> {
  const files = unzipSync(data);
  return Object.fromEntries(
    Object.entries(files).map(([name, bytes]) => [name, strFromU8(bytes)]),
  );
}

describe("buildXlsx", () => {
  it("produces a valid OOXML package with header and data rows", () => {
    const data = buildXlsx([
      {
        name: "RPT-TM-04 Movement Events",
        columns: ["Tray", "Vials", "Flag"],
        rows: [
          ["T-1", 120, true],
          ["T-2", null, "n/a"],
        ],
      },
    ]);

    const files = unzipXlsx(data);
    expect(files["[Content_Types].xml"]).toContain("spreadsheetml");
    expect(files["xl/workbook.xml"]).toContain("RPT-TM-04 Movement Events");
    expect(files["xl/_rels/workbook.xml.rels"]).toContain("worksheets/sheet1.xml");

    const sheet = files["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain('t="inlineStr"');
    expect(sheet).toContain("<v>120</v>");
    expect(sheet).toContain('t="b"><v>1</v>');
    expect(sheet).toContain("xml:space=\"preserve\"");
    // Header row is styled bold (style index 1), data rows bordered (index 2).
    expect(sheet).toContain('r="A1" s="1"');
    expect(sheet).toContain('r="A2" s="2"');
  });

  it("escapes XML special characters in cell text", () => {
    const data = buildXlsx([
      { name: "S", columns: ["Remarks"], rows: [["a & b <tag> \"q\""]] },
    ]);
    const sheet = unzipXlsx(data)["xl/worksheets/sheet1.xml"];
    expect(sheet).toContain("a &amp; b &lt;tag&gt; &quot;q&quot;");
    expect(sheet).not.toContain("<tag>");
  });

  it("sanitizes invalid worksheet names", () => {
    const data = buildXlsx([
      { name: "bad/name:*?", columns: ["A"], rows: [] },
    ]);
    const workbook = unzipXlsx(data)["xl/workbook.xml"];
    expect(workbook).not.toContain("bad/name");
    expect(workbook).toContain('name="bad name"');
  });
});
