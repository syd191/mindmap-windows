import { memo, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { RecentFiles } from "../types";
import { isTauri } from "../utils/tauriEnv";
import "./AppMenuBar.css";

type MenuLeaf = {
  label: string;
  command?: string;
  accelerator?: string;
  checked?: boolean;
  disabled?: boolean;
  submenu?: MenuLeaf[];
  recentPath?: string;
};

type MenuNode = MenuLeaf | { separator: true };
type MenuGroup = { label: string; items: MenuNode[] };

interface AppMenuBarProps {
  theme: string;
  onCommand: (command: string) => void;
  onOpenRecent: (path: string) => void;
}

interface CompactTitleBarProps {
  title: string;
  onClose?: () => void;
}

const sep = (): MenuNode => ({ separator: true });

function isSeparator(node: MenuNode): node is { separator: true } {
  return "separator" in node;
}

function AppMark() {
  return (
    <span className="titlebar-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="18" cy="5" r="2.4" />
        <circle cx="6" cy="12" r="2.4" />
        <circle cx="18" cy="19" r="2.4" />
        <path d="m8.2 10.8 7.6-4.5M8.2 13.2l7.6 4.5" />
      </svg>
    </span>
  );
}

function WindowControls({ onClose }: { onClose?: () => void }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    const appWindow = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    void appWindow.isMaximized().then(setMaximized).catch(() => {});
    void appWindow.onResized(() => {
      void appWindow.isMaximized().then(setMaximized).catch(() => {});
    }).then((fn) => { unlisten = fn; });
    return () => unlisten?.();
  }, []);

  const minimize = () => {
    if (isTauri()) void getCurrentWindow().minimize();
  };

  const toggleMaximize = async () => {
    if (!isTauri()) return;
    const appWindow = getCurrentWindow();
    await appWindow.toggleMaximize();
    setMaximized(await appWindow.isMaximized());
  };

  const close = () => {
    if (onClose) {
      onClose();
    } else if (isTauri()) {
      void getCurrentWindow().close();
    }
  };

  return (
    <div className="window-controls" aria-label="窗口控制">
      <button type="button" className="window-control" aria-label="最小化" title="最小化" onClick={minimize}>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5h8" /></svg>
      </button>
      <button
        type="button"
        className="window-control"
        aria-label={maximized ? "还原" : "最大化"}
        title={maximized ? "还原" : "最大化"}
        onClick={() => void toggleMaximize()}
      >
        {maximized ? (
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 4.5v-2h6v6h-2M2.5 4.5h5v5h-5z" /></svg>
        ) : (
          <svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2.5" y="2.5" width="7" height="7" /></svg>
        )}
      </button>
      <button type="button" className="window-control window-control-close" aria-label="关闭" title="关闭" onClick={close}>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m2.5 2.5 7 7m0-7-7 7" /></svg>
      </button>
    </div>
  );
}

export function CompactTitleBar({ title, onClose }: CompactTitleBarProps) {
  return (
    <header className="app-titlebar compact-titlebar">
      <div className="titlebar-brand" data-tauri-drag-region>
        <AppMark />
        <span data-tauri-drag-region>{title}</span>
      </div>
      <div className="titlebar-drag-space" data-tauri-drag-region />
      <WindowControls onClose={onClose} />
    </header>
  );
}

export const AppMenuBar = memo(function AppMenuBar({ theme, onCommand, onOpenRecent }: AppMenuBarProps) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [recentFiles, setRecentFiles] = useState<RecentFiles["files"]>([]);
  const barRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (openIndex !== 0 || !isTauri()) return;
    void invoke<RecentFiles>("get_recent_files")
      .then((recent) => setRecentFiles(recent.files.slice(0, 8)))
      .catch(() => setRecentFiles([]));
  }, [openIndex]);

  useEffect(() => {
    if (openIndex === null) return;
    const closeOutside = (event: PointerEvent) => {
      if (!barRef.current?.contains(event.target as Node)) setOpenIndex(null);
    };
    const closeOnShortcut = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "F1" || event.ctrlKey) {
        setOpenIndex(null);
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnShortcut);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnShortcut);
    };
  }, [openIndex]);

  const groups = useMemo<MenuGroup[]>(() => [
    {
      label: "文件",
      items: [
        { label: "新建文档", command: "new", accelerator: "Ctrl+N" },
        {
          label: "打开",
          submenu: [
            { label: "MindMap 文档…", command: "open", accelerator: "Ctrl+O" },
            { label: "XMind 工作簿…", command: "import-xmind" },
            { label: "Markdown 大纲…", command: "import-markdown" },
            { label: "OPML 大纲…", command: "import-opml" },
            { label: "FreeMind 文件…", command: "import-freemind" },
          ],
        },
        {
          label: "打开最近文件",
          disabled: recentFiles.length === 0,
          submenu: recentFiles.length
            ? recentFiles.map((file) => ({ label: file.name, recentPath: file.path }))
            : [{ label: "暂无最近文件", disabled: true }],
        },
        { label: "保存", command: "save", accelerator: "Ctrl+S" },
        sep(),
        {
          label: "导出为",
          submenu: [
            { label: "XMind 工作簿…", command: "export-xmind" },
            { label: "PNG 图片…", command: "export-png" },
            { label: "SVG 矢量图…", command: "export-svg" },
            { label: "Markdown 大纲…", command: "export-markdown" },
            { label: "OPML 大纲…", command: "export-opml" },
          ],
        },
        sep(),
        { label: "偏好设置…", command: "prefs", accelerator: "Ctrl+," },
        { label: "退出", command: "quit", accelerator: "Alt+F4" },
      ],
    },
    {
      label: "编辑",
      items: [
        { label: "撤销", command: "undo", accelerator: "Ctrl+Z" },
        { label: "重做", command: "redo", accelerator: "Ctrl+Y" },
        sep(),
        { label: "查找节点", command: "find-node", accelerator: "Ctrl+F" },
        sep(),
        { label: "编辑节点文本", command: "edit-text", accelerator: "F2" },
        { label: "删除节点", command: "delete-node", accelerator: "Delete" },
      ],
    },
    {
      label: "视图",
      items: [
        { label: "自动布局整理", command: "auto-layout", accelerator: "Ctrl+Shift+L" },
        { label: "显示/隐藏侧边栏", command: "toggle-sidebar", accelerator: "Ctrl+\\" },
      ],
    },
    {
      label: "插入",
      items: [
        { label: "添加子节点", command: "add-child", accelerator: "Tab" },
        { label: "添加兄弟节点", command: "add-sibling", accelerator: "Enter" },
        sep(),
        {
          label: "设置优先级",
          submenu: [
            { label: "P0 · 紧急", command: "prio-p0" },
            { label: "P1 · 高", command: "prio-p1" },
            { label: "P2 · 中", command: "prio-p2" },
            { label: "P3 · 低", command: "prio-p3" },
          ],
        },
      ],
    },
    {
      label: "主题",
      items: [
        { label: "跟随系统", command: "theme-system", checked: theme === "system" },
        { label: "深色", command: "theme-dark", checked: theme === "dark" },
        { label: "浅色", command: "theme-light", checked: theme === "light" },
      ],
    },
    {
      label: "帮助",
      items: [
        { label: "帮助与快捷键", command: "help", accelerator: "F1" },
        sep(),
        { label: "关于 思维导图", command: "about" },
      ],
    },
  ], [recentFiles, theme]);

  const runLeaf = (leaf: MenuLeaf) => {
    if (leaf.disabled) return;
    setOpenIndex(null);
    if (leaf.recentPath) {
      onOpenRecent(leaf.recentPath);
    } else if (leaf.command) {
      onCommand(leaf.command);
    }
  };

  return (
    <header className="app-titlebar" ref={barRef}>
      <div className="titlebar-brand" data-tauri-drag-region>
        <AppMark />
        <span data-tauri-drag-region>思维导图</span>
      </div>
      <nav className="menu-groups" role="menubar" aria-label="应用菜单">
        {groups.map((group, index) => {
          const isOpen = openIndex === index;
          return (
            <div className={`menu-group${isOpen ? " is-open" : ""}`} key={group.label}>
              <button
                type="button"
                className="menu-group-button"
                role="menuitem"
                aria-expanded={isOpen}
                onClick={() => setOpenIndex(isOpen ? null : index)}
              >
                {group.label}
              </button>
              {isOpen ? (
                <div className="app-menu-dropdown" role="menu">
                  {group.items.map((node, itemIndex) => isSeparator(node) ? (
                    <div className="app-menu-separator" key={`separator-${itemIndex}`} />
                  ) : node.submenu ? (
                    <div className="app-menu-submenu" key={node.label}>
                      <button type="button" className={`app-menu-item${node.disabled ? " is-disabled" : ""}`} disabled={node.disabled}>
                        <span className="app-menu-check" />
                        <span className="app-menu-label">{node.label}</span>
                        <span className="app-menu-arrow">›</span>
                      </button>
                      <div className="app-menu-dropdown app-menu-dropdown-nested" role="menu">
                        {node.submenu.map((child) => (
                          <button
                            type="button"
                            className={`app-menu-item${child.disabled ? " is-disabled" : ""}`}
                            disabled={child.disabled}
                            onClick={() => runLeaf(child)}
                            key={`${child.label}-${child.recentPath ?? child.command ?? "item"}`}
                          >
                            <span className="app-menu-check">{child.checked ? "✓" : ""}</span>
                            <span className="app-menu-label">{child.label}</span>
                            {child.accelerator ? <span className="app-menu-accelerator">{child.accelerator}</span> : null}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={`app-menu-item${node.disabled ? " is-disabled" : ""}`}
                      disabled={node.disabled}
                      onClick={() => runLeaf(node)}
                      key={`${node.label}-${node.command ?? "item"}`}
                    >
                      <span className="app-menu-check">{node.checked ? "✓" : ""}</span>
                      <span className="app-menu-label">{node.label}</span>
                      {node.accelerator ? <span className="app-menu-accelerator">{node.accelerator}</span> : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </nav>
      <div className="titlebar-drag-space" data-tauri-drag-region />
      <WindowControls />
    </header>
  );
});
