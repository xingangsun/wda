import SimplePeer from 'simple-peer';
import wrtc from '@roamhq/wrtc';
import io from 'socket.io-client';
// import https from 'http';

// const agent = new https.Agent({
//   rejectUnauthorized: false,
//   maxHeaderSize: 3276800, // 设为 32KB（或 64KB 等足够大的值）
// });

// const SIGNALING_SERVER = 'https://127.0.0.1:25836/signaling';
const SIGNALING_SERVER = 'http://director-server.testing.srv.ddns.temu.team/signaling';
// const SIGNALING_SERVER = 'http://127.0.0.1:3000';

// const manager = new Manager('http://director-server.testing.srv.ddns.temu.team/e2e/api', {
//   rejectUnauthorized: false,
//   tryAllTransports: false,
//   // path: '/',
//   agent, // 传入自定义 agent
//   transports: ['polling'], // 只使用长轮询（或允许 websocket 自动升级）
//   upgrade: false,
//   extraHeaders: {
//     cookie: `srefid=CoObeWoK/k8NFgkqCUH1Ag==; clientTicket=36f35e50-134c-4042-8172-6e7fd0b78648; nezha_user_session=U1QtMzA4LTBMSC1GWFc1TFh4M2hENExLbGhzaFlOckI5Y3RlbXV1c2x0ZA==; nezha_user=steel.sun`,
//   },
// });
// const socket = manager.socket('/');

// const socket = manager.socket('/signaling');

const socket = io(SIGNALING_SERVER, {
  rejectUnauthorized: false, // 仅用于自签名证书
  transports: ['websocket', 'polling'], // 可选，优先使用 WebSocket
  upgrade: false, // 禁用自动升级到 WebSocket
  autoConnect: true,
  path: '/api/socket.io',
  // path: '/e2e/api/socket.io',
  // namespace: '/signaling',
  extraHeaders: {
    'x-canary-staging': 'staging',
    'gateway-service-group': 'director-server-us-tusm1-staging',
  },
});

// 创建 Peer（发起方）
const peer = new SimplePeer({
  initiator: true,
  trickle: false,
  wrtc: wrtc,
});

peer.on('signal', (data) => {
  socket.emit('signal', data);
});
socket.on('signal', (data) => {
  peer.signal(data);
});

peer.on('connect', () => {
  console.log('[Client] P2P connection established!');

  // 示例：发送一个 GET 请求到根路径
  const request = {
    method: 'GET',
    url: '/',
    headers: { Host: 'localhost' },
    body: null,
  };
  peer.send(JSON.stringify(request));

  // 你也可以发送 POST 请求
  // const postRequest = {
  //     method: 'POST',
  //     url: '/api/data',
  //     headers: { 'Content-Type': 'application/json' },
  //     body: JSON.stringify({ foo: 'bar' })
  // };
  // peer.send(JSON.stringify(postRequest));
});

peer.on('data', (data) => {
  try {
    const response = JSON.parse(data.toString());
    console.log('[Client] Received response:');
    console.log(`  Status: ${response.statusCode}`);
    console.log('  Headers:', response.headers);
    console.log('  Body:', response.body);
  } catch (err) {
    console.error('[Client] Parse response error:', err);
  }
});

peer.on('error', (err) => {
  console.error('[Client] Peer error:', err);
});

socket.on('connect_error', (err) => {
  console.error('[Server] 连接错误:', err.message);
  // 打印更多细节
  console.error('完整错误:', err);
});
