import { hostname } from 'node:os';
import { io } from 'socket.io-client';

// 连接到中转服务器 O 的 IP 和端口
const SERVER_O_URL = 'https://127.0.0.1:25836';
// const SERVER_O_URL = 'http://director-server.testing.srv.ddns.temu.team';
// const SERVER_O_URL = 'https://qa.testdev.ltd';
const socket = io(SERVER_O_URL, {
  rejectUnauthorized: false, // 仅用于自签名证书
  transports: ['polling', 'websocket'], // 可选，优先使用 WebSocket
  upgrade: true, // 禁用自动升级到 WebSocket
  autoConnect: true,
  path: '/api/socket.io',
  // path: '/e2e/api/socket.io',
  extraHeaders: {
    'x-canary-staging': 'staging',
    'gateway-service-group': 'director-server-us-tusm1-staging',
  },
});

// 本地业务逻辑映射
const PlaygroundServiceUrl = 'http://127.0.0.1:5800';
const ScrcpyServiceUrl = 'http://127.0.0.1:5700';

const scrcpySocket = io(ScrcpyServiceUrl, {
  // path: '/socket.io',
  // withCredentials: true,
  rejectUnauthorized: false,
  reconnection: false,
  timeout: 1e4,
  transports: ['websocket'],
});

socket.on('connect', async () => {
  console.log('已连接到服务器 O，正在注册服务...', socket.io.engine.transport.name);
  // 注册自己为 'computer-A'
  const providerId = hostname();
  const response = await socket.emitWithAck('provider_online', { providerId: providerId });
  console.log('注册结果:', response);
});

// 【核心监听】接收来自服务器 O 的任务指派
socket.on('execute_task', async (payload, callback) => {
  console.log(`收到服务器 O 的任务指派:`, payload);
  let { action, data, method, query } = payload;
  try {
    method = method || 'GET';
    const result = await fetch(`${PlaygroundServiceUrl}/${action}`, {
      method: method,
      body: method == 'POST' && data ? JSON.stringify(data) : undefined,
      headers: { 'Content-Type': 'application/json' },
    }).then((res) => res.json());
    callback(result);
  } catch (err: any) {
    callback({ code: 500, message: err.message || '服务不可用' });
  }
});

socket.on('forward_to_provider', ({ clientId, eventName, args }) => {
  console.log('forward_to_provider', { clientId, eventName, args });
  const emitToClient = (eventName: string, ...args: any[]) => {
    // console.log('emitToClient', { clientId, eventName, args });
    socket.emit('forward_to_client', { clientId, eventName, args });
  };
  scrcpySocket.emit(eventName, ...args);
  scrcpySocket.onAny(emitToClient);
});
