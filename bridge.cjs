const net = require('node:net');
const { crc32 } = require('node:zlib');

const pipe = '\\\\.\\pipe\\jzfs_sensor_bridge_v2';
const maxPayload = 1024 * 1024;

function subscribeSensors(onSnapshot, onEnded) {
  const socket = net.createConnection(pipe);
  let buffer = Buffer.alloc(0);
  let sequence = 0;
  const handshake = setTimeout(() => socket.destroy(), 4000);

  function send(op) {
    const payload = Buffer.from(JSON.stringify({ op, body: {} }));
    const header = Buffer.alloc(20);
    header.write('DCS2');
    header[4] = 2;
    header[5] = 1;
    header.writeUInt32LE(payload.length, 8);
    header.writeUInt32LE(++sequence, 12);
    header.writeUInt32LE(crc32(payload), 16);
    socket.write(Buffer.concat([header, payload]));
  }

  socket.on('connect', () => send('HELLO'));
  socket.on('error', () => {});
  socket.once('close', () => {
    clearTimeout(handshake);
    onEnded();
  });
  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    try {
      while (buffer.length >= 20) {
        const size = buffer.readUInt32LE(8);
        if (buffer.toString('ascii', 0, 4) !== 'DCS2' || buffer[4] !== 2 || size > maxPayload) {
          throw new Error('Invalid sensor frame');
        }
        if (buffer.length < size + 20) return;
        const kind = buffer[5];
        const expected = buffer.readUInt32LE(16);
        const body = buffer.subarray(20, size + 20);
        buffer = buffer.subarray(size + 20);
        if (crc32(body) !== expected) throw new Error('Invalid sensor checksum');
        const message = JSON.parse(body);
        if (kind === 2 && !message.ok && message.op !== 'GET_SENSOR_SNAPSHOT') {
          socket.destroy();
          return;
        }
        if (kind === 2 && message.op === 'HELLO') send('SUBSCRIBE_SENSOR');
        if (kind === 2 && message.op === 'SUBSCRIBE_SENSOR') {
          clearTimeout(handshake);
          send('GET_SENSOR_SNAPSHOT');
        }
        const snapshot = kind === 3 && message.event === 'SENSOR_SNAPSHOT'
          ? message.snapshot
          : kind === 2 && message.op === 'GET_SENSOR_SNAPSHOT'
            ? message.body?.snapshot ?? message.body
            : null;
        if (snapshot?.data && Number.isFinite(snapshot.collectedAtMs)) onSnapshot(snapshot);
      }
    } catch {
      socket.destroy();
    }
  });
  return () => socket.destroy();
}

module.exports = { subscribeSensors };
