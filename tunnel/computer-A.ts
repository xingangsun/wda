// computer-A.js
import { io } from 'socket.io-client';

const SERVER_O_URL = 'https://qa.testdev.ltd';
const socket = io(SERVER_O_URL, {
  rejectUnauthorized: false, // 仅用于自签名证书
  transports: ['polling', 'websocket'], // 可选，优先使用 WebSocket
  upgrade: true, // 禁用自动升级到 WebSocket
  autoConnect: true,
  // path: '/api/socket.io',
  path: '/e2e/api/socket.io',
  extraHeaders: {
    'x-canary-staging': 'staging',
    'gateway-service-group': 'director-server-us-tusm1-staging',
  },
});

socket.on('connect', async () => {
  // 1. 连上 O 之后，注册自己的身份
  const res = await socket.emitWithAck('provider_online', { providerId: 'computer-A' });
  console.log('已连接服务器O，等待客户端接入...', res);
});

// 2. 监听隧道建立成功的通知
socket.on('tunnel_ready', () => {
  console.log('✅ 有客户端通过隧道连接进来了！开始双向通信。');
});

// ==========================================
// 下面就像 A 和 C 直接连接一样写业务逻辑
// ==========================================

// 监听 C 发来的传感器/实时数据
socket.on('client_realtime_data', (data) => {
  console.log('收到 C 电脑发来的数据:', data);

  // 实时回传处理进度给 C
  socket.emit('server_process_update', {
    progress: 100,
    msg: `已成功处理了你的数据: ${data.value}`,
  });
});

// A 也可以主动向 C 推送数据
setInterval(() => {
  // 这个事件会被 O 透明转发给 C
  socket.emit('system_broadcast', { time: new Date().toLocaleTimeString() });
}, 5000);
