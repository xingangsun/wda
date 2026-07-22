const SimplePeer = require('simple-peer');
const wrtc = require('@roamhq/wrtc');
const io = require('socket.io-client');

const SIGNALING_SERVER = 'http://127.0.0.1:3000';

const socket = io(SIGNALING_SERVER);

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
