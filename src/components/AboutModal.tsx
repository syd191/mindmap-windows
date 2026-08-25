import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink, FileInput, HardDrive, X } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import "./AboutModal.css";

interface Props {
  open: boolean;
  onClose: () => void;
}

const PROJECT_URL = "https://github.com/syd191/mindmap-windows";

function ProductMark() {
  return (
    <span className="about-product-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="18" cy="5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="19" r="2.5" />
        <path d="m8.2 10.8 7.6-4.5M8.2 13.2l7.6 4.5" />
      </svg>
    </span>
  );
}

export default function AboutModal({ open, onClose }: Props) {
  const [version, setVersion] = useState("…");

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void import("@tauri-apps/api/app")
      .then(({ getVersion }) => getVersion())
      .then((value) => { if (alive) setVersion(value); })
      .catch(() => { if (alive) setVersion("dev"); });
    return () => { alive = false; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="dialog-mask" role="presentation" onMouseDown={onClose}>
      <section className="about-modal" role="dialog" aria-modal="true" aria-labelledby="about-title" onMouseDown={(event) => event.stopPropagation()}>
        <header className="dialog-titlebar">
          <div>
            <span className="dialog-kicker">WINDOWS 桌面版</span>
            <h2 id="about-title">关于 思维导图</h2>
          </div>
          <button type="button" aria-label="关闭" onClick={onClose}><X size={17} /></button>
        </header>

        <div className="about-content">
          <div className="about-product">
            <ProductMark />
            <div><h3>思维导图</h3><p>版本 {version}</p></div>
          </div>
          <p className="about-description">一款本地优先、专为 Windows 整理思路与项目结构的桌面思维导图工具。</p>
          <div className="about-feature-grid">
            <div className="about-feature"><HardDrive size={18} /><div><strong>本地优先</strong><span>文档与附件保存在本机</span></div></div>
            <div className="about-feature"><FileInput size={18} /><div><strong>XMind 兼容</strong><span>支持 .xmind 导入和导出</span></div></div>
          </div>
        </div>

        <footer className="dialog-footer">
          <button className="dialog-link-button" type="button" onClick={() => void openUrl(PROJECT_URL)}>项目主页 <ExternalLink size={14} /></button>
          <button className="dialog-primary-button" type="button" onClick={onClose}>完成</button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
