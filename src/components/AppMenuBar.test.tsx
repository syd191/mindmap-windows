import { fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { AppMenuBar, CompactTitleBar } from "./AppMenuBar";

function renderMenu(theme = "dark") {
  const onCommand = vi.fn();
  const onOpenRecent = vi.fn();
  const view = render(<AppMenuBar theme={theme} onCommand={onCommand} onOpenRecent={onOpenRecent} />);
  return { ...view, onCommand, onOpenRecent };
}

describe("AppMenuBar: Windows 一体化菜单栏", () => {
  it("标题、菜单和窗口按钮位于同一条自绘标题栏", () => {
    const { container } = renderMenu();
    const titlebar = container.querySelector(".app-titlebar");
    expect(titlebar).toHaveTextContent("思维导图文件编辑视图插入主题帮助");
    expect(titlebar).not.toHaveAttribute("data-tauri-drag-region");
    expect(titlebar?.querySelector(".titlebar-brand")).toHaveAttribute("data-tauri-drag-region");
    expect(titlebar?.querySelector(".titlebar-drag-space")).toHaveAttribute("data-tauri-drag-region");
    const css = readFileSync("src/components/AppMenuBar.css", "utf8");
    const titlebarRule = css.match(/\.app-titlebar\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(titlebarRule).not.toContain("-webkit-app-region: drag");
    const appCss = readFileSync("src/App.css", "utf8");
    expect(appCss).toContain(":not(.dialog-mask):not(.app-titlebar)");
    expect(titlebar?.querySelectorAll(".window-control")).toHaveLength(3);
    expect(screen.getByTitle("最小化")).toBeInTheDocument();
    expect(screen.getByTitle("最大化")).toBeInTheDocument();
    expect(screen.getByTitle("关闭")).toBeInTheDocument();
  });

  it("文件菜单把多格式打开、保存和多格式导出收在一起", () => {
    const { onCommand } = renderMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "文件" }));
    expect(screen.getByText("打开")).toBeInTheDocument();
    expect(screen.getAllByText("XMind 工作簿…")).toHaveLength(2);
    expect(screen.getByText("导出为")).toBeInTheDocument();
    fireEvent.click(screen.getByText("保存"));
    expect(onCommand).toHaveBeenCalledWith("save");
  });

  it("不提供与标题栏按钮重复的窗口菜单", () => {
    renderMenu();
    expect(screen.queryByRole("menuitem", { name: "窗口" })).not.toBeInTheDocument();
  });

  it("主题菜单标记当前皮肤并能切换浅色", () => {
    const { onCommand } = renderMenu("dark");
    fireEvent.click(screen.getByRole("menuitem", { name: "主题" }));
    expect(screen.getByText("深色").closest("button")).toHaveTextContent("✓");
    fireEvent.click(screen.getByText("浅色"));
    expect(onCommand).toHaveBeenCalledWith("theme-light");
  });

  it("帮助菜单只保留帮助入口和关于入口", () => {
    const { onCommand } = renderMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "帮助" }));
    expect(screen.getByText("帮助与快捷键")).toBeInTheDocument();
    expect(screen.getByText("关于 思维导图")).toBeInTheDocument();
    expect(screen.queryByText("XMind 兼容说明")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("帮助与快捷键"));
    expect(onCommand).toHaveBeenCalledWith("help");
  });

  it("触发全局快捷键时收起已打开的菜单", () => {
    renderMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "主题" }));
    expect(screen.getByText("跟随系统")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "F1" });
    expect(screen.queryByText("跟随系统")).not.toBeInTheDocument();
  });
});

describe("CompactTitleBar", () => {
  it("偏好窗口也使用同一套标题栏和中文窗口控件", () => {
    const onClose = vi.fn();
    const { container } = render(<CompactTitleBar title="偏好设置" onClose={onClose} />);
    expect(container.querySelector(".app-titlebar")).not.toHaveAttribute("data-tauri-drag-region");
    expect(container.querySelector(".titlebar-drag-space")).toHaveAttribute("data-tauri-drag-region");
    expect(screen.getByText("偏好设置")).toBeInTheDocument();
    fireEvent.click(screen.getByTitle("关闭"));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
