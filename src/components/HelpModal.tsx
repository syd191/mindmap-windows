import { useEffect } from "react";
import { createPortal } from "react-dom";
import { FileInput, Keyboard, X } from "lucide-react";
import "./AboutModal.css";

interface Props {
  open: boolean;
  onClose: () => void;
}

const shortcuts = [
  ["新建文档", "Ctrl+N"], ["打开文档", "Ctrl+O"], ["保存", "Ctrl+S"], ["查找节点", "Ctrl+F"],
  ["添加子节点", "Tab"], ["添加兄弟节点", "Enter"], ["编辑节点", "F2"], ["删除节点", "Delete"],
];

export default function HelpModal({ open, onClose }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="dialog-mask" role="presentation" onMouseDown={onClose}>
      <section className="help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title" onMouseDown={(event) => event.stopPropagation()}>
        <header className="dialog-titlebar">
          <div><span className="dialog-kicker">使用指南</span><h2 id="help-title">帮助与快捷键</h2></div>
          <button type="button" aria-label="关闭" onClick={onClose}><X size={17} /></button>
        </header>
        <div className="help-content">
          <section className="help-section">
            <div className="help-section-title"><Keyboard size={17} /><h3>常用快捷键</h3></div>
            <div className="shortcut-grid">
              {shortcuts.map(([label, key]) => <div className="shortcut-row" key={label}><span>{label}</span><kbd>{key}</kbd></div>)}
            </div>
          </section>
          <section className="help-section">
            <div className="help-section-title"><FileInput size={17} /><h3>文件兼容</h3></div>
            <p>“文件 → 打开”可读取 MindMap、XMind、Markdown、OPML 和 FreeMind；“文件 → 导出为”可生成 XMind、PNG、SVG、Markdown 与 OPML。</p>
            <p className="help-note">XMind 多画布文件当前导入第一个画布；关系线、边界、摘要和备注等专有元素暂不转换。</p>
          </section>
        </div>
        <footer className="dialog-footer"><span className="dialog-footer-note">所有文件操作均在本机完成</span><button className="dialog-primary-button" type="button" onClick={onClose}>知道了</button></footer>
      </section>
    </div>,
    document.body,
  );
}
