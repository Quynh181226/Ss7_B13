# Spec: Chuyển lịch cho đồng nghiệp (Transfer Booking)

> **Dự án:** `draft-booking-app` (bản nháp từ `starter-booking-app`)
> **Quy tắc tự đặt:**
> 1. Giữ toàn vẹn lịch sử: không xóa hoặc ghi đè `owner` trực tiếp trên dòng `bookings` cũ; khi nhận lịch thành công thì đánh dấu `cancelled_at` ở dòng cũ và tạo dòng mới cho người nhận.
> 2. An toàn thao tác: chuyển lịch hoặc từ chối nhận lịch đều phải hỏi xác nhận trên UI; Spec và Plan phải được commit trước code.
> 3. Chuẩn tiếng Việt & TDD: UI và lỗi viết bằng tiếng Việt, trình bày dạng thẻ, nút chính `#b3121b` bo góc `8px`; mỗi task backend đều có test tự động.

---

## 1. Vấn đề & Mục tiêu

Khi người đã đặt phòng (`owner`) bận đột xuất hoặc muốn bàn giao cuộc họp cho đồng nghiệp phụ trách, hệ thống hiện tại chỉ có Hủy lịch và Đổi giờ, chưa có cách **chuyển quyền giữ phòng** sang cho người khác mà vẫn giữ nguyên phòng, ngày, giờ và lịch sử thay đổi.

Mục tiêu là xây dựng luồng chuyển lịch hai bước (gửi yêu cầu chuyển → đồng nghiệp xác nhận nhận hoặc từ chối) ngay trên `Lịch của tôi`.

---

## 2. Phạm vi

### 2.1. Phần LÀM (In Scope)
1. **Chuyển đổi người đang xem trên `Lịch của tôi` (`MyBookings.jsx`):**
   - Thêm ô nhập/chọn **"Đang xem với tên:"** ở đầu màn hình `Lịch của tôi` (mặc định `Nam`) để người dùng có thể đóng vai cả người gửi và người nhận khi kiểm thử.
2. **Gửi yêu cầu chuyển lịch (Trạng thái `pending`):**
   - Trên mỗi thẻ lịch đang hoạt động, thêm nút **"Chuyển lịch"**.
   - Bấm **"Chuyển lịch"** mở form nhỏ ngay trong thẻ gồm ô nhập tên đồng nghiệp tự do (`input text`) và nút xác nhận **"Xác nhận chuyển"** / **"Hủy"**.
   - Chặn chuyển nếu tên người nhận rỗng hoặc trùng với chủ lịch hiện tại (`to_owner === from_owner`).
   - Nếu đồng nghiệp nhận lịch đã có lịch khác trùng khung giờ ở phòng khác, hệ thống **vẫn cho phép gửi/nhận** nhưng hiển thị **cảnh báo trùng giờ** rõ ràng cho cả hai bên.
3. **Nhận lịch hoặc Từ chối (phía đồng nghiệp):**
   - Trong `Lịch của tôi` của người nhận, hiển thị phần **"Lịch chờ bạn nhận"** dưới dạng thẻ.
   - Mỗi thẻ hiển thị thông tin phòng, ngày (`Thứ Hai, 14/12`), giờ, nội dung, người chuyển, và cảnh báo trùng giờ (nếu người nhận đã có lịch khác vào giờ đó).
   - Người nhận bấm **"Nhận lịch"** → trong một transaction: đánh dấu yêu cầu `accepted`, ghi `cancelled_at` cho dòng `bookings` của người chuyển, và chèn dòng `bookings` mới với `owner = to_owner` (người nhận mới có thể tiếp tục chuyển tiếp cho người thứ 3 nếu cần).
   - Người nhận bấm **"Từ chối"** (có hỏi xác nhận) → đánh dấu yêu cầu `rejected`, lịch gốc vẫn thuộc về người chuyển.
   - Người gửi cũng có thể bấm **"Hủy chuyển"** khi yêu cầu còn `pending`.
4. **Dữ liệu (`server/db.js`):**
   - Thêm bảng `booking_transfers(id, booking_id, from_owner, to_owner, status, created_at, resolved_at)` với `status IN ('pending', 'accepted', 'rejected', 'cancelled')`.

### 2.2. Phần KHÔNG LÀM (Out of Scope)
- Không dùng dịch vụ gửi email/tin nhắn thật, không đưa khóa API lên repo.
- Không xây dựng hệ thống đăng nhập/mật khẩu (dùng ô **"Đang xem với tên:"**).
- Không chuyển nhiều phòng cùng lúc (mỗi yêu cầu gắn với 1 booking).

---

## 3. Trường hợp biên

1. **Tên người nhận rỗng hoặc trùng chủ lịch:** Trả về lỗi `400` tiếng Việt (`"Tên người nhận không hợp lệ"` hoặc `"Không thể chuyển lịch cho chính mình"`).
2. **Chuyển tiếp nhiều lần:** Sau khi người B bấm **"Nhận lịch"**, booking mới thuộc về B vẫn có nút **"Chuyển lịch"** để chuyển tiếp cho người C.
3. **Đồng nghiệp trùng giờ ở phòng khác:** API trả về cờ `hasConflict: true` kèm danh sách/chi tiết lịch trùng để UI hiện cảnh báo màu cam/đỏ nhẹ, không chặn thao tác.
4. **Một lịch chỉ có tối đa 1 yêu cầu chuyển đang chờ (`pending`):** Nếu lịch đang có yêu cầu `pending`, không cho tạo thêm yêu cầu mới (`409` — `"Lịch này đang có yêu cầu chuyển chờ xác nhận"`).
5. **Hủy hoặc đổi giờ khi đang có yêu cầu chuyển `pending`:** Nếu chủ lịch hủy (`cancel`) hoặc đổi giờ (`reschedule`) lịch gốc, yêu cầu chuyển `pending` đi kèm tự động chuyển sang `cancelled` (`resolved_at` = thời điểm hiện tại) để tránh người nhận bấm nhận nhầm lịch cũ.

---

## 4. Tiêu chí nghiệm thu (Acceptance Criteria)

1. Đổi được tên người xem ở đầu `Lịch của tôi` (mặc định `Nam`) và tải đúng lịch + yêu cầu chuyển của người đó.
2. Chủ lịch bấm **"Chuyển lịch"**, nhập tên đồng nghiệp và xác nhận thành công; bị chặn nếu để trống hoặc nhập trùng tên mình.
3. Nếu đồng nghiệp đã có lịch trùng giờ ở phòng khác, UI hiện cảnh báo trùng giờ nhưng vẫn cho phép chuyển và nhận lịch.
4. Đồng nghiệp vào `Lịch của tôi` thấy thẻ **"Lịch chờ bạn nhận"**, bấm **"Nhận lịch"** thì dòng `bookings` cũ có `cancelled_at` và tạo dòng mới cho đồng nghiệp; người nhận mới có thể chuyển tiếp cho người khác.
5. Đồng nghiệp bấm **"Từ chối"** (sau khi xác nhận) hoặc người gửi bấm **"Hủy chuyển"** thì lịch gốc vẫn giữ nguyên cho người gửi.
