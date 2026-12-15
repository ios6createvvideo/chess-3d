// PeerJS WebRTC P2P Multiplayer for playing with a friend via room link/code

const ROOM_PREFIX = 'chess3d-room-';

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export class MultiplayerManager {
  constructor(callbacks) {
    this.cb = callbacks; // { onConnected, onDisconnected, onMessage, onStatus, onError }
    this.peer = null;
    this.conn = null;
    this.roomCode = null;
    this.isHost = false;
    this.connected = false;
  }

  createRoom(hostOptions) {
    this.disconnect(true);
    this.isHost = true;
    this.roomCode = generateRoomCode();
    const peerId = ROOM_PREFIX + this.roomCode;

    if (typeof window.Peer === 'undefined') {
      this.cb.onError('Библиотека PeerJS не загрузилась. Проверьте интернет.');
      return null;
    }

    this.cb.onStatus('Подключаемся к серверу комнат...');
    this.peer = new window.Peer(peerId, { debug: 1 });

    this.peer.on('open', () => {
      this.cb.onStatus('Ожидаем подключения друга...');
    });

    this.peer.on('connection', (conn) => {
      if (this.conn && this.connected) {
        conn.close();
        return;
      }
      this._setupConnection(conn, hostOptions);
    });

    this.peer.on('error', (err) => {
      this.cb.onError('Ошибка комнаты: ' + (err.type || err.message));
    });

    return this.roomCode;
  }

  joinRoom(rawCode) {
    const code = (rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 4) {
      this.cb.onError('Введите корректный код комнаты');
      return;
    }
    this.disconnect(true);
    this.isHost = false;
    this.roomCode = code;

    if (typeof window.Peer === 'undefined') {
      this.cb.onError('Библиотека PeerJS не загрузилась. Проверьте интернет.');
      return;
    }

    this.cb.onStatus('Ищем комнату ' + code + '...');
    this.peer = new window.Peer({ debug: 1 });

    this.peer.on('open', () => {
      const conn = this.peer.connect(ROOM_PREFIX + code, { reliable: true });
      this._setupConnection(conn, null);
    });

    this.peer.on('error', (err) => {
      this.cb.onError('Не удалось подключиться к комнате ' + code + ' (' + (err.type || 'ошибка') + ')');
    });
  }

  _setupConnection(conn, hostOptions) {
    this.conn = conn;

    conn.on('open', () => {
      this.connected = true;
      if (this.isHost && hostOptions) {
        const hostColor = hostOptions.color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : hostOptions.color;
        const guestColor = hostColor === 'w' ? 'b' : 'w';
        this.send({
          type: 'init',
          guestColor,
          timeLimit: hostOptions.timeLimit,
          fog: hostOptions.fog,
        });
        this.cb.onConnected({
          roomCode: this.roomCode,
          myColor: hostColor,
          timeLimit: hostOptions.timeLimit,
          isHost: true,
        });
      }
    });

    conn.on('data', (data) => {
      if (!data || typeof data !== 'object') return;
      if (data.type === 'init' && !this.isHost) {
        this.cb.onConnected({
          roomCode: this.roomCode,
          myColor: data.guestColor,
          timeLimit: data.timeLimit,
          fog: data.fog,
          isHost: false,
        });
      } else {
        this.cb.onMessage(data);
      }
    });

    conn.on('close', () => {
      const wasConnected = this.connected;
      this.connected = false;
      this.conn = null;
      if (wasConnected) {
        this.cb.onDisconnected();
      }
    });

    conn.on('error', (err) => {
      this.cb.onError('Разрыв связи: ' + (err.message || err.type));
    });
  }

  send(payload) {
    if (this.conn && this.connected) {
      this.conn.send(payload);
    }
  }

  disconnect(silent = false) {
    const wasConnected = this.connected;
    this.connected = false;
    if (this.conn) {
      try { this.conn.close(); } catch {}
      this.conn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch {}
      this.peer = null;
    }
    this.roomCode = null;
    if (!silent && wasConnected) {
      this.cb.onDisconnected();
    }
  }
}
