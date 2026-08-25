import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import MindMapCanvas from "./components/MindMapCanvas";
import Sidebar from "./components/Sidebar";
import StatusBar from "./components/StatusBar";
import AboutModal from "./components/AboutModal";
import HelpModal from "./components/HelpModal";
import { AppMenuBar, CompactTitleBar } from "./components/AppMenuBar";
import ReminderToast from "./components/ReminderToast";
import { useMindMapStore, undo, redo, getHistoryInfo } from "./store";
import { useAutoSave } from "./hooks/useAutoSave";
import { exportPng } from "./hooks/usePngExport";
import { useWindowState } from "./hooks/useWindowState";
import { useMcpBridge } from "./mcp/mcpBridge";
import { initLlmBridge } from "./mcp/operationBridge";
import LlmSessionBanner from "./components/LlmSessionBanner";
import LlmOperationHistory from "./components/LlmOperationHistory";
import {
  initDevLogger,
  logUserAction,
  logState,
} from "./utils/devLogger";
import { isTauri, warnBrowserModeOnce } from "./utils/tauriEnv";
import {
  fileNameFromPath,
  fileStemFromPath,
  joinPath,
  parentDirectory,
  safeFileName,
} from "./utils/pathUtils";
import type { Config, Content, Priority, Reminder } from "./types";
import { applyTheme, watchSystemTheme, type AppThemeMode } from "./utils/theme";
import "./theme/tokens.css";
import "./App.css";

// 模块加载时初始化 dev 日志
initDevLogger();
warnBrowserModeOnce();

function App() {
  const [booted, setBooted] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResultIds, setSearchResultIds] = useState<string[]>([]);
  const [searchIndex, setSearchIndex] = useState(0);
  const setContent = useMindMapStore((s) => s.setContent);
  const setFilePath = useMindMapStore((s) => s.setFilePath);
  const setConfig = useMindMapStore((s) => s.setConfig);
  const setAllReminders = useMindMapStore((s) => s.setAllReminders);
  const mindInstanceRef = useRef<any>(null);
  const menuActionsRef = useRef<Record<string, () => void>>({});

  // Windows 版采用单主窗口文档流：与 Photoshop 一样，文件菜单直接在当前
  // 工作区新建/打开文档。这样也规避 WebView2 动态创建第二窗口时的白屏问题。
  const replaceCurrentDocument = useCallback(async (
    mode: "new" | "open",
    mmapPath?: string | null,
  ): Promise<boolean> => {
    const state = useMindMapStore.getState();
    if (state.dirty && !confirm("当前文档有未保存的修改，是否继续？")) return false;

    if (mode === "open") {
      if (!mmapPath) throw new Error("打开文档时缺少文件路径");
      const content = await invoke<Content>("open_mmap", { path: mmapPath });
      const name = fileStemFromPath(mmapPath, ".mmap") || "未命名";
      state.setContent(content);
      state.setFilePath(mmapPath);
      await invoke("add_recent_file", { path: mmapPath, name });
      await invoke("set_last_opened_file", { path: mmapPath });
      await invoke("update_last_dirs", {
        openDir: parentDirectory(mmapPath),
        exportDir: null,
        importDir: null,
      });
      try {
        await getCurrentWindow().setTitle(`思维导图 - ${fileNameFromPath(mmapPath)}`);
      } catch { /* 浏览器测试环境忽略 */ }
    } else {
      const content = await invoke<Content>("new_mmap", { topic: "中心主题" });
      state.setContent(content);
      state.setFilePath(null);
      try {
        await getCurrentWindow().setTitle("思维导图 - 新建文档");
      } catch { /* 浏览器测试环境忽略 */ }
    }
    return true;
  }, []);

  // 启用自动保存（防抖 2 秒）
  useAutoSave();
  // 启用窗口状态恢复/保存
  useWindowState();
  // 启用 MCP 桥接(推送状态到后端 MCP server)
  useMcpBridge();

  // 启用 LLM operation bridge(订阅 llm-operation 事件)
  useEffect(() => {
    initLlmBridge().catch(console.error);
  }, []);

  // === 节点默认样式生效链路(config.ui → CSS 变量,保存后即时生效) ===
  // font_family/font_size 原本只有配置与 UI,从未应用(半成品链路,本次补全);
  // font_color 为新增。空 font_family = 继承系统字体栈;font_color 空 = 主题默认。
  const uiPrefs = useMindMapStore((s) => s.config?.ui);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--node-font-size", `${uiPrefs?.font_size ?? 14}px`);
    root.style.setProperty("--node-font-family", uiPrefs?.font_family?.trim() || "inherit");
    if (uiPrefs?.font_color?.trim()) {
      root.style.setProperty("--node-color", uiPrefs.font_color.trim());
    } else {
      root.style.removeProperty("--node-color");
    }
  }, [uiPrefs?.font_size, uiPrefs?.font_family, uiPrefs?.font_color]);

  useEffect(() => watchSystemTheme(uiPrefs?.theme), [uiPrefs?.theme]);

  // LLM 持锁时锁定画布(加 llm-active class)
  const llmSession = useMindMapStore((s) => s.llmSession);
  useEffect(() => {
    const inner = document.querySelector(".mind-elixir-inner");
    if (!inner) return;
    if (llmSession?.session) {
      inner.classList.add("llm-active");
    } else {
      inner.classList.remove("llm-active");
    }
  }, [llmSession]);

  // 全局快捷键：Ctrl+Z 撤销 / Ctrl+Shift+Z 重做
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F1") {
        e.preventDefault();
        menuActionsRef.current.help?.();
        return;
      }
      if (!e.ctrlKey) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        const info = getHistoryInfo();
        if (info.canUndo) {
          logUserAction("keyboard.undo", { canUndo: info.undoCount });
          undo();
        }
      } else if (key === "z" && e.shiftKey) {
        e.preventDefault();
        const info = getHistoryInfo();
        if (info.canRedo) {
          logUserAction("keyboard.redo", { canRedo: info.redoCount });
          redo();
        }
      } else if (key === "y" && !e.shiftKey) {
        e.preventDefault();
        const info = getHistoryInfo();
        if (info.canRedo) redo();
      } else if (key === "f") {
        e.preventDefault();
        focusNodeSearch();
      } else if (key === "n") {
        e.preventDefault();
        menuActionsRef.current.new?.();
      } else if (key === "o") {
        e.preventDefault();
        menuActionsRef.current.open?.();
      } else if (key === "s") {
        e.preventDefault();
        menuActionsRef.current.save?.();
      } else if (key === ",") {
        e.preventDefault();
        menuActionsRef.current.prefs?.();
      } else if (key === "\\") {
        e.preventDefault();
        menuActionsRef.current["toggle-sidebar"]?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 主窗口启动时恢复上次文档；没有可恢复文件就创建空白文档。
  useEffect(() => {
    (async () => {
      try {
        // 浏览器模式(无 Tauri 运行时):跳过所有 IPC,让 UI 显式失败(画布空白)
        // 友好提示已在 warnBrowserModeOnce() 给出
        if (!isTauri()) {
          return;
        }
        const cfg = await invoke<Config>("get_config");
        setConfig(cfg);

        logState("window.boot", { label: "main" });

        let restored = false;
        if (cfg.last_opened_file) {
          const exists = await invoke<boolean>("path_exists", { path: cfg.last_opened_file });
          if (exists) {
            try {
              const c = await invoke<Content>("open_mmap", { path: cfg.last_opened_file });
              setContent(c);
              setFilePath(cfg.last_opened_file);
              restored = true;
            } catch (e) {
              console.error("[App] 恢复上次文件失败", e);
            }
          }
        }
        if (!restored) {
          const c = await invoke<Content>("new_mmap", { topic: "中心主题" });
          setContent(c);
          setFilePath(null);
        }
      } catch (e) {
        console.error("[App] 启动失败", e);
      } finally {
        setBooted(true);
      }
    })();
  }, [setContent, setFilePath, setConfig]);


  // === 加载全局 reminders,用于画布渲染沙漏 ===
  useEffect(() => {
    let timer: number | undefined;
    if (!isTauri()) return;
    const load = async () => {
      try {
        const idx = await invoke<{ reminders: Reminder[] }>("get_reminders");
        setAllReminders(idx.reminders || []);
      } catch (e) {
        console.warn("[App] 加载 reminders 失败", e);
      }
    };
    load();
    // 只主窗口启动定时器(mock 环境容错)
    let label = "main";
    try { label = getCurrentWindow().label; } catch {}
    if (label === "main") {
      timer = window.setInterval(load, 60_000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [setAllReminders]);

  // 偏好设置在独立窗口保存后，刷新主窗口配置与主题。
  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | undefined;
    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        un = await listen<string>("prefs-updated", async () => {
          try {
            const cfg = await invoke<Config>("get_config");
            setConfig(cfg);
          } catch { /* 忽略 */ }
        });
      } catch (e) {
        console.warn("[prefs] 配置刷新事件不可用", e);
      }
    })();
    return () => un?.();
  }, []);

  // 托盘“新建”和文件关联二次启动仍由 Rust 送达主窗口，不再创建动态 WebView。
  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | undefined;
    (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      un = await listen<{ mode: "new" | "open"; mmapPath?: string | null }>(
        "document-requested",
        (event) => {
          void replaceCurrentDocument(event.payload.mode, event.payload.mmapPath).catch((error) => {
            console.error("[document] 切换文档失败", error);
            alert("打开文档失败: " + error);
          });
        },
      );
    })().catch((error) => console.warn("[document] 监听文档请求失败", error));
    return () => un?.();
  }, [replaceCurrentDocument]);

  // 在当前工作区新建文档。
  const handleNew = async () => {
    try {
      await replaceCurrentDocument("new");
    } catch (e) {
      console.error("[App] 新建文档失败", e);
      alert("新建文档失败: " + e);
    }
  };

  // 在当前工作区打开原生 .mmap 文档包。
  const handleOpenMmap = async () => {
    const state0 = useMindMapStore.getState();
    const cfg = state0.config;
    // 原项目的 .mmap 是一个 package 目录；Windows 文件选择器需按目录选择。
    const selected = await openDialog({
      defaultPath: cfg?.last_open_dir ?? undefined,
      directory: true,
      multiple: false,
      title: "选择 .mmap 思维导图文件夹",
    });
    if (typeof selected !== "string" || !selected) return;
    try {
      await replaceCurrentDocument("open", selected);
    } catch (e) {
      console.error("[App] 打开失败", e);
      alert("打开失败: " + e);
    }
  };

  const handleSave = async () => {
    const state = useMindMapStore.getState();
    const c = state.content;
    if (!c) return;
    let path = state.filePath;
    try {
      if (!path) {
        const cfg = state.config;
        const defaultName = "新建思维导图.mmap";
        const defaultPath = joinPath(cfg?.default_new_file_dir, defaultName);
        const selected = await saveDialog({
          defaultPath: defaultPath,
          filters: [{ name: "思维导图", extensions: ["mmap"] }],
        });
        if (!selected) return;
        path = selected;
        setFilePath(selected);
      }
      state.setSaveStatus("saving");
      // ★ 关键:invoke 写盘和后续 markSaved 判断必须用同一个引用
      // 否则 saveDialog 期间 store.content 变化会导致"写了旧的、判断用新的"→ 误 markSaved → 数据丢失
      const contentRefAtInvokeStart = useMindMapStore.getState().content;
      if (!contentRefAtInvokeStart) return;
      await invoke("save_mmap", { path, content: contentRefAtInvokeStart });
      // ★ 只在 content 引用未变时才 markSaved
      // 否则 invoke 期间发生的新改动会被"已保存"误覆盖,useAutoSave 永远不会再保存
      const after = useMindMapStore.getState();
      if (after.content === contentRefAtInvokeStart) {
        after.markSaved();
      } else {
        // invoke 期间检测到新改动:只更新 saveStatus,保留 dirty=true
        // useAutoSave 会基于 dirty=true 继续防抖保存新内容
        after.setSaveStatus("saved");
        console.warn("[save] invoke 期间检测到新改动,保留 dirty=true 等待下次自动保存");
      }
      // 添加到最近文件
      const name = fileStemFromPath(path, ".mmap") || "未命名";
      await invoke("add_recent_file", { path, name });
      await invoke("set_last_opened_file", { path });
    } catch (e) {
      console.error("[App] 保存失败", e);
      state.setSaveStatus("error");
      alert("保存失败: " + e);
    }
  };

  const handleSetPriority = (p: Priority) => {
    const state = useMindMapStore.getState();
    if (!state.content) {
      alert("请先新建或打开一个文档");
      return;
    }
    if (!state.selectedNodeId) {
      alert("请先选中一个节点");
      return;
    }
    // 再次点击相同优先级 → 清除
    const current = findNodePriority(state.content.root, state.selectedNodeId);
    const next: Priority | null = current === p ? null : p;
    state.setPriorityForSelected(next);
  };

  // === 搜索 ===
  const handleSearchChange = (q: string) => {
    setSearchQuery(q);
    if (!q.trim()) {
      setSearchResultIds([]);
      setSearchIndex(0);
      return;
    }
    const lower = q.toLowerCase();
    const results: string[] = [];
    const walk = (node: any) => {
      if (node.topic?.toLowerCase().includes(lower)) {
        results.push(node.id);
      }
      for (const c of node.children || []) walk(c);
    };
    const content = useMindMapStore.getState().content;
    if (content) walk(content.root);
    setSearchResultIds(results);
    setSearchIndex(0);
    // 跳到第一个匹配
    if (results.length > 0) {
      const mind = useMindMapStore.getState().mindInstance;
      if (mind?.findEle) {
        try {
          const tpc = mind.findEle(results[0]);
          if (tpc) {
            mind.selectNode(tpc);
            if (mind.scrollIntoView) mind.scrollIntoView(tpc);
          }
        } catch {}
      }
    }
  };

  const handleSearchNext = () => {
    if (searchResultIds.length === 0) return;
    const next = (searchIndex + 1) % searchResultIds.length;
    setSearchIndex(next);
    const mind = useMindMapStore.getState().mindInstance;
    if (mind?.findEle) {
      try {
        const tpc = mind.findEle(searchResultIds[next]);
        if (tpc) {
          mind.selectNode(tpc);
          if (mind.scrollIntoView) mind.scrollIntoView(tpc);
        }
      } catch {}
    }
  };

  // === SVG 导出 ===
  const handleExportSvg = async () => {
    try {
      const mind = mindInstanceRef.current;
      const state = useMindMapStore.getState();
      if (!mind?.exportSvg || !state.content) {
        alert("无法导出 SVG");
        return;
      }
      const blob = mind.exportSvg();
      const arrayBuffer = await blob.arrayBuffer();
      const bytes = Array.from(new Uint8Array(arrayBuffer));
      const filePath = await saveDialog({
        defaultPath: `${state.content.root.topic || "思维导图"}.svg`,
        filters: [{ name: "SVG", extensions: ["svg"] }],
      });
      if (!filePath) return;
      await invoke("save_bytes", { path: filePath, data: bytes });
      const dir = parentDirectory(filePath);
      await invoke("update_last_dirs", { openDir: null, exportDir: dir, importDir: null });
    } catch (e) {
      console.error("[App] SVG 导出失败", e);
      alert("SVG 导出失败: " + e);
    }
  };

  const handleExportPng = async () => {
    try {
      const result = await exportPng(mindInstanceRef.current);
      if (result) {
        console.log("[App] PNG 已导出:", result);
      }
    } catch (e) {
      console.error("[App] PNG 导出失败", e);
      alert("PNG 导出失败: " + e);
    }
  };

  const handleExportMarkdown = async () => {
    const state = useMindMapStore.getState();
    if (!state.content) return;
    try {
      const md = await invoke<string>("export_markdown", { content: state.content });
      const defaultName = `${safeFileName(state.content.root.topic)}.md`;
      const defaultPath = joinPath(state.config?.last_export_dir, defaultName);
      const filePath = await saveDialog({
        defaultPath,
        filters: [{ name: "Markdown", extensions: ["md"] }],
      });
      if (!filePath) return;
      const bytes = new TextEncoder().encode(md);
      await invoke("save_bytes", {
        path: filePath,
        data: Array.from(bytes),
      });
      const dir = parentDirectory(filePath);
      if (dir) {
        await invoke("update_last_dirs", {
          openDir: null,
          exportDir: dir,
          importDir: null,
        });
      }
    } catch (e) {
      console.error("[App] Markdown 导出失败", e);
      alert("Markdown 导出失败: " + e);
    }
  };

  const handleImportMarkdown = async () => {
    const state = useMindMapStore.getState();
    if (state.dirty && !confirm("当前文档有未保存的修改，是否继续打开其他文件？")) return;
    try {
      const selected = await openDialog({
        defaultPath: state.config?.last_import_dir ?? undefined,
        filters: [{ name: "Markdown", extensions: ["md"] }],
        multiple: false,
      });
      if (typeof selected !== "string" || !selected) return;
      const c = await invoke<Content>("import_markdown_file", { path: selected });
      setContent(c);
      setFilePath(null);
      useMindMapStore.getState().markDirty();
      const dir = parentDirectory(selected);
      if (dir) {
        await invoke("update_last_dirs", {
          openDir: null,
          exportDir: null,
          importDir: dir,
        });
      }
    } catch (e) {
      console.error("[App] Markdown 导入失败", e);
      alert("Markdown 导入失败: " + e);
    }
  };

  // Phase 11.2 OPML
  const handleExportOpml = async () => {
    const state = useMindMapStore.getState();
    if (!state.content) return;
    try {
      const opml = await invoke<string>("export_opml", { content: state.content });
      const defaultName = `${safeFileName(state.content.root.topic)}.opml`;
      const defaultPath = joinPath(state.config?.last_export_dir, defaultName);
      const filePath = await saveDialog({
        defaultPath,
        filters: [{ name: "OPML", extensions: ["opml"] }],
      });
      if (!filePath) return;
      const bytes = new TextEncoder().encode(opml);
      await invoke("save_bytes", {
        path: filePath,
        data: Array.from(bytes),
      });
      const dir = parentDirectory(filePath);
      if (dir) {
        await invoke("update_last_dirs", {
          openDir: null,
          exportDir: dir,
          importDir: null,
        });
      }
    } catch (e) {
      console.error("[App] OPML 导出失败", e);
      alert("OPML 导出失败: " + e);
    }
  };

  const handleImportOpml = async () => {
    const state = useMindMapStore.getState();
    if (state.dirty && !confirm("当前文档有未保存的修改，是否继续打开其他文件？")) return;
    try {
      const selected = await openDialog({
        defaultPath: state.config?.last_import_dir ?? undefined,
        filters: [{ name: "OPML", extensions: ["opml"] }],
        multiple: false,
      });
      if (typeof selected !== "string" || !selected) return;
      const c = await invoke<Content>("import_opml_file", { path: selected });
      setContent(c);
      setFilePath(null);
      useMindMapStore.getState().markDirty();
      const dir = parentDirectory(selected);
      if (dir) {
        await invoke("update_last_dirs", {
          openDir: null,
          exportDir: null,
          importDir: dir,
        });
      }
    } catch (e) {
      console.error("[App] OPML 导入失败", e);
      alert("OPML 导入失败: " + e);
    }
  };

  const handleExportXmind = async () => {
    const state = useMindMapStore.getState();
    if (!state.content) return;
    try {
      const defaultName = `${safeFileName(state.content.root.topic)}.xmind`;
      const filePath = await saveDialog({
        defaultPath: joinPath(state.config?.last_export_dir, defaultName),
        filters: [{ name: "XMind", extensions: ["xmind"] }],
      });
      if (!filePath) return;

      // XMind processing is intentionally lazy-loaded; ZIP/XML code is not part of startup.
      const { exportXMind } = await import("./utils/xmind");
      const bytes = await exportXMind(state.content);
      await invoke("save_bytes", { path: filePath, data: Array.from(bytes) });
      const dir = parentDirectory(filePath);
      if (dir) {
        await invoke("update_last_dirs", {
          openDir: null,
          exportDir: dir,
          importDir: null,
        });
      }
    } catch (e) {
      console.error("[App] XMind 导出失败", e);
      alert("XMind 导出失败: " + e);
    }
  };

  const handleImportXmind = async () => {
    const state = useMindMapStore.getState();
    if (state.dirty && !confirm("当前文档有未保存的修改，是否继续打开其他文件？")) return;
    try {
      const selected = await openDialog({
        defaultPath: state.config?.last_import_dir ?? undefined,
        filters: [{ name: "XMind", extensions: ["xmind"] }],
        multiple: false,
      });
      if (typeof selected !== "string" || !selected) return;

      const raw = await invoke<number[]>("read_bytes", { path: selected });
      const { importXMind } = await import("./utils/xmind");
      const result = await importXMind(Uint8Array.from(raw));
      setContent(result.content);
      setFilePath(null);
      useMindMapStore.getState().markDirty();

      const dir = parentDirectory(selected);
      if (dir) {
        await invoke("update_last_dirs", {
          openDir: null,
          exportDir: null,
          importDir: dir,
        });
      }
      if (result.sheetCount > 1) {
        alert(
          `该 XMind 文件包含 ${result.sheetCount} 个画布，已导入第一个画布“${result.importedSheetTitle}”。`,
        );
      }
    } catch (e) {
      console.error("[App] XMind 导入失败", e);
      alert("XMind 导入失败: " + e);
    }
  };

  const handleImportFreemind = async () => {
    const state = useMindMapStore.getState();
    if (state.dirty && !confirm("当前文档有未保存的修改，是否继续打开其他文件？")) return;
    try {
      const selected = await openDialog({
        defaultPath: state.config?.last_import_dir ?? undefined,
        filters: [{ name: "FreeMind", extensions: ["mm"] }],
        multiple: false,
      });
      if (typeof selected !== "string" || !selected) return;

      const c = await invoke<Content>("import_freemind_file", { path: selected });
      setContent(c);
      setFilePath(null);
      useMindMapStore.getState().markDirty();
      const dir = parentDirectory(selected);
      if (dir) {
        await invoke("update_last_dirs", {
          openDir: null,
          exportDir: null,
          importDir: dir,
        });
      }
    } catch (e) {
      console.error("[App] FreeMind 打开失败", e);
      alert("FreeMind 文件打开失败: " + e);
    }
  };

  const handleOpenRecent = (path: string) => {
    void replaceCurrentDocument("open", path).catch((error) => {
      console.error("[menu] 打开最近文件失败", error);
      alert("打开失败: " + error);
    });
  };

  const handleThemeChange = (theme: AppThemeMode) => {
    applyTheme(theme);
    const current = useMindMapStore.getState().config;
    if (!current) return;
    const next = structuredClone(current);
    next.ui.theme = theme;
    setConfig(next);
    void invoke("save_config_command", { cfg: next }).catch((error) => {
      console.error("[theme] 保存主题失败", error);
    });
  };

  const menuActions: Record<string, () => void> = {
    new: handleNew,
    open: handleOpenMmap,
    save: handleSave,
    "export-png": handleExportPng,
    "export-svg": handleExportSvg,
    "export-markdown": handleExportMarkdown,
    "export-opml": handleExportOpml,
    "export-xmind": handleExportXmind,
    "import-markdown": handleImportMarkdown,
    "import-opml": handleImportOpml,
    "import-xmind": handleImportXmind,
    "import-freemind": handleImportFreemind,
    "prio-p0": () => handleSetPriority("P0"),
    "prio-p1": () => handleSetPriority("P1"),
    "prio-p2": () => handleSetPriority("P2"),
    "prio-p3": () => handleSetPriority("P3"),
    about: () => setAboutOpen(true),
    help: () => setHelpOpen(true),
    prefs: () => { invoke("open_preference_window").catch((e) => console.error("[menu] 打开偏好设置失败", e)); },
    quit: () => { invoke("quit_app").catch((e) => console.error("[menu] 退出失败", e)); },
    "theme-system": () => handleThemeChange("system"),
    "theme-dark": () => handleThemeChange("dark"),
    "theme-light": () => handleThemeChange("light"),
    undo: () => undo(),
    redo: () => redo(),
    "find-node": focusNodeSearch,
    "toggle-sidebar": () => useMindMapStore.getState().toggleSidebar(),
    "edit-text": () => {
      const mind = useMindMapStore.getState().mindInstance;
      const s = getSelectedNode(mind);
      if (mind && s) { mind.selectNode?.(s); mind.beginEdit(s); }
    },
    "delete-node": () => {
      const mind = useMindMapStore.getState().mindInstance;
      const s = getSelectedNode(mind);
      if (mind && s && s.tagName !== "ME-ROOT") mind.removeNodes(mind.currentNodes || [s]);
    },
    "add-child": () => {
      const mind = useMindMapStore.getState().mindInstance;
      const s = getSelectedNode(mind);
      if (mind && s) { mind.addChild(s); settleCanvasFocus(); }
    },
    "add-sibling": () => {
      const mind = useMindMapStore.getState().mindInstance;
      const s = getSelectedNode(mind);
      if (mind && s && s.tagName !== "ME-ROOT") { mind.insertSibling("after", s); settleCanvasFocus(); }
    },
    "auto-layout": () => {
      const mind = useMindMapStore.getState().mindInstance;
      if (mind?.layout) { mind.layout(); if (mind.toCenter) mind.toCenter(); }
    },
  };
  menuActionsRef.current = menuActions;

  if (!booted) {
    return <div className="app-root platform-windows"><CompactTitleBar title="思维导图" /><div className="app-booting">加载中...</div></div>;
  }

  return (
    <div className="app-root platform-windows">
      <AppMenuBar
        theme={uiPrefs?.theme ?? "system"}
        onCommand={(command) => menuActions[command]?.()}
        onOpenRecent={handleOpenRecent}
      />
      {/* Windows 实色画布只保留轻量点阵，不使用透明或模糊层。 */}
      <div className="stage-fx" aria-hidden="true">
        <div className="dot-grid"></div>
      </div>
      <div className="app-main">
        <MindMapCanvas
          onCreateInstance={(mind) => {
            mindInstanceRef.current = mind;
          }}
        />
        <Sidebar
          search={{
            query: searchQuery,
            onChange: handleSearchChange,
            onNext: handleSearchNext,
            resultCount: searchResultIds.length,
            currentIndex: searchIndex,
          }}
        />
      </div>
      <StatusBar />
      <AboutModal open={aboutOpen} onClose={() => setAboutOpen(false)} />
      <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />
      <ReminderToast />
      <LlmSessionBanner />
      <LlmOperationHistory />
    </div>
  );
}

/** 聚焦节点搜索；Windows 折叠侧栏时先展开，再等 React 渲染输入框。 */
function focusNodeSearch() {
  if (useMindMapStore.getState().sidebarCollapsed) {
    useMindMapStore.getState().toggleSidebar();
  }
  window.setTimeout(() => document.getElementById("search-input")?.focus(), 0);
}

/** 菜单动作 helper:当前选中节点(currentNodes 优先,fallback DOM selected) */
function getSelectedNode(mind: any): any | null {
  const cn = mind?.currentNodes;
  if (Array.isArray(cn) && cn.length > 0) return cn[0];
  return document.querySelector("me-tpc.selected") as any;
}

/** 添加节点后:关闭编辑框并把焦点还给画布(与快捷键路径行为一致) */
function settleCanvasFocus() {
  setTimeout(() => {
    const ib = document.querySelector("#input-box") as HTMLElement | null;
    if (ib) ib.blur();
    const mc = document.querySelector(".map-container") as HTMLElement | null;
    if (mc) mc.focus();
  }, 50);
}

/** 查找指定 id 节点的优先级 */
function findNodePriority(
  root: { id: string; priority?: Priority; children?: any[] },
  id: string,
): Priority | undefined {
  if (root.id === id) return root.priority;
  const children = root.children ?? [];
  for (const c of children) {
    const p = findNodePriority(c, id);
    if (p !== undefined || c.id === id) return p;
  }
  return undefined;
}

export default App;
