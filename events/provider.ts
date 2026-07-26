import { io } from 'socket.io-client';

// 连接到中转服务器 O 的 IP 和端口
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

// 本地业务逻辑映射
const services = {
  getSystemInfo: async (data) => {
    return { cpu: 'Intel i9', ram: '32GB', os: 'Windows Server' };
  },
  processData: async (data) => {
    return `处理成功：您发来了 ${data.text}`;
  },
};

socket.on('connect', async () => {
  console.log('已连接到服务器 O，正在注册服务...', socket.io.engine.transport.name);

  // 注册自己为 'computer-A'
  const response = await socket.emitWithAck('register_provider', { providerId: 'computer-A' });
  console.log('注册结果:', response);
});

// 【核心监听】接收来自服务器 O 的任务指派
socket.on('execute_task', async (payload, callback) => {
  console.log(`收到服务器 O 的任务指派:`, payload);
  const { action, data } = payload;

  try {
    // 查找本地是否有对应的服务方法
    if (services[action]) {
      // 执行本地电脑 A 的业务逻辑
      const result = await services[action](data);

      // 【关键】通过 callback 将结果返回给服务器 O
      callback({ success: true, data: result });
    } else {
      callback({ success: false, error: '未知的服务 Action' });
    }
  } catch (err) {
    callback({ success: false, error: err.message });
  }
});
