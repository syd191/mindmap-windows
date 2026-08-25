use std::path::{Path, PathBuf};

use crate::config::{
    self, app_data_dir, config_path, ensure_app_data_dir, load_config, load_recent_files,
    save_config, save_recent_files,
};
use crate::error::{AppError, Result};
use crate::mmap::MmapFile;
use crate::models::{
    AttachedFile, Config, Content, FileType, RecentFiles, Reminder, ReminderIndex,
};

// ===== 配置相关 =====

#[tauri::command]
pub fn get_config() -> Result<Config> {
    let cfg = load_config()?;
    Ok(cfg)
}

#[tauri::command]
pub fn save_config_command(cfg: Config) -> Result<()> {
    save_config(&cfg)
}

#[tauri::command]
pub fn get_app_data_dir() -> Result<String> {
    Ok(app_data_dir()?.to_string_lossy().into_owned())
}

// ===== 最近文件 =====

#[tauri::command]
pub fn get_recent_files() -> Result<RecentFiles> {
    load_recent_files()
}

#[tauri::command]
pub fn add_recent_file(path: String, name: String) -> Result<RecentFiles> {
    let mut rf = load_recent_files()?;
    let cfg = load_config()?;
    rf.touch(path, name, cfg.recent_files_max);
    save_recent_files(&rf)?;
    Ok(rf)
}

#[tauri::command]
pub fn toggle_pin_recent(path: String) -> Result<RecentFiles> {
    let mut rf = load_recent_files()?;
    rf.toggle_pin(&path);
    save_recent_files(&rf)?;
    Ok(rf)
}

#[tauri::command]
pub fn remove_recent_file(path: String) -> Result<RecentFiles> {
    let mut rf = load_recent_files()?;
    rf.remove(&path);
    save_recent_files(&rf)?;
    Ok(rf)
}

// ===== .mmap 文件操作(Package 目录机制) =====

/// 读取 .mmap 目录,返回 content
#[tauri::command]
pub fn open_mmap(path: String) -> Result<Content> {
    let p = PathBuf::from(&path);
    let mmap = MmapFile::open_at(&p)?;
    Ok(mmap.content)
}

/// 创建新文档(不写盘,仅返回默认 Content;首次 save_mmap 时创建目录)
#[tauri::command]
pub fn new_mmap(topic: Option<String>) -> Result<Content> {
    let topic = topic.unwrap_or_else(|| "中心主题".to_string());
    Ok(Content::new(topic))
}

/// 保存到 .mmap 目录(原子写 content.json + 单份备份)
#[tauri::command]
pub fn save_mmap(path: String, content: Content) -> Result<()> {
    let p = PathBuf::from(&path);
    // 已存在 → 打开(保留 meta);不存在 → 创建
    let mut mmap = if p.exists() && p.is_dir() {
        let mut existing = MmapFile::open_at(&p)?;
        existing.content = content;
        existing
    } else {
        // 用 root.topic 创建(后续 save 内部建目录)
        MmapFile {
            meta: crate::models::Meta::new(),
            content,
            root: p.clone(),
        }
    };
    mmap.save()
}

/// 把 last_opened_file 更新到 config（启动时恢复用）
#[tauri::command]
pub fn set_last_opened_file(path: Option<String>) -> Result<Config> {
    let mut cfg = load_config()?;
    cfg.last_opened_file = path;
    save_config(&cfg)?;
    Ok(cfg)
}

// ===== 附加文件操作(Package 目录机制) =====

/// 把用户选择的文件复制到 mindmap 的 assets/ 目录,绑定到指定节点。
/// 返回更新后的 AttachedFile(前端用于更新 store.content)。
#[tauri::command]
pub fn attach_file_to_node(
    mmap_path: String,
    node_id: String,
    src_path: String,
) -> Result<AttachedFile> {
    let src = PathBuf::from(&src_path);
    if !src.exists() {
        return Err(AppError::FileNotFound(src_path));
    }
    let bytes = std::fs::read(&src)?;
    let original_name = src
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    // 扩展名(小写无点)
    let ext = src
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if ext.is_empty() {
        return Err(AppError::InvalidFormat("文件无扩展名".to_string()));
    }
    let file_type = FileType::from_extension(&ext);
    let uuid = uuid::Uuid::new_v4().to_string();

    // 复制到 mmap 目录的 assets/{uuid}.{ext}
    let mmap_root = PathBuf::from(&mmap_path);
    let mmap = MmapFile::open_at(&mmap_root)?;
    mmap.add_asset(&uuid, &ext, &bytes)?;

    // 生成缩略图(只对需要缩略图的类型)
    if file_type.needs_thumbnail() {
        if let Some(thumb_bytes) = generate_thumbnail(&mmap, &uuid, &ext, &file_type, &bytes) {
            let _ = mmap.write_thumbnail(&uuid, &thumb_bytes);
        }
    }

    // 修改 content:把 attached_file 写入指定节点,topic 替换为文件名(无扩展名)
    let mut content = mmap.content.clone();
    let stem = original_name.trim_end_matches(&format!(".{}", ext));
    attach_to_node_in_place(
        &mut content.root,
        &node_id,
        AttachedFile {
            uuid: uuid.clone(),
            original_name: original_name.clone(),
            ext: ext.clone(),
            file_type: file_type.clone(),
            size_bytes: bytes.len() as u64,
            attached_at: chrono::Utc::now().to_rfc3339(),
        },
        stem,
    );

    // 保存(用 MmapFile::save,需要重新打开为 mut)
    let mut mmap_w = MmapFile::open_at(&mmap_root)?;
    mmap_w.content = content;
    mmap_w.save()?;

    // 返回新建的 AttachedFile
    Ok(AttachedFile {
        uuid,
        original_name,
        ext,
        file_type,
        size_bytes: bytes.len() as u64,
        attached_at: chrono::Utc::now().to_rfc3339(),
    })
}

/// 替换节点的附件(删旧 + 加新),返回新 AttachedFile
#[tauri::command]
pub fn replace_attached_file(
    mmap_path: String,
    node_id: String,
    new_src: String,
) -> Result<AttachedFile> {
    // 先移除旧的(如果在节点上存在)
    let mmap_root = PathBuf::from(&mmap_path);
    let mmap_r = MmapFile::open_at(&mmap_root)?;
    if let Some(old) = find_attached_file(&mmap_r.content.root, &node_id) {
        let _ = mmap_r.remove_asset(&old.uuid, &old.ext);
    }
    // 走 attach 流程
    attach_file_to_node(mmap_path, node_id, new_src)
}

/// 移除节点附件(删 assets + thumbnails 文件 + 清 Node.attached_file)
#[tauri::command]
pub fn remove_attached_file(mmap_path: String, node_id: String) -> Result<()> {
    let mmap_root = PathBuf::from(&mmap_path);
    let mmap_r = MmapFile::open_at(&mmap_root)?;
    if let Some(old) = find_attached_file(&mmap_r.content.root, &node_id) {
        let _ = mmap_r.remove_asset(&old.uuid, &old.ext);
    }
    let mut content = mmap_r.content.clone();
    remove_attached_in_place(&mut content.root, &node_id);

    let mut mmap_w = MmapFile::open_at(&mmap_root)?;
    mmap_w.content = content;
    mmap_w.save()?;
    Ok(())
}

/// 使用 Windows 默认应用打开附件。
#[tauri::command]
pub fn open_attached_file(app: tauri::AppHandle, mmap_path: String, node_id: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let mmap_root = PathBuf::from(&mmap_path);
    let mmap = MmapFile::open_at(&mmap_root)?;
    let attached = find_attached_file(&mmap.content.root, &node_id)
        .ok_or_else(|| AppError::Other("节点未附加文件".to_string()))?;
    let asset_path = mmap.get_asset_path(&attached.uuid, &attached.ext);
    if !asset_path.exists() {
        return Err(AppError::FileNotFound(asset_path.display().to_string()));
    }
    app.opener()
        .open_path(asset_path.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::Other(format!("打开失败: {}", e)))?;
    Ok(())
}

/// 在系统文件管理器中显示附件。
#[tauri::command]
pub fn reveal_attached_file(
    app: tauri::AppHandle,
    mmap_path: String,
    node_id: String,
) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    let mmap_root = PathBuf::from(&mmap_path);
    let mmap = MmapFile::open_at(&mmap_root)?;
    let attached = find_attached_file(&mmap.content.root, &node_id)
        .ok_or_else(|| AppError::Other("节点未附加文件".to_string()))?;
    let asset_path = mmap.get_asset_path(&attached.uuid, &attached.ext);
    app.opener()
        .reveal_item_in_dir(&asset_path)
        .map_err(|e| AppError::Other(format!("在文件管理器中显示失败: {}", e)))?;
    Ok(())
}

/// 读附件缩略图字节(前端用作 img src)。无缩略图返回 null。
#[tauri::command]
pub fn read_thumbnail(mmap_path: String, uuid: String) -> Result<Option<Vec<u8>>> {
    let mmap_root = PathBuf::from(&mmap_path);
    let mmap = MmapFile::open_at(&mmap_root)?;
    let thumb_path = mmap.get_thumbnail_path(&uuid);
    if !thumb_path.exists() {
        return Ok(None);
    }
    let bytes = std::fs::read(&thumb_path)?;
    Ok(Some(bytes))
}

// === 内部 helpers ===

fn attach_to_node_in_place(
    root: &mut crate::models::Node,
    node_id: &str,
    file: AttachedFile,
    new_topic: &str,
) {
    if root.id == node_id {
        root.attached_file = Some(file);
        root.topic = new_topic.to_string();
        return;
    }
    for child in root.children.iter_mut() {
        attach_to_node_in_place(child, node_id, file.clone(), new_topic);
    }
}

fn remove_attached_in_place(root: &mut crate::models::Node, node_id: &str) {
    if root.id == node_id {
        root.attached_file = None;
        return;
    }
    for child in root.children.iter_mut() {
        remove_attached_in_place(child, node_id);
    }
}

fn find_attached_file<'a>(
    root: &'a crate::models::Node,
    node_id: &str,
) -> Option<&'a AttachedFile> {
    if root.id == node_id {
        return root.attached_file.as_ref();
    }
    for child in root.children.iter() {
        if let Some(f) = find_attached_file(child, node_id) {
            return Some(f);
        }
    }
    None
}

/// 生成缩略图：Windows 直接使用图片原文件；文档类附件由前端显示类型图标。
fn generate_thumbnail(
    _mmap: &MmapFile,
    _uuid: &str,
    _ext: &str,
    file_type: &FileType,
    original_bytes: &[u8],
) -> Option<Vec<u8>> {
    match file_type {
        FileType::Image => {
            // 图片直接用原文件作为缩略图(前端会自适应显示尺寸)
            Some(original_bytes.to_vec())
        }
        FileType::Pdf | FileType::Slide | FileType::Doc | FileType::Sheet => None,
        _ => None,
    }
}

/// 把 last_open_dir / last_export_dir / last_import_dir 更新到 config
#[tauri::command]
pub fn update_last_dirs(
    open_dir: Option<String>,
    export_dir: Option<String>,
    import_dir: Option<String>,
) -> Result<Config> {
    let mut cfg = load_config()?;
    if let Some(d) = open_dir {
        cfg.last_open_dir = Some(d);
    }
    if let Some(d) = export_dir {
        cfg.last_export_dir = Some(d);
    }
    if let Some(d) = import_dir {
        cfg.last_import_dir = Some(d);
    }
    save_config(&cfg)?;
    Ok(cfg)
}

/// 初始化应用数据目录（首次启动调用）
#[tauri::command]
pub fn init_app_data() -> Result<()> {
    ensure_app_data_dir()?;
    // 如果 config.json 不存在，写入默认值
    let cfg_path = config_path()?;
    if !cfg_path.exists() {
        let cfg = Config::default();
        save_config(&cfg)?;
    }
    // reminders.json 也建空（Phase 3 才填充）
    let rem_path = config::reminders_path()?;
    if !rem_path.exists() {
        let empty = serde_json::json!({"version":"1.0.0","reminders":[]});
        let bytes = serde_json::to_vec_pretty(&empty)?;
        let _ = std::fs::write(&rem_path, bytes);
    }
    Ok(())
}

/// 文件是否存在（用于检查 last_opened_file 还在不在）
#[tauri::command]
pub fn path_exists(path: String) -> bool {
    Path::new(&path).exists()
}

// ===== 测试用 =====
#[tauri::command]
pub fn ping() -> String {
    "pong".to_string()
}

/// 诊断用:前端通过 invoke 把信息打到 Rust stdout(便于调试 event 链路)
#[tauri::command]
pub fn __echo(msg: String) -> String {
    println!("[echo] {}", msg);
    msg
}

// ===== MCP 状态推送(Phase 1 只读 MVP)=====

/// 前端推送状态到后端 MCP 镜像
/// 由 store.subscribe 触发,每次 store 变化时调用
#[tauri::command]
pub fn mcp_update_state(
    mirror: tauri::State<'_, std::sync::Arc<crate::mcp::McpStateMirror>>,
    content: Option<crate::models::Content>,
    file_path: Option<String>,
    reminders: Vec<crate::models::Reminder>,
    edit_state: crate::mcp::EditState,
) -> Result<()> {
    mirror.update(content, file_path, reminders, edit_state);
    Ok(())
}

// ===== MCP Phase 2 写操作 =====

/// 用户强制接管:中断 LLM session,释放锁
#[tauri::command]
pub fn llm_force_release(
    editor: tauri::State<'_, crate::mcp::EditorMode>,
    registry: tauri::State<'_, crate::mcp::SessionRegistry>,
    app: tauri::AppHandle,
) -> Result<Option<String>> {
    use tauri::Emitter;
    let released = editor.force_release();
    if let Some(ref sid) = released {
        let info = registry.remove(sid);
        let _ = app.emit(
            "llm-session-changed",
            crate::mcp::SessionChange {
                session: info,
                reason: "forced".to_string(),
            },
        );
    }
    Ok(released)
}

/// 通用字节写入（用于 PNG 导出等场景）
#[tauri::command]
pub fn save_bytes(path: String, data: Vec<u8>) -> Result<()> {
    let p = PathBuf::from(&path);
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&p, &data)?;
    Ok(())
}

/// 读取任意文件字节（XMind ZIP 导入等二进制格式使用）。
#[tauri::command]
pub fn read_bytes(path: String) -> Result<Vec<u8>> {
    let p = PathBuf::from(&path);
    if !p.exists() || !p.is_file() {
        return Err(AppError::FileNotFound(path));
    }
    Ok(std::fs::read(p)?)
}

// ===== Markdown 导入导出 =====

#[tauri::command]
pub fn export_markdown(content: Content) -> Result<String> {
    Ok(crate::markdown::export_markdown(&content))
}

#[tauri::command]
pub fn import_markdown_file(path: String) -> Result<Content> {
    let s = std::fs::read_to_string(&path)?;
    crate::markdown::import_markdown(&s)
}

#[tauri::command]
pub fn import_markdown_string(md: String) -> Result<Content> {
    crate::markdown::import_markdown(&md)
}

// ===== OPML 导入导出 =====

#[tauri::command]
pub fn export_opml(content: Content) -> Result<String> {
    Ok(crate::opml::export_opml(&content))
}

#[tauri::command]
pub fn import_opml_file(path: String) -> Result<Content> {
    let s = std::fs::read_to_string(&path)?;
    crate::opml::import_opml(&s)
}

#[tauri::command]
pub fn import_opml_string(opml: String) -> Result<Content> {
    crate::opml::import_opml(&opml)
}

// ===== Reminder CRUD (Phase 11.5) =====

#[tauri::command]
pub fn get_reminders(state: tauri::State<'_, crate::state::AppState>) -> Result<ReminderIndex> {
    state.read_reminders(|idx| idx.clone())
}

#[tauri::command]
pub fn upsert_reminder(
    reminder: Reminder,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<ReminderIndex> {
    state.modify_reminders(|idx| {
        idx.add_or_replace(reminder);
        Ok(())
    })?;
    // 返回最新副本
    state.read_reminders(|idx| idx.clone())
}

#[tauri::command]
pub fn delete_reminder(
    id: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<ReminderIndex> {
    state.modify_reminders(|idx| {
        idx.remove(&id);
        Ok(())
    })?;
    state.read_reminders(|idx| idx.clone())
}

#[tauri::command]
pub fn get_reminders_for_node(
    node_id: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Vec<Reminder>> {
    Ok(state.read_reminders(|idx| {
        idx.reminders
            .iter()
            .filter(|r| r.node_id == node_id)
            .cloned()
            .collect()
    })?)
}

// ===== 开发模式日志（Phase 12）=====

#[tauri::command]
pub fn log_event(entry: crate::dev_logger::LogEntry) -> Result<()> {
    // 静默失败：日志写不进去不能影响主流程
    match crate::dev_logger::write(&entry) {
        Ok(()) => Ok(()),
        Err(e) => {
            eprintln!("[log_event] write failed: {}", e);
            Ok(())
        }
    }
}

#[tauri::command]
pub fn is_dev_logger_ready() -> bool {
    true
}

// ===== FreeMind .mm 导入 =====
#[tauri::command]
pub fn import_freemind_file(path: String) -> Result<crate::models::Content> {
    let s = std::fs::read_to_string(&path)?;
    crate::freemind::import_freemind(&s)
}

// ===== Windows 单主窗口文档命令 =====

/// 将新建/打开请求送达主窗口。保留原命令名以兼容托盘、文件关联和旧前端，
/// 但不再动态创建 WebView 窗口（部分 WebView2 版本会因此产生白屏窗口）。
#[tauri::command]
pub fn create_new_window(
    app: tauri::AppHandle,
    mode: String,
    mmap_path: Option<String>,
) -> Result<String> {
    use tauri::{Emitter, Manager};
    if mode == "open" && mmap_path.is_none() {
        return Err(AppError::Other("open 模式需要 mmap_path".into()));
    }
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| AppError::Other("主窗口未初始化".into()))?;
    let _ = main.show();
    let _ = main.set_focus();
    main.emit(
        "document-requested",
        serde_json::json!({ "mode": mode, "mmapPath": mmap_path }),
    )
    .map_err(|e| AppError::Other(format!("发送文档请求失败: {}", e)))?;
    Ok("main".into())
}

/// 从自绘文件菜单退出应用。app.exit 不会触发主窗口“关闭到托盘”的拦截逻辑。
#[tauri::command]
pub fn quit_app(app: tauri::AppHandle) {
    app.exit(0);
}

/// 打开随应用预创建的偏好设置窗口。Windows WebView2 在运行时创建第二个
/// WebView 窗口存在白屏风险，因此该窗口在 tauri.conf 中创建并默认隐藏。
#[tauri::command]
pub fn open_preference_window(app: tauri::AppHandle) -> Result<()> {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("preferences") {
        let _ = w.show();
        let _ = w.center();
        let _ = w.set_focus();
        return Ok(());
    }
    Err(AppError::Other("偏好设置窗口未初始化".into()))
}
