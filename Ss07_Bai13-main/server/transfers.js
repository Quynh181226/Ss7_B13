function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const TRANSFER_SELECT = `
  SELECT t.id, t.booking_id AS bookingId, t.from_owner AS fromOwner, t.to_owner AS toOwner,
         t.status, t.created_at AS createdAt, t.resolved_at AS resolvedAt,
         b.room_id AS roomId, r.name AS roomName, b.title, b.date,
         b.start_time AS startTime, b.end_time AS endTime
  FROM booking_transfers t
  JOIN bookings b ON b.id = t.booking_id
  JOIN rooms r ON r.id = b.room_id
`;

export function findRecipientConflict(db, toOwner, date, startTime, endTime) {
  return (
    db
      .prepare(
        `SELECT b.id, r.name AS roomName, b.title, b.start_time AS startTime, b.end_time AS endTime
         FROM bookings b
         JOIN rooms r ON r.id = b.room_id
         WHERE b.owner = ? AND b.date = ? AND b.cancelled_at IS NULL
           AND b.start_time < ? AND b.end_time > ?
         LIMIT 1`,
      )
      .get(toOwner, date, endTime, startTime) || null
  );
}

export function createTransfer(db, bookingId, rawToOwner) {
  const toOwner = typeof rawToOwner === 'string' ? rawToOwner.trim() : '';
  if (!toOwner) {
    throw httpError(400, 'Tên người nhận không hợp lệ');
  }

  const booking = db
    .prepare('SELECT id, room_id, owner, title, date, start_time, end_time FROM bookings WHERE id = ? AND cancelled_at IS NULL')
    .get(bookingId);
  if (!booking) {
    throw httpError(404, 'Không tìm thấy lịch đặt');
  }

  if (toOwner === booking.owner) {
    throw httpError(400, 'Không thể chuyển lịch cho chính mình');
  }

  const existingPending = db
    .prepare("SELECT id FROM booking_transfers WHERE booking_id = ? AND status = 'pending'")
    .get(bookingId);
  if (existingPending) {
    throw httpError(409, 'Lịch này đang có yêu cầu chuyển chờ xác nhận');
  }

  const nowIso = new Date().toISOString();
  const inserted = db
    .prepare('INSERT INTO booking_transfers (booking_id, from_owner, to_owner, status, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(bookingId, booking.owner, toOwner, 'pending', nowIso);

  const transfer = db.prepare(`${TRANSFER_SELECT} WHERE t.id = ?`).get(Number(inserted.lastInsertRowid));
  const conflict = findRecipientConflict(db, toOwner, booking.date, booking.start_time, booking.end_time);

  return {transfer, hasConflict: Boolean(conflict), conflict};
}

export function acceptTransfer(db, transferId) {
  const transfer = db
    .prepare(
      `SELECT t.id, t.booking_id, t.from_owner, t.to_owner, t.status,
              b.room_id, b.title, b.date, b.start_time, b.end_time, b.cancelled_at
       FROM booking_transfers t
       JOIN bookings b ON b.id = t.booking_id
       WHERE t.id = ?`,
    )
    .get(transferId);

  if (!transfer || transfer.status !== 'pending' || transfer.cancelled_at !== null) {
    throw httpError(404, 'Không tìm thấy yêu cầu chuyển lịch hợp lệ');
  }

  const nowIso = new Date().toISOString();
  let newBookingId;
  db.exec('BEGIN');
  try {
    const cancelOld = db
      .prepare('UPDATE bookings SET cancelled_at = ? WHERE id = ? AND cancelled_at IS NULL')
      .run(nowIso, transfer.booking_id);
    if (cancelOld.changes === 0) {
      db.exec('ROLLBACK');
      throw httpError(404, 'Lịch gốc không còn hiệu lực');
    }

    const insertNew = db
      .prepare('INSERT INTO bookings (room_id, owner, title, date, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)')
      .run(transfer.room_id, transfer.to_owner, transfer.title, transfer.date, transfer.start_time, transfer.end_time);
    newBookingId = Number(insertNew.lastInsertRowid);

    db.prepare("UPDATE booking_transfers SET status = 'accepted', resolved_at = ? WHERE id = ? AND status = 'pending'").run(
      nowIso,
      transferId,
    );
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback error if transaction already closed
    }
    throw err;
  }

  const booking = db
    .prepare(
      `SELECT b.id, b.room_id AS roomId, r.name AS roomName, b.owner, b.title,
              b.date, b.start_time AS startTime, b.end_time AS endTime
       FROM bookings b
       JOIN rooms r ON r.id = b.room_id
       WHERE b.id = ?`,
    )
    .get(newBookingId);

  return {booking};
}

function updatePendingStatus(db, transferId, newStatus) {
  const nowIso = new Date().toISOString();
  const result = db
    .prepare("UPDATE booking_transfers SET status = ?, resolved_at = ? WHERE id = ? AND status = 'pending'")
    .run(newStatus, nowIso, transferId);
  if (result.changes === 0) {
    throw httpError(404, 'Không tìm thấy yêu cầu chuyển lịch đang chờ');
  }
  return {ok: true};
}

export function rejectTransfer(db, transferId) {
  return updatePendingStatus(db, transferId, 'rejected');
}

export function cancelTransfer(db, transferId) {
  return updatePendingStatus(db, transferId, 'cancelled');
}

export function listTransfersForOwner(db, owner) {
  const attachConflict = (row) => {
    const conflict = findRecipientConflict(db, row.toOwner, row.date, row.startTime, row.endTime);
    return {...row, hasConflict: Boolean(conflict), conflict};
  };

  const incoming = db
    .prepare(`${TRANSFER_SELECT} WHERE t.to_owner = ? AND t.status = 'pending' AND b.cancelled_at IS NULL ORDER BY b.date ASC, b.start_time ASC`)
    .all(owner)
    .map(attachConflict);

  const outgoing = db
    .prepare(`${TRANSFER_SELECT} WHERE t.from_owner = ? AND t.status = 'pending' AND b.cancelled_at IS NULL ORDER BY b.date ASC, b.start_time ASC`)
    .all(owner)
    .map(attachConflict);

  return {incoming, outgoing};
}

export function cancelPendingTransfersForBooking(db, bookingId, nowIso = new Date().toISOString()) {
  db.prepare("UPDATE booking_transfers SET status = 'cancelled', resolved_at = ? WHERE booking_id = ? AND status = 'pending'").run(
    nowIso,
    bookingId,
  );
}
