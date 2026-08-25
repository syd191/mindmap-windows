import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { exportXMind, importXMind } from "./xmind";
import type { Content } from "../types";

function sampleContent(): Content {
  return {
    version: "1.0.0",
    canvas_state: { zoom: 1, pan_x: 0, pan_y: 0 },
    root: {
      id: "root",
      topic: "研发计划",
      priority: "P0",
      style: { color: "#112233", background: "#ddeeff", font_size: 18 },
      collapsed: false,
      icons: [],
      reminder_ids: [],
      image: {
        path: "data:image/png;base64,iVBORw0KGgo=",
        width: 80,
        height: 40,
      },
      children: [
        {
          id: "child",
          topic: "Windows 版本",
          priority: "P2",
          collapsed: true,
          icons: [],
          reminder_ids: [],
          children: [],
        },
      ],
    },
  };
}

describe("XMind import/export", () => {
  it("exports a standard ZIP workbook with modern and legacy content", async () => {
    const bytes = await exportXMind(sampleContent());
    expect(Array.from(bytes.slice(0, 2))).toEqual([0x50, 0x4b]);

    const zip = await JSZip.loadAsync(bytes);
    expect(zip.file("content.json")).not.toBeNull();
    expect(zip.file("content.xml")).not.toBeNull();
    expect(zip.file("metadata.json")).not.toBeNull();
    expect(zip.file("manifest.json")).not.toBeNull();
    expect(zip.file("resources/root.png")).not.toBeNull();

    const workbook = JSON.parse(await zip.file("content.json")!.async("text"));
    expect(workbook[0].rootTopic.title).toBe("研发计划");
    expect(workbook[0].rootTopic.children.attached[0].title).toBe("Windows 版本");
  });

  it("round-trips hierarchy, collapse state, priority, style, and images", async () => {
    const result = await importXMind(await exportXMind(sampleContent()));
    expect(result.sheetCount).toBe(1);
    expect(result.content.root.topic).toBe("研发计划");
    expect(result.content.root.priority).toBe("P0");
    expect(result.content.root.style?.color).toBe("#112233");
    expect(result.content.root.style?.font_size).toBe(18);
    expect(result.content.root.image?.path).toMatch(/^data:image\/png;base64,/);
    expect(result.content.root.children?.[0]).toMatchObject({
      topic: "Windows 版本",
      priority: "P2",
      collapsed: true,
    });
  });

  it("imports legacy XMind 8 content.xml", async () => {
    const zip = new JSZip();
    zip.file(
      "content.xml",
      '<?xml version="1.0" encoding="UTF-8"?><xmap-content><sheet id="s1"><topic id="r"><title>旧版主题</title><children><topics type="attached"><topic id="c"><title>旧版子节点</title></topic></topics></children></topic><title>Sheet 1</title></sheet></xmap-content>',
    );
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const result = await importXMind(bytes);
    expect(result.content.root.topic).toBe("旧版主题");
    expect(result.content.root.children?.[0].topic).toBe("旧版子节点");
  });

  it("rejects ZIP files without XMind content", async () => {
    const zip = new JSZip();
    zip.file("readme.txt", "not a workbook");
    const bytes = await zip.generateAsync({ type: "uint8array" });
    await expect(importXMind(bytes)).rejects.toThrow("content.json/content.xml");
  });
});
