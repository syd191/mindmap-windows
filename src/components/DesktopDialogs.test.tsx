import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AboutModal from "./AboutModal";
import HelpModal from "./HelpModal";

describe("Windows 帮助窗口", () => {
  it("关闭状态不渲染对话框", () => {
    render(<HelpModal open={false} onClose={vi.fn()} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("通过 Portal 居中渲染帮助内容并能关闭", () => {
    const onClose = vi.fn();
    render(<HelpModal open onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "帮助与快捷键" });
    expect(dialog.closest(".dialog-mask")?.parentElement).toBe(document.body);
    expect(screen.getByText("文件兼容")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "知道了" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("Windows 关于窗口", () => {
  it("展示本地优先与 XMind 兼容信息", () => {
    render(<AboutModal open onClose={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "关于 思维导图" })).toBeInTheDocument();
    expect(screen.getByText("本地优先")).toBeInTheDocument();
    expect(screen.getByText("XMind 兼容")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /项目主页/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /原项目（MIT）/ })).not.toBeInTheDocument();
  });

  it("按 Escape 关闭", () => {
    const onClose = vi.fn();
    render(<AboutModal open onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
