// computer-C.js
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
  console.log('连上中转服务器，请求连接电脑 A...');
  // 1. 请求和电脑 A 建立直接通信隧道
  const res = await socket.emitWithAck('tunnel_request', { providerId: 'computer-A' });
  console.log('请求结果:', res);
});

socket.on('tunnel_error', (err) => {
  console.error('连接失败tunnel_error : ', err.message);
});

// 2. 隧道建立成功！
socket.on('tunnel_ready', () => {
  console.log('✅ 已打通与电脑 A 的连接！');

  // ==========================================
  // 下面就像 C 直接连在 A 上一样，直接 emit / on
  // ==========================================

  // 源源不断地向 A 发送数据
  let count = 0;
  setInterval(() => {
    count++;
    socket.emit('client_realtime_data', { value: `测试数据包 ${count}` });
  }, 2000);
});

// 监听 A 发来的回调更新
socket.on('server_process_update', (res) => {
  console.log('收到 A 电脑的处理进度:', res);
});

// 监听 A 主动推送的广播
socket.on('system_broadcast', (msg) => {
  console.log('收到 A 电脑的心跳推送:', msg);
});
