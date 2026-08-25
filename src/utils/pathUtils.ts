/** Cross-platform path helpers for paths returned by Tauri dialogs. */

export function fileNameFromPath(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return path.slice(index + 1);
}

export function fileStemFromPath(path: string, extension?: string): string {
  const name = fileNameFromPath(path);
  if (extension && name.toLowerCase().endsWith(extension.toLowerCase())) {
    return name.slice(0, -extension.length);
  }
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

export function parentDirectory(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (index < 0) return "";
  // Keep the separator after a Windows drive root (for example C:\\file.xmind).
  if (index === 2 && /^[A-Za-z]:/.test(path)) return path.slice(0, 3);
  return path.slice(0, index);
}

export function joinPath(directory: string | null | undefined, name: string): string {
  if (!directory) return name;
  const separator = directory.includes("\\") && !directory.includes("/") ? "\\" : "/";
  return `${directory.replace(/[\\/]+$/, "")}${separator}${name}`;
}

/** Remove characters Windows refuses in filenames while retaining readable Unicode. */
export function safeFileName(name: string, fallback = "思维导图"): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_")
    .replace(/[. ]+$/g, "")
    .trim();
  return cleaned || fallback;
}
