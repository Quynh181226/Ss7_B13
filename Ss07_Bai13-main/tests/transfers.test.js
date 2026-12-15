import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {db, initSchema} from '../server/db.js';
import {createApp} from '../server/index.js';
import {
  acceptTransfer,
  cancelPendingTransfersForBooking,
  cancelTransfer,
  createTransfer,
  listTransfersForOwner,
  rejectTransfer,
} from '../server/transfers.js';

function createTestDb() {
  const testDb = new DatabaseSync(':memory:');
  initSchema(testDb);
  testDb.prepare('INSERT INTO rooms (id, name, capacity) VALUES (?, ?, ?)').run(1, 'Phòng Sen', 6);
  testDb.prepare('INSERT INTO rooms (id, name, capacity) VALUES (?, ?, ?)').run(2, 'Phòng Trúc', 10);
  const b1 = testDb
    .prepare('INSERT INTO bookings (room_id, owner, title, date, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)')
    .run(1, 'Nam', 'Họp nhóm tuần', '2026-12-16', '09:00', '10:00');
  const b2 = testDb
    .prepare('INSERT INTO bookings (room_id, owner, title, date, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)')
    .run(2, 'Hà', 'Phỏng vấn', '2026-12-16', '09:30', '10:30');
  return {testDb, namBookingId: Number(b1.lastInsertRowid), haBookingId: Number(b2.lastInsertRowid)};
}

test('booking_transfers table exists with required columns', () => {
  const cols = db.prepare('PRAGMA table_info(booking_transfers)').all().map((c) => c.name);
  for (const name of ['id', 'booking_id', 'from_owner', 'to_owner', 'status', 'created_at', 'resolved_at']) {
    assert.ok(cols.includes(name), `Missing column ${name}`);
  }
});

test('createTransfer validates recipient and blocks duplicate pending transfer', () => {
  const {testDb, namBookingId} = createTestDb();
  assert.throws(() => createTransfer(testDb, namBookingId, '   '), {status: 400});
  assert.throws(() => createTransfer(testDb, namBookingId, ' Nam '), {status: 400});

  const created = createTransfer(testDb, namBookingId, 'Minh');
  assert.equal(created.transfer.status, 'pending');
  assert.equal(created.hasConflict, false);

  assert.throws(() => createTransfer(testDb, namBookingId, 'Lan'), {status: 409});
});

test('createTransfer warns on recipient time conflict but still allows transfer', () => {
  const {testDb, namBookingId} = createTestDb();
  const created = createTransfer(testDb, namBookingId, 'Hà');
  assert.equal(created.hasConflict, true);
  assert.equal(created.conflict.roomName, 'Phòng Trúc');

  const haList = listTransfersForOwner(testDb, 'Hà');
  assert.equal(haList.incoming.length, 1);
  assert.equal(haList.incoming[0].hasConflict, true);
});

test('acceptTransfer preserves history and allows forwarding to a third colleague', () => {
  const {testDb, namBookingId} = createTestDb();
  const {transfer} = createTransfer(testDb, namBookingId, 'Hà');
  const {booking: newBooking} = acceptTransfer(testDb, transfer.id);

  assert.equal(newBooking.owner, 'Hà');
  const oldRow = testDb.prepare('SELECT cancelled_at FROM bookings WHERE id = ?').get(namBookingId);
  assert.ok(oldRow.cancelled_at, 'Old booking should be marked cancelled_at');

  const forward = createTransfer(testDb, newBooking.id, 'Minh');
  assert.equal(forward.transfer.fromOwner, 'Hà');
  assert.equal(forward.transfer.toOwner, 'Minh');
});

test('rejectTransfer and cancelTransfer keep original booking active', () => {
  const {testDb, namBookingId} = createTestDb();
  const t1 = createTransfer(testDb, namBookingId, 'Minh');
  rejectTransfer(testDb, t1.transfer.id);
  const active1 = testDb.prepare('SELECT cancelled_at FROM bookings WHERE id = ?').get(namBookingId);
  assert.equal(active1.cancelled_at, null);

  const t2 = createTransfer(testDb, namBookingId, 'Lan');
  cancelTransfer(testDb, t2.transfer.id);
  const t2Row = testDb.prepare('SELECT status FROM booking_transfers WHERE id = ?').get(t2.transfer.id);
  assert.equal(t2Row.status, 'cancelled');
});

test('cancelPendingTransfersForBooking closes pending transfer', () => {
  const {testDb, namBookingId} = createTestDb();
  const {transfer} = createTransfer(testDb, namBookingId, 'Minh');
  cancelPendingTransfersForBooking(testDb, namBookingId, new Date().toISOString());
  const row = testDb.prepare('SELECT status, resolved_at FROM booking_transfers WHERE id = ?').get(transfer.id);
  assert.equal(row.status, 'cancelled');
  assert.ok(row.resolved_at);
});

test('HTTP API handles transfer flow and auto-cancels pending transfer when booking is cancelled', async () => {
  const {testDb, namBookingId} = createTestDb();
  const server = createApp(testDb);
  await new Promise((resolve) => server.listen(0, resolve));
  const {port} = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const createRes = await fetch(`${base}/api/transfers`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({bookingId: namBookingId, toOwner: 'Hà'}),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.hasConflict, true);

    const listRes = await fetch(`${base}/api/transfers?owner=${encodeURIComponent('Hà')}`);
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.incoming.length, 1);

    const cancelBookingRes = await fetch(`${base}/api/bookings/${namBookingId}/cancel`, {method: 'PATCH'});
    assert.equal(cancelBookingRes.status, 200);

    const listAfterCancel = await fetch(`${base}/api/transfers?owner=${encodeURIComponent('Hà')}`);
    const afterData = await listAfterCancel.json();
    assert.equal(afterData.incoming.length, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
