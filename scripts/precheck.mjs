import net from "node:net";

const port = 1420;
const host = "127.0.0.1";
const server = net.createServer();

server.once("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`[precheck] 端口 ${port} 已被占用，请关闭旧的开发服务器后重试。`);
  } else {
    console.error(`[precheck] 无法检查端口 ${port}:`, error.message);
  }
  process.exitCode = 1;
});

server.once("listening", () => {
  server.close(() => {
    console.log(`[precheck] ${host}:${port} 已就绪`);
  });
});

server.listen(port, host);
