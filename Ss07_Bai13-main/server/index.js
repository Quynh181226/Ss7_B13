import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {db} from './db.js';
import {
  acceptTransfer,
  cancelPendingTransfersForBooking,
  cancelTransfer,
  createTransfer,
  listTransfersForOwner,
  rejectTransfer,
} from './transfers.js';

const send = (response, status, body) => {
  response.writeHead(status, {'content-type': 'application/json; charset=utf-8'});
  response.end(JSON.stringify(body));
};

const readJson = async (request) => {
  let raw = '';
  for await (const chunk of request) raw += chunk;
  return JSON.parse(raw);
};

const BOOKING_SELECT = `
  SELECT b.id, b.room_id AS roomId, r.name AS roomName, b.owner, b.title,
         b.date, b.start_time AS startTime, b.end_time AS endTime
  FROM bookings b
  JOIN rooms r ON r.id = b.room_id
`;

export function createApp(database = db) {
  return createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (request.method === 'GET' && url.pathname === '/api/rooms') {
      return send(response, 200, database.prepare('SELECT * FROM rooms').all());
    }
    if (request.method === 'GET' && url.pathname === '/api/bookings') {
      const owner = url.searchParams.get('owner');
      const baseQuery = `${BOOKING_SELECT} WHERE b.cancelled_at IS NULL`;
      const rows = owner
        ? database.prepare(`${baseQuery} AND b.owner = ? ORDER BY b.date ASC, b.start_time ASC`).all(owner)
        : database.prepare(`${baseQuery} ORDER BY b.date ASC, b.start_time ASC`).all();
      return send(response, 200, rows);
    }
    if (request.method === 'POST' && url.pathname === '/api/bookings') {
      let body;
      try {
        body = await readJson(request);
      } catch {
        return send(response, 400, {error: 'Thông tin chưa hợp lệ'});
      }
      const {roomId, owner, title, date, startTime, endTime} = body || {};
      if (!roomId || !owner || !title || !date || !startTime || !endTime || endTime <= startTime) {
        return send(response, 400, {error: 'Thông tin chưa hợp lệ'});
      }
      const clash = database
        .prepare('SELECT id FROM bookings WHERE room_id = ? AND date = ? AND cancelled_at IS NULL AND start_time < ? AND end_time > ?')
        .get(roomId, date, endTime, startTime);
      if (clash) return send(response, 409, {error: 'Phòng đã có người đặt trong giờ này'});
      database.prepare('INSERT INTO bookings (room_id, owner, title, date, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)').run(
        roomId, owner, title, date, startTime, endTime,
      );
      return send(response, 201, {ok: true});
    }
    const cancelMatch = url.pathname.match(/^\/api\/bookings\/(\d+)\/cancel$/);
    if (request.method === 'PATCH' && cancelMatch) {
      const id = Number(cancelMatch[1]);
      const nowIso = new Date().toISOString();
      const result = database
        .prepare('UPDATE bookings SET cancelled_at = ? WHERE id = ? AND cancelled_at IS NULL')
        .run(nowIso, id);
      if (result.changes === 0) {
        return send(response, 404, {error: 'Không tìm thấy'});
      }
      cancelPendingTransfersForBooking(database, id, nowIso);
      return send(response, 200, {ok: true});
    }
    const rescheduleMatch = url.pathname.match(/^\/api\/bookings\/(\d+)\/reschedule$/);
    if (request.method === 'PATCH' && rescheduleMatch) {
      const id = Number(rescheduleMatch[1]);
      let body;
      try {
        body = await readJson(request);
      } catch {
        return send(response, 400, {error: 'Thông tin chưa hợp lệ'});
      }
      const {startTime, endTime} = body || {};
      if (!startTime || !endTime || endTime <= startTime) {
        return send(response, 400, {error: 'Thông tin chưa hợp lệ'});
      }
      const existing = database
        .prepare('SELECT id, room_id, owner, title, date FROM bookings WHERE id = ? AND cancelled_at IS NULL')
        .get(id);
      if (!existing) {
        return send(response, 404, {error: 'Không tìm thấy'});
      }
      const clash = database
        .prepare('SELECT id FROM bookings WHERE room_id = ? AND date = ? AND cancelled_at IS NULL AND id != ? AND start_time < ? AND end_time > ?')
        .get(existing.room_id, existing.date, id, endTime, startTime);
      if (clash) {
        return send(response, 409, {error: 'Phòng đã có người đặt trong giờ này'});
      }
      let newId;
      const nowIso = new Date().toISOString();
      database.exec('BEGIN');
      try {
        const updated = database
          .prepare('UPDATE bookings SET cancelled_at = ? WHERE id = ? AND cancelled_at IS NULL')
          .run(nowIso, id);
        if (updated.changes === 0) {
          database.exec('ROLLBACK');
          return send(response, 404, {error: 'Không tìm thấy'});
        }
        cancelPendingTransfersForBooking(database, id, nowIso);
        const inserted = database
          .prepare('INSERT INTO bookings (room_id, owner, title, date, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)')
          .run(existing.room_id, existing.owner, existing.title, existing.date, startTime, endTime);
        newId = Number(inserted.lastInsertRowid);
        database.exec('COMMIT');
      } catch (err) {
        database.exec('ROLLBACK');
        throw err;
      }
      const booking = database.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(newId);
      return send(response, 200, {ok: true, booking});
    }

    if (request.method === 'GET' && url.pathname === '/api/transfers') {
      const owner = url.searchParams.get('owner')?.trim() || '';
      if (!owner) {
        return send(response, 400, {error: 'Thiếu tên người dùng'});
      }
      return send(response, 200, listTransfersForOwner(database, owner));
    }

    if (request.method === 'POST' && url.pathname === '/api/transfers') {
      let body;
      try {
        body = await readJson(request);
      } catch {
        return send(response, 400, {error: 'Thông tin chưa hợp lệ'});
      }
      const {bookingId, toOwner} = body || {};
      if (!bookingId) {
        return send(response, 400, {error: 'Thông tin chưa hợp lệ'});
      }
      try {
        const result = createTransfer(database, Number(bookingId), toOwner);
        return send(response, 201, result);
      } catch (err) {
        return send(response, err.status || 500, {error: err.message});
      }
    }

    const transferActionMatch = url.pathname.match(/^\/api\/transfers\/(\d+)\/(accept|reject|cancel)$/);
    if (request.method === 'PATCH' && transferActionMatch) {
      const transferId = Number(transferActionMatch[1]);
      const action = transferActionMatch[2];
      try {
        if (action === 'accept') return send(response, 200, acceptTransfer(database, transferId));
        if (action === 'reject') return send(response, 200, rejectTransfer(database, transferId));
        return send(response, 200, cancelTransfer(database, transferId));
      } catch (err) {
        return send(response, err.status || 500, {error: err.message});
      }
    }

    return send(response, 404, {error: 'Không tìm thấy'});
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  createApp(db).listen(5191, () => console.log('API: http://localhost:5191'));
}
