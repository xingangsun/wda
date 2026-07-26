import { io } from 'socket.io-client';
// 连接到中转服务器 O
// const SERVER_O_URL = 'https://127.0.0.1:25836';
// const SERVER_O_URL = 'http://director-server.testing.srv.ddns.temu.team';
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
async function requestSystemInfo() {
  console.log('正在通过服务器 O 路由请求到 A 电脑...');

  try {
    // 发起 RPC 调用：告诉服务器 O，我要调用 target: 'computer-A'，执行 getSystemInfo
    const response = await socket.emitWithAck('service_call_remote', {
      providerId: 'computer-A',
      action: 'getSystemInfo',
      payload: {},
    });

    console.log(response);
  } catch (err) {
    console.log({ error: '网络请求失败' });
  }
}

socket.on('connect', async () => {
  console.log('已连接到服务器 O，正在注册服务...', socket.io.engine.transport.name);
  // 注册自己为 'computer-B'
  const response = await socket.emitWithAck('provider_online', { providerId: 'computer-B' });
  console.log('注册结果:', response);

  requestSystemInfo();
  sendDataToA();
});

async function sendDataToA() {
  const response = await socket.emitWithAck('service_call', {
    providerId: 'computer-A',
    action: 'processData',
    payload: { text: 'Hello from B!' },
  });
  console.log(response);
}
