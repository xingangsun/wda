import io from 'socket.io-client';

// const SIGNALING_SERVER = 'https://127.0.0.1:25836/signaling';
const SIGNALING_SERVER = 'http://director-server.testing.srv.ddns.temu.team/signaling';

const options = {
  rejectUnauthorized: false, // 仅用于自签名证书
  path: '/api/socket.io',
  transports: ['polling' /*  'websocket' */], // 可选，强制 WebSocket
  extraHeaders: {
    'x-canary-staging': 'staging',
    'gateway-service-group': 'director-server-us-tusm1-staging',
  },
};

// 创建两个客户端
const client1 = io(SIGNALING_SERVER, options);
const client2 = io(SIGNALING_SERVER, options);

client1.on('connect', () => {
  console.log('Client1 connected:', client1.id);
});

client2.on('connect', () => {
  console.log('Client2 connected:', client2.id, client1.io.engine.transport.name);
});

// 监听 signal 广播
client1.on('signal', (data) => {
  console.log('Client1 received:', data);
});
client2.on('signal', (data) => {
  console.log('Client2 received:', data);
});

// 等待连接后，由 client1 发送信号
client1.on('connect', () => {
  setTimeout(() => {
    client1.emit('signal', { from: 'client1', content: 'Hello everyone' });
  }, 1000);
});

// 输出结果：应该看到 client2 收到广播，client1 自己不会收到

client1.on('connect_error', (err) => {
  console.error('[client1] 连接错误:', err.message);
  // 打印更多细节
  console.error('完整错误:', err);
});
