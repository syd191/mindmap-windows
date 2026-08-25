import { describe, expect, it } from "vitest";
import {
  fileNameFromPath,
  fileStemFromPath,
  joinPath,
  parentDirectory,
  safeFileName,
} from "./pathUtils";

describe("pathUtils", () => {
  it("handles Windows paths", () => {
    const path = "C:\\Users\\Alice\\Maps\\demo.mmap";
    expect(fileNameFromPath(path)).toBe("demo.mmap");
    expect(fileStemFromPath(path, ".mmap")).toBe("demo");
    expect(parentDirectory(path)).toBe("C:\\Users\\Alice\\Maps");
    expect(joinPath(parentDirectory(path), "demo.xmind")).toBe(
      "C:\\Users\\Alice\\Maps\\demo.xmind",
    );
  });

  it("handles POSIX paths and drive roots", () => {
    expect(fileNameFromPath("/Users/alice/demo.mmap")).toBe("demo.mmap");
    expect(parentDirectory("/Users/alice/demo.mmap")).toBe("/Users/alice");
    expect(parentDirectory("C:\\demo.mmap")).toBe("C:\\");
  });

  it("sanitizes Windows-incompatible filename characters", () => {
    expect(safeFileName('计划: Q3 / "研发"?')).toBe("计划_ Q3 _ _研发__");
    expect(safeFileName("...", "map")).toBe("map");
  });
});
