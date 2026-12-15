# Transfer Booking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Xây dựng tính năng chuyển lịch cho đồng nghiệp theo cơ chế 2 bước (gửi yêu cầu chờ nhận → đồng nghiệp nhận hoặc từ chối, có cảnh báo trùng giờ và giữ toàn vẹn lịch sử `bookings`) trong `draft-booking-app`.

**Architecture:** Thêm bảng `booking_transfers` vào `server/db.js`, tách logic kiểm tra xung đột và xử lý transaction chuyển lịch vào `server/transfers.js`, tích hợp các route `/api/transfers*` và hook hủy/đổi giờ vào `server/index.js`. Phía frontend cập nhật `src/MyBookings.jsx` (ô đổi người xem, nút Chuyển lịch, danh sách Lịch chờ bạn nhận) và `src/styles.css`.

**Tech Stack:** Node.js 22.13+ (`node:sqlite`, `node:http`, `node:test`), React 19, Vite 7.

**Spec:** [transfer-booking.md](../specs/transfer-booking.md)

## Global Constraints

- Chữ trên giao diện và lời báo lỗi bằng tiếng Việt; tên biến, hàm, file bằng tiếng Anh (`AGENTS.md`).
- Nút chính màu `#b3121b`, bo góc `8px` (`AGENTS.md`).
- Ngày hiển thị `Thứ Hai, 14/12`; API và DB giữ `YYYY-MM-DD` (`AGENTS.md`).
- Danh sách trình bày bằng thẻ (`card`), không dùng bảng `<table>` (`AGENTS.md`).
- Không xóa dòng `bookings` cũ: nhận lịch ghi `cancelled_at` ở dòng cũ và thêm dòng mới cho người nhận; từ chối/hủy chuyển đều có xác nhận.
- Spec và Plan phải được commit trước khi viết code.

## Review Focus

- **Hủy/đổi giờ khi có transfer `pending`:** `PATCH /api/bookings/:id/cancel` và `reschedule` phải tự động đóng (`cancelled`) transfer `pending` của booking đó trong cùng transaction.
- **Chuyển tiếp nhiều lần:** Sau khi người B nhận lịch, `booking_id` mới của B phải cho phép tạo transfer mới sang người C bình thường.
- **Cảnh báo trùng giờ (không chặn):** Khi người nhận có lịch khác trùng giờ ở phòng khác, cả `POST /api/transfers` và `GET /api/transfers` đều phải trả `hasConflict: true` nhưng vẫn cho nhận lịch.
- **Trim khoảng trắng tên người nhận:** `"  Nam  "` chuyển cho `"Nam"` vẫn phải bị chặn là trùng chính mình; tên chỉ có khoảng trắng phải trả `400`.
- **Server export cho test:** `server/index.js` xuất `createApp(database = db)` và chỉ gọi `.listen(5191)` khi chạy trực tiếp làm entrypoint; `tests/transfers.test.js` dùng `DatabaseSync(':memory:')` tách biệt hoàn toàn khỏi `server/data.db`.

---

## File Structure

- Modify: `server/db.js` — thêm bảng `booking_transfers`.
- Create: `server/transfers.js` — các hàm nghiệp vụ thuần DB (`findRecipientConflict`, `createTransfer`, `acceptTransfer`, `rejectTransfer`, `cancelTransfer`, `listTransfersForOwner`, `cancelPendingTransfersForBooking`).
- Modify: `server/index.js` — thêm `/api/transfers`, `/api/transfers/:id/accept`, `/api/transfers/:id/reject`, `/api/transfers/:id/cancel`, và móc `cancelPendingTransfersForBooking` vào `cancel` / `reschedule` booking.
- Modify: `src/MyBookings.jsx` — thêm ô **"Đang xem với tên:"**, form **"Chuyển lịch"** trên thẻ lịch, và mục thẻ **"Lịch chờ bạn nhận"**.
- Modify: `src/styles.css` — thêm style cho thanh chọn người xem, thẻ chờ nhận lịch, và hộp cảnh báo trùng giờ.
- Create: `tests/transfers.test.js` — bộ kiểm thử tự động cho toàn bộ nghiệp vụ & API chuyển lịch.

---

### Task 1: Thêm bảng `booking_transfers` trong `server/db.js`

**Files:**
- Modify: `server/db.js`
- Test: `tests/transfers.test.js`

**Interfaces:**
- Produces: Bảng `booking_transfers(id, booking_id, from_owner, to_owner, status, created_at, resolved_at)`.

- [ ] **Step 1: Write the failing test**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {db} from '../server/db.js';

test('booking_transfers table exists with required columns', () => {
  const cols = db.prepare('PRAGMA table_info(booking_transfers)').all().map((c) => c.name);
  for (const name of ['id', 'booking_id', 'from_owner', 'to_owner', 'status', 'created_at', 'resolved_at']) {
    assert.ok(cols.includes(name), `Missing column ${name}`);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/transfers.test.js`
Expected: FAIL because `booking_transfers` does not exist.

- [ ] **Step 3: Implement `CREATE TABLE IF NOT EXISTS booking_transfers` in `server/db.js`**

Thêm bảng `booking_transfers` với `booking_id INTEGER NOT NULL REFERENCES bookings(id)`, `status TEXT NOT NULL DEFAULT 'pending'`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/transfers.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

`git add server/db.js tests/transfers.test.js && git commit -m "feat: add booking_transfers table"`

---

### Task 2: Cài đặt nghiệp vụ chuyển lịch trong `server/transfers.js` (TDD)

**Files:**
- Create: `server/transfers.js`
- Test: `tests/transfers.test.js`

**Interfaces:**
- Consumes: `db` từ `server/db.js`.
- Produces:
  - `findRecipientConflict(db, toOwner, date, startTime, endTime): object | null`
  - `createTransfer(db, bookingId, toOwner): {transfer, hasConflict, conflict}`
  - `acceptTransfer(db, transferId): {booking}`
  - `rejectTransfer(db, transferId): {ok: true}`
  - `cancelTransfer(db, transferId): {ok: true}`
  - `listTransfersForOwner(db, owner): {incoming: Array, outgoing: Array}`
  - `cancelPendingTransfersForBooking(db, bookingId, nowIso): void`

- [ ] **Step 1: Write failing tests for transfer creation, conflict warning, accept/reject/cancel, and re-transfer**

Kiểm tra:
1. Chặn `toOwner` rỗng hoặc trùng `from_owner` (kể cả khoảng trắng).
2. Chặn tạo transfer thứ 2 khi booking đang có `pending`.
3. `hasConflict: true` khi `toOwner` có lịch trùng giờ ở phòng khác nhưng vẫn tạo được transfer.
4. `acceptTransfer` đánh dấu `cancelled_at` ở booking cũ, tạo booking mới cho `toOwner`, và `toOwner` chuyển tiếp được cho người thứ 3.
5. `rejectTransfer` và `cancelTransfer` giữ nguyên booking cũ.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/transfers.test.js`
Expected: FAIL because `../server/transfers.js` does not exist.

- [ ] **Step 3: Implement `server/transfers.js`**

Cài đặt đầy đủ các hàm với transaction (`BEGIN` / `COMMIT` / `ROLLBACK`) trong `acceptTransfer`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/transfers.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

`git add server/transfers.js tests/transfers.test.js && git commit -m "feat: implement booking transfer logic with tests"`

---

### Task 3: Tích hợp API `/api/transfers*` và hook hủy/đổi giờ trong `server/index.js`

**Files:**
- Modify: `server/index.js`
- Test: `tests/transfers.test.js`

**Interfaces:**
- Consumes: `server/transfers.js`.
- Produces:
  - `GET /api/transfers?owner=...`
  - `POST /api/transfers` (`{bookingId, toOwner}`)
  - `PATCH /api/transfers/:id/accept`
  - `PATCH /api/transfers/:id/reject`
  - `PATCH /api/transfers/:id/cancel`
  - Tự động gọi `cancelPendingTransfersForBooking` trong `PATCH /api/bookings/:id/cancel` và `PATCH /api/bookings/:id/reschedule`.

- [ ] **Step 1: Write failing API tests**

Dùng `createApp()` trên cổng ngẫu nhiên (`listen(0)`) để test HTTP status & JSON cho `POST /api/transfers`, `GET /api/transfers`, `PATCH /api/transfers/:id/accept`, và trường hợp hủy booking tự động đóng transfer `pending`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/transfers.test.js`
Expected: FAIL (`404` on `/api/transfers`).

- [ ] **Step 3: Implement routes & `createApp()` export in `server/index.js`**

Tách `createApp()` để test import trực tiếp được mà không tự mở cổng `5191` khi chạy test.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/transfers.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

`git add server/index.js tests/transfers.test.js && git commit -m "feat: add booking transfer API endpoints"`

---

### Task 4: Giao diện chuyển lịch, nhận lịch & đổi người xem trong `src/MyBookings.jsx` và `src/styles.css`

**Files:**
- Modify: `src/MyBookings.jsx`
- Modify: `src/styles.css`

**Interfaces:**
- Consumes: `GET /api/bookings?owner=...`, `GET /api/transfers?owner=...`, `POST /api/transfers`, `PATCH /api/transfers/:id/accept`, `PATCH /api/transfers/:id/reject`, `PATCH /api/transfers/:id/cancel`.

- [ ] **Step 1: Update `src/MyBookings.jsx`**

- Thêm state `currentOwner` (mặc định `'Nam'`) với ô nhập **"Đang xem với tên:"** ở đầu trang; khi đổi tên thì tải lại cả `/api/bookings` và `/api/transfers`.
- Trên mỗi thẻ lịch của `currentOwner`:
  - Nếu đang có yêu cầu chuyển đi (`outgoing` `pending`), hiển thị trạng thái `"Đang chờ <toOwner> nhận"` + cảnh báo trùng giờ (nếu có) + nút **"Hủy chuyển"**.
  - Nếu chưa có, hiển thị nút **"Chuyển lịch"** mở form nhập tên đồng nghiệp tự do + nút **"Xác nhận chuyển"**.
- Thêm khu vực thẻ **"Lịch chờ bạn nhận"** (`incoming` `pending`):
  - Hiển thị thông tin phòng, ngày (`Thứ Hai, 14/12`), giờ, nội dung, người gửi.
  - Nếu `hasConflict` là `true`, hiển thị cảnh báo tiếng Việt rõ ràng về lịch trùng giờ.
  - Nút **"Nhận lịch"** (màu `#b3121b`, bo góc `8px`) và nút **"Từ chối"** (có hỏi xác nhận trước khi từ chối).

- [ ] **Step 2: Update `src/styles.css`**

Thêm style cho thanh chọn người xem, hộp cảnh báo trùng giờ, thẻ chờ nhận lịch; giữ nguyên quy ước `AGENTS.md`.

- [ ] **Step 3: Verify build & full test suite**

Run: `npm run build` và `node --test tests/transfers.test.js`
Expected: `vite build` thành công, toàn bộ test PASS.

- [ ] **Step 4: Commit**

`git add src/MyBookings.jsx src/styles.css && git commit -m "feat: add booking transfer UI in MyBookings"`
