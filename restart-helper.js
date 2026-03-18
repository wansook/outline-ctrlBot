/**
 * 서버 재시작 헬퍼 - 2초 대기 후 server.js 실행
 */
setTimeout(() => {
  const { spawn } = require("child_process");
  const child = spawn("node", ["server.js"], {
    cwd: __dirname,
    detached: true,
    stdio: "inherit",
  });
  child.unref();
}, 2000);
