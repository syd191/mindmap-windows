//! MCP(Model Context Protocol)server 模块
//!
//! 模块结构:
//! - `protocol`:JSON-RPC 2.0 + MCP 标准方法(pure logic,无 IO 依赖)
//! - `server`:axum HTTP server 启动(Phase 1 T2)
//! - `editor_mode`:EditorMode Mutex + Rust guard(Phase 2 T1)
//! - `session`:SessionRegistry + TTL(Phase 2 T2)
//! - `tools`:具体 tool 实现(Phase 1 T3 / Phase 2 T3)
//!
//! 设计原则:协议层是 pure function(Request → Response),
//! IO 和 Tauri 集成在更上层做,方便单元测试。

pub mod audit_log;
pub mod data_source;
pub mod editor_mode;
pub mod event_emitter;
pub mod prompts;
pub mod protocol;
pub mod server;
pub mod session;
pub mod tauri_source;
pub mod tools_readonly;
pub mod tools_session;
pub mod tools_write;

pub use audit_log::AuditLogger;
pub use data_source::{EditState, LlmSessionInfo, MindmapDataSource};
pub use editor_mode::{Editor, EditorMode, DEFAULT_TTL_MS, MAX_TTL_MS};
pub use event_emitter::{
    gen_op_id, EventEmitter, LlmOperation, MockEmitter, MultiEmitter, SessionChange,
};
pub use prompts::{ExpandTopicPrompt, FromMeetingNotesPrompt, SummarizeToOutlinePrompt};
pub use protocol::{McpServer, Prompt, PromptArg, Request, Resource, Response, RpcError, Tool};
pub use server::{start_server, AppState, McpHttpHandle};
pub use session::{run_ttl_loop, SessionInfo, SessionRegistry};
pub use tauri_source::{shared_mirror, McpStateMirror};
pub use tools_readonly::{
    ExportMindmapTool, GetEditStateTool, GetNodeTool, ListRemindersTool, ReadMindmapTool,
    SearchNodesTool,
};
pub use tools_session::{
    AcquireSessionTool, HeartbeatTool, ReleaseSessionTool, SessionToolContext,
};
pub use tools_write::{
    AttachFileTool, CreateNodeTool, DeleteNodeTool, MoveNodeTool, UpdateNodeTool, WriteToolContext,
};
