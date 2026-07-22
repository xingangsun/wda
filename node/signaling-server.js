const http = require('http');
const socketIo = require('socket.io');

const server = http.createServer();
const io = socketIo(server, { cors: { origin: '*' } });

io.on('connection', (socket) => {
  console.log(`[Signaling] Client connected: ${socket.id}`);

  // 转发信令（SDP / ICE Candidate）
  socket.on('signal', (data) => {
    socket.broadcast.emit('signal', data);
  });

  socket.on('disconnect', () => {
    console.log(`[Signaling] Client disconnected: ${socket.id}`);
  });
});

const PORT = 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Signaling] Server running on http://0.0.0.0:${PORT}`);
});
