import SimplePeer from 'simple-peer';
import wrtc from '@roamhq/wrtc';
import io from 'socket.io-client';
import http from 'http';

// 配置信令服务器地址（替换为实际IP）
// const SIGNALING_SERVER = 'https://127.0.0.1:25836/signaling';
const SIGNALING_SERVER = 'http://director-server.testing.srv.ddns.temu.team/signaling';
// const SIGNALING_SERVER = 'http://127.0.0.1:3000';

// 连接到信令服务器
const socket = io(SIGNALING_SERVER, {
  rejectUnauthorized: false, // 仅用于自签名证书
  transports: ['polling'], // 可选，优先使用 WebSocket
  upgrade: false, // 禁用自动升级到 WebSocket
  autoConnect: true,
  path: '/api/socket.io',
  // path: '/e2e/api/socket.io',
  extraHeaders: {
    'x-canary-staging': 'staging',
    'gateway-service-group': 'director-server-us-tusm1-staging',
  },
});

// 创建 Peer（非发起方）
const peer = new SimplePeer({
  initiator: false,
  trickle: false,
  wrtc: wrtc,
});

// 信令交换
peer.on('signal', (data) => {
  socket.emit('signal', data);
});
socket.on('signal', (data) => {
  peer.signal(data);
});

peer.on('connect', () => {
  console.log('[Server] P2P connection established!');
});

peer.on('data', (data) => {
  try {
    // 解析客户端发来的HTTP请求JSON
    const reqObj = JSON.parse(data.toString());
    console.log(`[Server] Received request: ${reqObj.method} ${reqObj.url}`);

    // 构造转发请求到本地 HTTP 服务（假设运行在 3000 端口）
    const options = {
      hostname: '127.0.0.1',
      port: 8000,
      path: reqObj.url,
      method: reqObj.method,
      headers: reqObj.headers || {},
    };

    const proxyReq = http.request(options, (proxyRes) => {
      let body = '';
      proxyRes.on('data', (chunk) => (body += chunk));
      proxyRes.on('end', () => {
        // 构造响应对象并返回给客户端
        const responseObj = {
          statusCode: proxyRes.statusCode,
          headers: proxyRes.headers,
          body: body,
        };
        peer.send(JSON.stringify(responseObj));
        console.log(`[Server] Response sent: ${proxyRes.statusCode}`);
      });
    });

    proxyReq.on('error', (err) => {
      console.error('[Server] Proxy error:', err);
      peer.send(
        JSON.stringify({
          statusCode: 500,
          body: `Proxy error: ${err.message}`,
        }),
      );
    });

    // 如果有请求体，写入
    if (reqObj.body) {
      proxyReq.write(reqObj.body);
    }
    proxyReq.end();
  } catch (err) {
    console.error('[Server] Parse error:', err);
    peer.send(
      JSON.stringify({
        statusCode: 400,
        body: 'Invalid request format',
      }),
    );
  }
});

peer.on('error', (err) => {
  console.error('[Server] Peer error:', err);
});

socket.on('connect_error', (err) => {
  console.error('[Server] 连接错误:', err.message);
  // 打印更多细节
  console.error('完整错误:', err);
});
