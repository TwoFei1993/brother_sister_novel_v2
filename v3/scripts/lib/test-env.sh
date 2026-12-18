# Node 26 在没有存储文件时会抢占 jsdom 的 localStorage。
# 仅在测试进程中关闭内置 Web Storage，兼容没有这个参数的旧版 Node。
if node -p "process.allowedNodeEnvironmentFlags.has('--no-experimental-webstorage')" | grep -qx true; then
  export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--no-experimental-webstorage"
fi
